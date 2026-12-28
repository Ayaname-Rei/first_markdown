const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { grantFolder, prepareDocumentOpen, readDocument } = require('../electron/vault.cjs');
const { searchIndex, possible, signature } = require('../electron/search-index.cjs');
const { liveWatch } = require('../electron/live-watch.cjs');

async function setup(t, limit) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-index-'));
  const root = await grantFolder(temp);
  const file = path.join(root, 'cache.sqlite');
  const index = searchIndex(file, limit);
  t.after(async () => {
    index.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  return { root, file, index };
}

test('character and adjacent-pair filters never drop a matching UTF-16 substring', () => {
  for (const word of ['春雨过后🍃苔藓', 'GoodDay — ЗИМА', 'café\n# NO.?*', 'İstanbul και Αθήνα', '']) {
    const bits = signature(word);
    const lower = word.toLowerCase();
    for (let i = 0; i < lower.length; i++) {
      for (let j = i + 1; j <= lower.length; j++) assert.ok(possible(bits, lower.slice(i, j)));
    }
  }
});

test('persistent index verifies byte identity metadata after a restart and ignores stale or missing rows', async t => {
  const { root, file, index } = await setup(t);
  const note = '溪谷笔记.md';
  const target = path.join(root, note);
  const text = '阴天笔记\n\n稀疏的松树林';
  await fs.writeFile(target, text);
  const read = () => readDocument(root, note, index.writer());
  await read();
  index.close();
  const bytes = await fs.readFile(file);
  assert.equal(bytes.includes(Buffer.from(text)), false);
  assert.equal(bytes.includes(Buffer.from(note)), false);
  const filter = async term => (await index.filter(root, [note], term)).excluded;
  assert.deepEqual(await filter('松树'), []);
  assert.deepEqual(await filter('晴天'), [note]);
  const original = await fs.stat(target);
  await fs.writeFile(target + '.tmp', text.replace('阴', '晴'));
  await fs.utimes(target + '.tmp', original.atime, original.mtime);
  await fs.rename(target + '.tmp', target);
  assert.deepEqual(await filter('晴天'), []);
  await read();
  assert.deepEqual(await filter('阴天'), [note]);
  await fs.unlink(target);
  assert.deepEqual(await filter('阴天'), []);
  await assert.rejects(index.filter(root, ['../note.md'], '词'));
  await assert.rejects(index.filter(root, ['notes.txt'], '词'));
  await assert.rejects(index.filter(root, Array(97).fill(note), '词'));
  await assert.rejects(index.filter(path.join(root, 'unknown'), [note], '词'));
});

test('background reads omit editor revisions but still index nested documents and check freshness', async t => {
  const { root, index } = await setup(t);
  const note = 'nested/note.md';
  await fs.mkdir(path.join(root, 'nested'));
  await fs.writeFile(path.join(root, note), '北风');
  const payload = await readDocument(root, note, index.writer(), { contentOnly: true });
  assert.deepEqual(payload, { content: '北风' });
  assert.deepEqual((await index.filter(root, [note], '南')).excluded, [note]);
  await fs.writeFile(path.join(root, note), '南风吹');
  assert.deepEqual((await index.filter(root, [note], '南')).excluded, []);
  assert.ok((await readDocument(root, note)).revision);
});

test('clearing cancels old writers, large notes bypass disk storage, corrupt databases fall back safely', async t => {
  const { root, file, index } = await setup(t);
  const note = 'notes.md';
  const target = path.join(root, note);
  const writer = index.writer();
  await index.clear();
  await fs.writeFile(target, 'word');
  await readDocument(root, note, writer);
  assert.equal(index.stats().count, 0);
  await fs.writeFile(target, 'a'.repeat(270000));
  await readDocument(root, note, index.writer());
  assert.equal(index.stats().count, 0);
  index.close();
  await fs.writeFile(file, 'unreadable index');
  const result = await index.filter(root, [note], 'zzz');
  assert.deepEqual(result.excluded, []);
  assert.equal(result.unavailable, true);
  await index.clear();
  assert.equal(index.stats().count, 0);
  assert.equal((await fs.stat(target)).size, 270000);
});

test('disk index evicts old rows within its budget', async t => {
  const { root, index } = await setup(t, 3000);
  for (let i = 0; i < 20; i++) {
    const note = i + '.md';
    await fs.writeFile(path.join(root, note), 'testing');
    await readDocument(root, note, index.writer());
  }
  const { count, bytes } = index.stats();
  assert.ok(count > 0 && count < 20 && bytes <= 3000);
  assert.deepEqual((await index.filter(root, ['0.md', '19.md'], '树木')).excluded, ['19.md']);
});

function observers(t, limit) {
  const all = [], batches = [];
  const live = liveWatch(data => batches.push(data), (name, options, emit) => {
    const handle = new EventEmitter();
    handle.change = emit;
    handle.close = () => { handle.closed = true; };
    all.push(handle);
    return handle;
  }, limit);
  t.after(live.close);
  return { all, batches, live };
}

test('watchers coalesce bursts, respect directory limits, ignore obsolete callbacks, detach on exit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { root } = await setup(t);
  const { live, all, batches } = observers(t, 2);
  await fs.mkdir(path.join(root, 'sub'));
  assert.deepEqual(await live.sync(root, null, ['sub', 'overflow']), { count: 2, degraded: true });
  await live.sync(root, null, ['sub']);
  assert.equal(all.length, 2);
  all[0].change('rename', '.inkspace-1.tmp');
  all[0].change('change', 'notes.txt');
  all[1].change('change', 'x.md');
  all[1].change('change', 'x.md');
  all[0].change('rename', 'y.markdown');
  t.mock.timers.tick(190);
  assert.deepEqual(batches[0].paths, ['sub/x.md', 'y.markdown']);
  assert.ok(batches[0].structure);
  all[0].change('rename', 'sub');
  assert.ok(all[1].closed);
  live.close();
  all[1].change('change', 'x.md');
  t.mock.timers.tick(1000);
  assert.equal(batches.length, 1);
  assert.ok(all.every(handle => handle.closed));
});

test('standalone watcher never reports sibling file names, preserves manual fallback after errors', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { root } = await setup(t);
  const { live, all, batches } = observers(t);
  const note = 'selected.md';
  await fs.writeFile(path.join(root, note), 'word');
  await assert.rejects(live.sync(root, note, []));
  await prepareDocumentOpen(path.join(root, note));
  await live.sync(root, note, []);
  all[0].change('change', 'private.md');
  all[0].change('rename', note);
  t.mock.timers.tick(200);
  assert.deepEqual(batches[0].paths, [note]);
  all[0].emit('error', new Error('limit'));
  assert.ok(all[0].closed);
  assert.ok(batches[1].degraded);
});

test('full text search verifies candidates, reads current drafts and falls back on IPC failure', async () => {
  const { searchNotes } = await import('../src/search-notes.js');
  const candidates = ['a', 'b', 'c', 'd'].map(detail => ({ detail }));
  const options = { candidates, term: 'Ab', active: { relativePath: 'a', content: '正文\nAB' },
    cache: { has: path => path === 'b', read: async path => {
      if (path === 'd') throw new Error('unavailable');
      return path === 'b' ? 'aB' : 'miss';
    } }, progress() {}, cancelled: () => false };
  const result = await searchNotes({ ...options, filter: async (_, paths) => {
    assert.deepEqual(paths, ['c', 'd']);
    return { excluded: ['c'] };
  } });
  assert.deepEqual(result.rows.map(row => [row.detail, row.line, row.match]), [['a', 2, 'AB'], ['b', 1, 'aB']]);
  assert.equal(result.failed, 1);
  assert.equal(result.reused, 1);
  const retry = await searchNotes({ ...options, filter: async () => { throw new Error('busy'); } });
  assert.deepEqual(retry.rows, result.rows);
  assert.ok(retry.unavailable);
});

test('one filter batch combines stored and staged signatures and a clear drops both', async t => {
  const { root, index } = await setup(t);
  const files = Array.from({ length: 96 }, (_, i) => i + '.md');
  for (const [i, file] of files.entries()) {
    await fs.writeFile(path.join(root, file), i % 2 === 0 ? '春雨' : '山野');
    await readDocument(root, file, index.writer());
    if (i === 47) index.close();
  }
  const result = await index.filter(root, files, '山野');
  assert.deepEqual(new Set(result.excluded), new Set(files.filter((_, i) => i % 2 === 0)));
  assert.equal(index.stats().count, 96);
  await index.clear();
  assert.deepEqual((await index.filter(root, files, '山野')).excluded, []);
  assert.equal(index.stats().count, 0);
});

test('flushing pending search signatures between stat batches retains every candidate', async t => {
  const { root, index } = await setup(t);
  const names = Array.from({ length: 26 }, (_, i) => '记录-' + i + '.md');
  for (const name of names) {
    await fs.writeFile(path.join(root, name), name === names[24] ? '山野' : '春雨');
    await readDocument(root, name, index.writer());
  }
  // The first 12 stat calls yield. Flush to SQLite before the next batch.
  const checking = index.filter(root, names, '山野');
  assert.equal(index.stats().count, names.length);
  const result = await checking;
  assert.equal(result.reused, 25);
  assert.deepEqual(new Set(result.excluded), new Set(names.filter(name => name !== names[24])));
  const clearing = index.filter(root, names, '山野');
  await index.clear();
  const invalidated = await clearing;
  assert.deepEqual(invalidated.excluded, []);
  assert.equal(invalidated.reused, 0);
});
