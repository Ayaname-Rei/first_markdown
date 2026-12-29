import { test } from 'node:test';
import assert from 'node:assert/strict';
import hljs from 'highlight.js/lib/core';
import { createLinkIndex } from '../src/use-links.js';
import { clearDiagrams, diagramImage, displayDiagram } from '../src/diagrams.js';
import { mediaCache } from '../src/media-cache.js';
import { clearImages, fillImages, showImage, usedLocalImages, watchImage } from '../src/images.js';
import { highlightCode } from '../src/highlight.js';
import { syntaxService } from '../src/syntax-service.js';
import { syntaxTokens } from '../src/syntax-tokens.js';

function replaceGlobal(t, name, replacement) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  globalThis[name] = replacement;
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

function mockWorkers(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const workers = [];
  replaceGlobal(t, 'Worker', class {
    messages = [];
    constructor() { workers.push(this); }
    postMessage(data) { this.messages.push(data); }
    terminate() { this.stopped = true; }
    reply(data) { this.onmessage({ data }); }
  });
  return workers;
}

test('idle syntax workers release the grammar heap without losing results or interrupting a new job', t => {
  const workers = mockWorkers(t);
  const service = syntaxService(() => {});
  t.after(service.reset);
  service.request('first', 'js', () => 'true');
  const [worker] = workers;
  worker.reply({ id: 1, state: 'ready' });
  t.mock.timers.tick(14_000);
  service.request('next', 'js', () => 'false');
  t.mock.timers.tick(2_000);
  assert.ok(!worker.stopped);
  worker.reply({ id: 2, state: 'ready' });
  t.mock.timers.tick(15_000);
  assert.ok(worker.stopped);
  assert.equal(service.get('next').state, 'ready');
  service.request('last', 'js', () => 'null');
  worker.onerror();
  workers[1].reply({ id: 3, state: 'ready' });
  assert.equal(service.get('last').state, 'ready');
});

const folder = { tree: { children: ['a.md', 'b.md'].map(relativePath => ({ kind: 'file', relativePath })) } };
const link = { wiki: true, target: 'b' };

test('link indexing skips plain text, repeated saves and graph rebuilds for unchanged links', async (t) => {
  const workers = mockWorkers(t);
  const clock = t.mock.timers;
  replaceGlobal(t, 'window', { inkspace: { readDocument: async () => ({ content: '正文' }) } });
  const results = [];
  const index = createLinkIndex(folder, value => results.push(value));
  t.after(index.dispose);
  clock.tick(250);
  await Promise.resolve();
  clock.tick(120);
  assert.equal(results.at(-1).pending, false);
  assert.equal(workers.length, 0);
  index.push('a.md', '[[b]]');
  index.push('a.md', '[[b]]');
  const [worker] = workers;
  assert.equal(worker.messages.length, 1);
  worker.reply({ ...worker.messages[0], links: [link] });
  clock.tick(120);
  const graph = results.at(-1);
  assert.deepEqual(graph.edges, [['a.md', 'b.md']]);

  clock.tick(14_000);
  index.push('a.md', '[[b]] 更新正文');
  clock.tick(16_000);
  assert.ok(!worker.stopped, 'active jobs must outlive the idle timer');
  worker.reply({ ...worker.messages[1], links: [{ ...link }] });
  clock.tick(15_000);
  assert.equal(results.at(-1), graph);
  assert.ok(worker.stopped);

  index.push('a.md', '[[b]] 另一版');
  index.push('a.md', '无链接');
  workers[1].reply({ ...workers[1].messages[0], links: [link] });
  clock.tick(120);
  assert.deepEqual(results.at(-1).edges, [], 'a stale response cannot restore removed links');
});

test('one short note resolves wiki and Markdown targets without a worker, then handles a long draft', async t => {
  const workers = mockWorkers(t);
  const clock = t.mock.timers;
  const single = { tree: { children: [folder.tree.children[0]] }, cache: {
    links: new Map(), read: async () => '[[b]] [参考](notes/c.md) ![图片](x.png)',
  } };
  const index = createLinkIndex(single, () => {});
  t.after(index.dispose);
  clock.tick(250);
  await Promise.resolve();
  assert.deepEqual(single.cache.links.get('a.md'), [link, { wiki: false, target: 'notes/c.md' }]);
  assert.equal(workers.length, 0);
  index.push('a.md', '很长的笔记'.repeat(800) + '[[b]]');
  assert.equal(workers.length, 1);
  index.push('a.md', '[[c]]');
  workers[0].reply({ ...workers[0].messages[0], links: [link] });
  index.dispose();
  assert.ok(workers[0].stopped);
});

test('slow reads yield to active edits and a failed worker can be retried', async (t) => {
  const workers = mockWorkers(t);
  const clock = t.mock.timers;
  replaceGlobal(t, 'window', { inkspace: { readDocument: async () => ({ content: '[[a]]' }) } });
  let result;
  const index = createLinkIndex(folder, value => { result = value; });
  t.after(index.dispose);
  clock.tick(250);
  index.push('a.md', '[[b]]');
  await Promise.resolve();
  assert.deepEqual(workers[0].messages.map(m => m.path), ['a.md', 'b.md']);
  workers[0].onerror();
  clock.tick(120);
  assert.equal(result.pending, false);
  assert.equal(result.failed, 2);
  index.push('a.md', '[[b]]');
  workers[1].reply({ ...workers[1].messages[0], links: [link] });
  clock.tick(120);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.edges, [['a.md', 'b.md']]);
});

test('idle diagram worker releases the engine while cached output remains available', async (t) => {
  const workers = mockWorkers(t);
  t.after(clearDiagrams);
  const clock = t.mock.timers;
  const first = diagramImage('graph TD; A-->B');
  await Promise.resolve();
  workers[0].reply({ svg: '<svg/>' });
  const url = await first;
  clock.tick(14_000);
  const second = diagramImage('graph TD; A-->C');
  await Promise.resolve();
  clock.tick(2_000);
  assert.ok(!workers[0].stopped);
  workers[0].reply({ svg: '<svg/>' });
  await second;
  clock.tick(15_000);
  assert.ok(workers[0].stopped);
  assert.equal(await diagramImage('graph TD; A-->B'), url);
  assert.equal(workers.length, 1);
});

test('leaving a document stops active and queued diagrams without cancelling a reopened one', async (t) => {
  const workers = mockWorkers(t);
  t.after(clearDiagrams);
  const source = 'graph TD; A-->B';
  const active = diagramImage(source);
  const queued = diagramImage('graph TD; B-->C');
  await Promise.resolve();
  const lateReply = workers[0].onmessage;
  clearDiagrams();
  assert.ok(workers[0].stopped);
  const reopened = diagramImage(source);
  await Promise.all([assert.rejects(active, /已关闭/), assert.rejects(queued, /已关闭/)]);
  assert.deepEqual(workers.map(w => w.messages), [[source], [source]]);
  lateReply({ data: { svg: 'old' } });
  assert.equal(diagramImage(source), reopened);
  workers[1].reply({ svg: 'new' });
  assert.match(await reopened, /,new$/);
  clearDiagrams();
  assert.ok(workers[1].stopped, 'the idle worker must also stop immediately');
});

test('only identical completed small diagrams can reuse a live rendering during a quick reopen', async t => {
  const workers = mockWorkers(t);
  t.after(clearDiagrams);
  const now = t.mock.method(Date, 'now', () => 100);
  const text = 'graph TD; First-->Second';
  const task = diagramImage(text);
  await Promise.resolve();
  workers[0].reply({ svg: '<svg/>' });
  const url = await task;
  clearDiagrams();
  assert.equal(await diagramImage(text), url);
  assert.equal(workers.length, 1);
  clearDiagrams();
  now.mock.mockImplementation(() => 8200);
  const expired = diagramImage(text);
  await Promise.resolve();
  workers[1].reply({ svg: 'updated' });
  assert.match(await expired, /,updated$/);
});

test('visible images bound concurrent decodes and skip unmounted or closed rows', async (t) => {
  let intersect;
  replaceGlobal(t, 'IntersectionObserver', class {
    constructor(notify) { intersect = notify; }
    observe() {}
    unobserve() {}
  });
  t.after(clearImages);
  const started = [];
  const jobs = Array.from({ length: 6 }, () => Promise.withResolvers());
  const stop = jobs.map((job, i) => watchImage(job, () => {
    started.push(i);
    return job.promise;
  }));
  intersect(jobs.map(target => ({ target, isIntersecting: true })));
  assert.deepEqual(started, [0, 1, 2]);
  stop[3]();
  jobs[0].resolve();
  await jobs[0].promise;
  assert.deepEqual(started, [0, 1, 2, 4]);
  clearImages();
  for (const job of jobs) job.resolve();
  await Promise.all(jobs.map(job => job.promise));
  assert.deepEqual(started, [0, 1, 2, 4]);
  stop.forEach(dispose => dispose());
});

test('late image and diagram decodes cannot modify a closed document', async (t) => {
  const workers = mockWorkers(t);
  t.after(clearDiagrams);
  t.after(clearImages);
  const decoding = Promise.withResolvers();
  const ready = Promise.withResolvers();
  let count = 0;
  replaceGlobal(t, 'window', { inkspace: { readImage: async () => 'data:image/png;base64,AA==' } });
  replaceGlobal(t, 'Image', class {
    removeAttribute(key) { delete this[key]; }
    decode() {
      if (++count === 2) ready.resolve();
      return decoding.promise;
    }
  });
  const target = { replaceChildren() { this.changed = true; } };
  const diagram = displayDiagram(target, 'graph TD; A-->B');
  const image = showImage(target, 'root', 'a.md', 'a.png');
  await Promise.resolve();
  workers[0].reply({ svg: '<svg/>' });
  await ready.promise;
  clearDiagrams();
  clearImages();
  decoding.resolve();
  assert.deepEqual(await Promise.all([diagram, image]), [false, undefined]);
  assert.deepEqual(Object.keys(target), ['replaceChildren']);
});

test('closing a preview stops further image reads and preserves the new session cache', async (t) => {
  t.after(clearImages);
  const reads = [];
  replaceGlobal(t, 'window', { inkspace: { readImage: () => {
    const request = Promise.withResolvers();
    reads.push(request);
    return request.promise;
  } } });
  replaceGlobal(t, 'Image', class { async decode() {} });
  const images = ['a.png', 'b.png'].map(noteImage => ({ dataset: { noteImage } }));
  const previous = fillImages({ querySelectorAll: () => images, contains: el => images.includes(el) }, 'root', 'a.md');
  clearImages();
  const load = () => showImage({ replaceChildren() {} }, 'root', 'a.md', 'a.png');
  const reopened = load();
  reads[0].reject(new Error('previous read failed'));
  await previous;
  assert.equal(images[0].title, undefined);
  const repeated = load();
  assert.equal(reads.length, 2);
  reads[1].resolve('data:image/png;base64,AA==');
  assert.ok((await Promise.all([reopened, repeated])).every(Boolean));
});

test('local image reads share a promise and evict older large Base64 URLs', async (t) => {
  const reads = [];
  replaceGlobal(t, 'window', { inkspace: { readImage: async (_root, _note, href) => {
    reads.push(href);
    return 'data:image/png;base64,' + 'A'.repeat(7 * 1024 * 1024);
  } } });
  replaceGlobal(t, 'Image', class { async decode() {} });
  t.after(clearImages);
  const load = href => showImage({ replaceChildren() {} }, 'root', 'a.md', href);
  await Promise.all([load('1.png'), load('1.png')]);
  await load('2.png');
  await load('2.png');
  await load('1.png');
  assert.deepEqual(reads, ['1.png', '2.png', '1.png']);
  clearImages();
  await load('1.png');
  assert.equal(reads.length, 4);
});

test('tokenization uses its own language registry until HTML highlighting is needed', () => {
  assert.ok(syntaxTokens('const x = 1;', 'js').length);
  assert.equal(hljs.listLanguages().length, 0);
  assert.match(highlightCode('const x = 1;', 'jsx'), /hljs-keyword/);
  assert.ok(hljs.getLanguage('tsx'));
});

test('media expiry frees old URLs while keeping hot and unfinished reads', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const cache = mediaCache(4, 100, 60_000);
  t.after(cache.clear);
  const pending = Promise.withResolvers();
  let calls = 0;
  const load = key => cache.get(key, async () => String(++calls));
  const first = await load('a');
  const second = await load('b');
  cache.get('loading', () => pending.promise);
  t.mock.timers.tick(45_000);
  assert.equal(await load('b'), second);
  t.mock.timers.tick(15_000);
  assert.equal(await load('b'), second);
  assert.notEqual(await load('a'), first);
  assert.equal(load('loading'), pending.promise);
  pending.resolve('done');
  await pending.promise;
  t.mock.timers.tick(60_000);
  assert.notEqual(await load('b'), second);
});

test('media cache bounds encoded output, retries errors and ignores stale tasks', async t => {
  const cache = mediaCache(3, 12);
  t.after(cache.clear);
  const load = (key, text) => cache.get(key, async () => text);
  const old = load('a', 'old');
  cache.clear();
  await load('a', 'new');
  cache.discard('a', old);
  await load('b', '123456789012');
  assert.equal(await load('a', 'miss'), 'new');
  assert.equal(await load('b', 'tiny'), 'tiny');
  await load('c', 'four');
  assert.equal(await load('a', 'miss'), 'miss');
  await assert.rejects(cache.get('bad', () => Promise.reject(new Error('bad'))));
  assert.equal(await load('bad', 'ok'), 'ok');
});

test('unmounting a decoded image does not schedule another source change on a detached node', async t => {
  t.after(clearImages);
  let reads = 0;
  const data = 'data:image/png;base64,AA==';
  replaceGlobal(t, 'window', { inkspace: { async readImage() { reads++; return data; } } });
  replaceGlobal(t, 'Image', class { async decode() {} removeAttribute(key) { delete this[key]; } });
  const load = signal => showImage({ replaceChildren() {} }, 'root', 'n.md', 'a.png', 'a', 16, { signal });
  const controller = new AbortController();
  const [first, other] = await Promise.all([load(controller.signal), load()]);
  assert.equal(reads, 1);
  assert.equal(first.src, data);
  controller.abort();
  assert.equal(first.src, data);
  assert.equal(other.src, data);
  assert.ok(usedLocalImages());
  clearImages();
  assert.equal(usedLocalImages(), false);
  assert.equal((await load()).src, data);
  assert.equal(reads, 2);
});

test('unmounting during decode cancels exactly once and never replaces the old view', async t => {
  t.after(clearImages);
  const ready = Promise.withResolvers();
  const decoding = Promise.withResolvers();
  const removals = [];
  replaceGlobal(t, 'window', { inkspace: { readImage: async () => 'data:image/png;base64,AA==' } });
  replaceGlobal(t, 'Image', class {
    decode() { ready.resolve(); return decoding.promise; }
    removeAttribute(name) { removals.push(name); decoding.reject(new Error('aborted')); }
  });
  const controller = new AbortController();
  const view = { replaceChildren() { this.changed = true; } };
  const result = showImage(view, 'root', 'a.md', 'a.png', 'a', 16, { signal: controller.signal });
  await ready.promise;
  controller.abort();
  clearImages();
  assert.equal(await result, undefined);
  assert.deepEqual(removals, ['src']);
  assert.equal(view.changed, undefined);
  assert.equal(view.title, undefined);
});
