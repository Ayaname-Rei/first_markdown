import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { grantFolder } from '../electron/vault.cjs';
import { directorySnapshot, listDirectory } from '../electron/directory.cjs';
import { createCatalog, rowWindow, treeRows, treeRowIndex, workspaceCache, unpackDirectory } from '../src/workspace.js';

const dir = directory => ({ kind: 'folder', directory, relativePath: directory });
const file = relativePath => ({ kind: 'file', relativePath });
const root = (...children) => ({ kind: 'folder', relativePath: '', children });

test('directory reads stay shallow, fold page subdirectories and recheck folder grants', async t => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-dir-')));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  await assert.rejects(listDirectory(tmp), /请先打开/);
  await grantFolder(tmp);
  await Promise.all(['工作', '图册', '.hidden', 'node_modules'].map(s => fs.mkdir(path.join(tmp, s))));
  for (const name of ['图册.markdown', '图册/一.md', '工作/a.md', 'note.txt']) await fs.writeFile(path.join(tmp, name), '# test');
  const tree = await listDirectory(tmp);
  assert.deepEqual(tree.children.map(n => n.name), ['工作', '图册.markdown']);
  assert.equal(tree.children[1].directory, '图册');
  assert.equal(tree.children[1].children, undefined);
  assert.equal((await listDirectory(tmp, '图册')).children[0].relativePath, '图册/一.md');
  for (const name of ['.hidden', 'node_modules', '..', '../abc']) await assert.rejects(listDirectory(tmp, name));
});

test('only expanded branches are loaded, overlapping requests share reads and global queries include hidden pages', async () => {
  const seen = [];
  const branches = { a: root(dir('a/child')), 'a/child': root(file('a/child/1.md')), b: root(file('b/2.md')) };
  const catalog = createCatalog(root(dir('a'),dir('b')), async path => { seen.push(path); return branches[path]; });
  await Promise.all([catalog.expand('a'),catalog.expand('a')]);
  assert.deepEqual(seen, ['a']);
  assert.equal(catalog.snapshot().complete, false);
  await Promise.all([catalog.all(),catalog.all()]);
  assert.equal(catalog.snapshot().complete, true);
  assert.equal(catalog.snapshot().scanning, false);
  assert.deepEqual(seen.sort(), ['a','a/child','b']);
  const rows = treeRows(catalog.snapshot().tree, new Set(['a','a/child']), false);
  assert.deepEqual(rows.map(r => r.depth), [0,1,2,0]);
  assert.equal(treeRows(catalog.snapshot().tree, new Set(), true).length, 5);
  const again = createCatalog(root(dir('a'),dir('b')), async path => branches[path]);
  await again.restore(new Set(['a']));
  assert.deepEqual([...again.loaded()], ['', 'a']);
});

test('expansion during refresh follows the replacement tree without reviving removed or failed folders', async () => {
  const seen = [];
  const next = createCatalog(root(dir('a'), dir('b'), dir('c')), async path => {
    seen.push(path);
    if (path === 'c') throw new Error('denied');
    return path === 'a' ? root(dir('a/child')) : root(file(path + '/entry.md'));
  });
  await next.restore(new Set(['', 'a', 'c']));
  const expanded = new Set(['', 'a', 'a/child', 'removed', 'c']);
  await Promise.all([next.ensureExpanded(expanded), next.ensureExpanded(expanded)]);
  assert.deepEqual(seen, ['a', 'c', 'a/child']);
  assert.equal(next.snapshot().failed, 1);
  const rows = treeRows(next.snapshot().tree, expanded, false);
  assert.equal(rows[2].node.relativePath, 'a/child/entry.md');
});

test('failed directory does not hide siblings, and retries and disposal are safe', async () => {
  let denied = true;
  const catalog = createCatalog(root(dir('a'),dir('b')), async path => {
    if (denied && path === 'a') throw new Error('denied');
    return root(file(path + '/entry.md'));
  });
  const partial = await catalog.all();
  assert.equal(partial.failed, 1);
  assert.equal(partial.tree.children[1].children[0].relativePath, 'b/entry.md');
  denied = false;
  await catalog.expand('a');
  assert.equal(catalog.snapshot().complete, true);
  assert.equal(catalog.snapshot().failed, 0);
  let count = 0;
  const later = createCatalog(root(...Array.from({length: 40}, (_,i) => dir('p' + i))), async () => {
    count++; return root();
  });
  const task = later.all();
  later.dispose();
  await task;
  assert.equal(count, 0);
});

test('directory count includes collapsed parents and loaded children', async () => {
  const full = createCatalog(root(dir('a')), async () => root(...Array.from({length: 10000}, (_,i) => file(i + '.md'))));
  await assert.rejects(full.expand('a'), /10,000/);
  assert.equal(full.snapshot().tree.children[0].children, undefined);
});

test('window covers the viewport at the top, middle and end after filtering', () => {
  for (const y of [0,4000,1500*38-400]) {
    const { first, end } = rowWindow(1500,y,400);
    assert.ok(first <= Math.floor(y/38) && end >= Math.ceil((y+400)/38));
    assert.ok(first >= 0 && end <= 1500 && end-first < 30);
  }
  assert.deepEqual(rowWindow(3,9000,400), { first: 0, end: 3 });
});

test('bounded search cache shares in-flight reads, evicts cold text and invalidates changed links only', async () => {
  const reads = [];
  const cache = workspaceCache(async path => { reads.push(path); return { content: path }; }, 2);
  await Promise.all([cache.read('a'),cache.read('a')]);
  cache.links.set('a', []);
  cache.links.set('b', []);
  for (const key of ['b','a','c','a','b']) await cache.read(key);
  assert.deepEqual(reads, ['a','b','c','b']);
  cache.invalidate(path => path === 'b');
  assert.deepEqual([...cache.links.keys()], ['a']);
  await cache.read('b');
  assert.equal(reads.length, 5);
  cache.clear();
  assert.equal(cache.links.size, 0);
});

test('a delayed search read cannot resurrect old text after editing or closing', async () => {
  let resolve;
  const cache = workspaceCache(() => new Promise(done => { resolve = done; }));
  const old = cache.read('a');
  cache.remember('a','new');
  resolve({ content: 'old' });
  await old;
  assert.equal(await cache.read('a'), 'new');
  const pending = cache.read('b');
  cache.clear();
  resolve({ content: 'cancelled' });
  await pending;
  const fresh = cache.read('b');
  resolve({ content: 'fresh' });
  assert.equal(await fresh, 'fresh');
});

test('native file changes reload only the affected parent and preserve other loaded branches', async () => {
  const child = name => ({ name, relativePath: name, kind: 'folder', directory: name });
  const reads = [];
  const catalog = createCatalog({ children: [child('a'), child('b')] }, async dir => {
    reads.push(dir);
    return { children: [{ kind: 'file', name: dir + reads.length + '.md' }] };
  });
  await catalog.all();
  const before = catalog.snapshot().tree.children[1].children[0];
  assert.ok(await catalog.refreshFiles(['a']));
  assert.deepEqual(reads, ['a', 'b', 'a']);
  const [a, b] = catalog.snapshot().tree.children;
  assert.equal(a.children[0].name, 'a3.md');
  assert.equal(b.children[0], before);
  assert.equal(await catalog.refreshFiles(['']), false);
  catalog.dispose();
  assert.equal(await catalog.refreshFiles(['b']), false);
});

test('compact directory snapshots round-trip Unicode, child pages, case and nested paths', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-catalog-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = await grantFolder(tmp);
  await fs.mkdir(path.join(root, '旅行', 'North'), { recursive: true });
  await fs.mkdir(path.join(root, '旅行', '南,岸'));
  await fs.writeFile(path.join(root, '旅行', 'north.markdown'), '# 北');
  await fs.writeFile(path.join(root, '旅行', '南,岸⛰️.md'), '# 南');
  for (const folder of ['', '旅行', '旅行/North']) {
    const snapshot = await directorySnapshot(root, folder);
    assert.equal(typeof snapshot, 'string');
    assert.deepEqual(unpackDirectory(snapshot), await listDirectory(root, folder));
  }
});

test('a large collapsed tree only needs the root and slices just the requested rows', async () => {
  const nodes = Array.from({ length: 9998 }, (_, i) => file(i + '.md'));
  const tree = root(dir('folder'), ...nodes);
  const catalog = createCatalog(tree, async () => root(file('folder/child.md')));
  const shallow = catalog.snapshot().tree;
  assert.equal(shallow.children, tree.children);
  assert.equal(catalog.snapshot().complete, false);
  const collapsed = new Set(['']);
  const index = treeRowIndex(shallow, collapsed, false);
  assert.equal(index.length, 9999);
  assert.equal(index.indexOfPath('9997.md'), 9998);
  assert.deepEqual(index.slice(9997, 9999), [
    { node: nodes[9996], depth: 0, open: false },
    { node: nodes[9997], depth: 0, open: false },
  ]);
  await catalog.expand('folder');
  assert.equal(catalog.snapshot().complete, true);
  const expanded = catalog.snapshot().tree;
  for (const [open, filter] of [[collapsed, false], [new Set(['', 'folder']), false], [collapsed, true]]) {
    const rows = treeRows(expanded, open, filter);
    const view = treeRowIndex(expanded, open, filter);
    assert.equal(view.length, rows.length);
    assert.equal(view.indexOfPath('folder/child.md'), rows.findIndex(r => r.node.relativePath === 'folder/child.md'));
    assert.deepEqual(view.slice(0, 6), rows.slice(0, 6));
  }
});

test('flat snapshots are fresh on reopen and gain and lose subpages without a cached tree', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-flat-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const dir = await grantFolder(tmp);
  await fs.writeFile(path.join(dir, 'Note.markdown'), '# A');
  await fs.writeFile(path.join(dir, 'draft.txt'), 'B');
  const entries = async () => JSON.parse(await directorySnapshot(dir))[2];
  assert.deepEqual(await entries(), ['Note.markdown']);
  await fs.mkdir(path.join(dir, 'note'));
  assert.deepEqual(await entries(), [['Note.markdown', 'note']]);
  await fs.rmdir(path.join(dir, 'note'));
  await fs.rename(path.join(dir, 'Note.markdown'), path.join(dir, '归档.md'));
  assert.deepEqual(await entries(), ['归档.md']);
});

test('a moved recent folder cannot grant access to the new junction target', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-recent-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = await fs.realpath(tmp);
  const recent = path.join(root, 'notes');
  const other = path.join(root, 'other');
  await fs.mkdir(recent);
  await fs.mkdir(other);
  assert.equal(await grantFolder(recent, { recent: true }), recent);
  await fs.rename(recent, path.join(root, 'moved'));
  await fs.symlink(other, recent, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(grantFolder(recent, { recent: true }), /重新选择/);
  await assert.rejects(directorySnapshot(other), /请先打开/);
  await assert.rejects(directorySnapshot(recent), /位置已更改/);
});

test('closing a large tab releases its cached body without invalidating link data', async () => {
  const cache = workspaceCache(async () => ({ content: 'reopened' }));
  cache.remember('note', 'body');
  cache.links.set('note', ['link']);
  cache.releaseText('note');
  assert.equal(cache.has('note'), false);
  assert.deepEqual(cache.links.get('note'), ['link']);
  assert.equal(await cache.read('note'), 'reopened');
  cache.clear();
});
