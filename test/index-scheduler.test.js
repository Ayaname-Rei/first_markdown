import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseAfterImages, releaseWhenIdle, warmOnVisibleHome } from '../src/home-warmup.js';
import { createLinkIndex } from '../src/use-links.js';
import { workspaceCache } from '../src/workspace.js';
import { buildNetwork, networkBuilder } from '../src/wiki.js';

const names = count => Array.from({ length: count }, (_, i) => String(i) + '.md');
function workspace(count, read) {
  const children = names(count).map(relativePath => ({ kind: 'file', relativePath }));
  return { tree: { children }, cache: workspaceCache(read) };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('large index yields between cached batches and resumes without replay or retention', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const reads = [];
  const folder = workspace(10000, async path => { reads.push(path); return { content: '正文' }; });
  const snapshots = [];
  const index = createLinkIndex(folder, value => snapshots.push(value));
  t.after(index.dispose);
  t.mock.timers.tick(250);
  await flush();
  assert.equal(reads.length, 48);
  index.pause(true);
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(reads.length, 48);
  assert.equal(snapshots.at(-1).processed, 48);
  assert.equal(snapshots.at(-1).nodes, snapshots[0].nodes);
  assert.equal(folder.cache.has('1.md'), false);
  index.pause(false);
  for (let i = 0; i < 212; i++) {
    t.mock.timers.tick(100);
    await flush();
  }
  t.mock.timers.tick(500);
  assert.equal(snapshots.at(-1).pending, false);
  assert.deepEqual(reads, names(10000));
  assert.equal(folder.cache.links.size, 10000);
  assert.equal(folder.cache.has('9999.md'), false);
});

test('pause drains up to three existing reads and disposal cancels queued work', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const complete = [];
  const folder = workspace(2000, () => new Promise(resolve => complete.push(resolve)));
  const snapshots = [];
  const index = createLinkIndex(folder, value => snapshots.push(value));
  index.pause(true);
  t.mock.timers.tick(300);
  assert.equal(complete.length, 0);
  index.pause(false);
  t.mock.timers.tick(100);
  assert.equal(complete.length, 3);
  index.pause(true);
  complete.forEach(resolve => resolve({ content: '雨' }));
  await flush();
  t.mock.timers.tick(1000);
  assert.equal(snapshots.at(-1).processed, 3);
  assert.equal(complete.length, 3);
  index.pause(false);
  t.mock.timers.tick(100);
  assert.equal(complete.length, 6);
  index.dispose();
  folder.cache.clear();
  complete.slice(3).forEach(resolve => resolve({ content: '雪' }));
  await flush();
  t.mock.timers.tick(5000);
  assert.equal(complete.length, 6);
  assert.equal(folder.cache.links.size, 0);
  assert.equal(snapshots.at(-1).processed, 3);
});

test('search text expires after inactivity, while link records and active reads survive', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const cache = workspaceCache(async path => ({ content: path }));
  await cache.read('a');
  cache.links.set('a', []);
  t.mock.timers.tick(50_000);
  await cache.read('a');
  t.mock.timers.tick(59_999);
  assert.equal(cache.has('a'), true);
  t.mock.timers.tick(1);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.links.has('a'), true);
  cache.remember('b', '旧');
  t.mock.timers.tick(20_000);
  cache.clear();
  cache.remember('b', '新');
  t.mock.timers.tick(40_000);
  assert.equal(cache.has('b'), true);
  cache.clear();
});

test('incremental graph patches keep incoming and outgoing edges consistent across simultaneous edits', () => {
  const paths = names(5);
  const apply = networkBuilder(paths);
  const to = (...targets) => targets.map(i => ({ wiki: true, target: String(i) }));
  const initial = new Map([['0.md', to(1, 2)], ['1.md', to(2)], ['2.md', to(0)]]);
  const first = apply(initial);
  const edits = new Map([['0.md', to(2, 3, 3, 8)], ['1.md', []], ['2.md', to(1)]]);
  const second = apply(edits);
  assert.deepEqual(first, buildNetwork(paths, initial));
  assert.deepEqual(second, buildNetwork(paths, new Map([...initial, ...edits])));
  assert.deepEqual(second.nodes.get('2.md').incoming, ['0.md']);
  assert.equal(second.nodes.get('4.md'), first.nodes.get('4.md'));
});

test('reopening an image workspace cancels both delayed and queued cache releases', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let frame, idle, count = 0;
  const host = {
    document: new EventTarget(), setTimeout, clearTimeout,
    requestAnimationFrame(fn) { frame = fn; return 0; },
    cancelAnimationFrame() { frame = null; },
    requestIdleCallback(fn) { idle = fn; return 0; },
    cancelIdleCallback() { idle = null; },
  };
  const schedule = () => releaseAfterImages(() => count++, host);
  const first = schedule();
  t.mock.timers.tick(7000);
  first();
  t.mock.timers.tick(2000);
  assert.equal(frame, undefined);
  const second = schedule();
  t.mock.timers.tick(8000);
  frame();
  second();
  assert.equal(idle, null);
  schedule();
  t.mock.timers.tick(8000);
  frame();
  idle();
  assert.equal(count, 1);
});

test('home waits for visibility, retries interrupted idle work once and cancels when leaving', () => {
  const document = new EventTarget();
  let frame, idle, runs = 0;
  const host = {
    document,
    requestAnimationFrame(fn) { frame = fn; return 0; },
    cancelAnimationFrame() { frame = null; },
    requestIdleCallback(fn) { idle = fn; return 0; },
    cancelIdleCallback() { idle = null; },
  };
  function hidden(value) {
    document.hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  }
  hidden(true);
  warmOnVisibleHome(() => runs++, host);
  assert.equal(frame, undefined);
  hidden(false);
  frame();
  hidden(true);
  assert.equal(idle, null);
  hidden(false);
  frame();
  idle();
  frame = null;
  hidden(true);
  hidden(false);
  assert.equal(frame, null);
  const leave = warmOnVisibleHome(() => runs++, host);
  frame();
  leave();
  assert.equal(idle, null);
  assert.equal(runs, 1);
});

test('minimized workspaces release unused resources once and cancel on rapid reopen', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const document = new EventTarget();
  document.hidden = true;
  const host = { document, setTimeout, clearTimeout };
  let calls = 0;
  const cancel = releaseWhenIdle(() => calls++, host);
  cancel();
  t.mock.timers.tick(1500);
  assert.equal(calls, 0);
  releaseAfterImages(() => calls++, host);
  t.mock.timers.tick(8000);
  assert.equal(calls, 0);
  t.mock.timers.tick(1200);
  assert.equal(calls, 1);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(10000);
  assert.equal(calls, 1);
});
