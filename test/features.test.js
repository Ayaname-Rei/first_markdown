import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openHistory } from '../electron/history.cjs';
import { grantFolder, readDocument, writeDocument } from '../electron/vault.cjs';
import { imageSize, sizedReference } from '../src/image-size.js';
import { defaults, keyCombo, keyIssue, bindingsFor } from '../src/shortcut-map.js';
import { highlightCode, languageName } from '../src/highlight.js';
import { diagramImage } from '../src/diagrams.js';

test('snapshots persist across restarts and IDs are scoped to a document', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-version-'));
  const file = path.join(dir, 'history.sqlite');
  let db = openHistory(file);
  t.after(async () => { db.close(); await fs.rm(dir, { recursive: true, force: true }); });
  db.save('a.md', Buffer.alloc(0));
  db.save('b.md', Buffer.from('旧稿\r\n'));
  db.close();
  db = openHistory(file);
  const id = db.list('b.md')[0].id;
  assert.equal(db.read('b.md', id), '旧稿\r\n');
  assert.throws(() => db.read('a.md', id));
  assert.equal(db.read('a.md', db.list('a.md')[0].id), '');
  db.clear('b.md');
  assert.deepEqual(db.list('b.md'), []);
  assert.equal(db.list('a.md').length, 1);
});

test('history follows a renamed page and its children without affecting similar names', () => {
  const db = openHistory(':memory:');
  const child = (dir) => path.join(dir, '子页面.md');
  for (const name of ['a.md', child('a'), child('aa')]) db.save(name, Buffer.from(name));
  db.move('a.md', 'b.markdown', true);
  assert.equal(db.list('b.markdown').length, 1);
  assert.equal(db.list(child('b')).length, 1);
  assert.deepEqual(db.list(child('a')), []);
  db.move('b.markdown', null, true);
  assert.deepEqual(db.list('b.markdown'), []);
  assert.deepEqual(db.list(child('b')), []);
  assert.equal(db.list(child('aa')).length, 1);
  db.close();
});

test('history drops the oldest versions and enforces per-item and global byte limits', () => {
  const db = openHistory(':memory:');
  for (let i = 0; i < 36; i++) db.save('a.md', Buffer.from(String(i)));
  const rows = db.list('a.md');
  assert.equal(rows.length, 30);
  assert.equal(db.read('a.md', rows.at(-1).id), '6');
  const block = Buffer.alloc(4 * 1024 * 1024);
  assert.equal(db.save('a.md', Buffer.alloc(block.length + 1)), false);
  for (let i = 0; i < 17; i++) db.save('b.md', block);
  assert.deepEqual(db.list('a.md'), []);
  assert.ok(db.list('b.md').reduce((n, row) => n + row.size, 0) <= 64 * 1024 * 1024);
  db.close();
});

test('a conflict, a no-op, or disabled history never records an extra snapshot', async (t) => {
  const dir = await grantFolder(await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-versions-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filename = path.join(dir, 'a.md');
  await fs.writeFile(filename, 'first');
  const { revision } = await readDocument(dir, 'a.md');
  const originals = [];
  const record = (file, data) => originals.push([file, data.toString()]);
  const save = (text, rev, fn) => writeDocument(dir, 'a.md', text, rev, fn);
  await save('first', revision, record);
  const next = await save('second', revision, record);
  assert.equal((await save('bad', revision, record)).conflict, true);
  const last = await save('third', next.revision, null);
  assert.deepEqual(originals, [[filename, 'first']]);
  const result = await save('fourth', last.revision, () => { throw new Error('unavailable'); });
  assert.ok(result.historyIssue);
  assert.equal(await fs.readFile(filename, 'utf8'), 'fourth');
});

test('image width can be changed and removed without rewriting paths, escapes or titles', () => {
  const raw = '![山\\]谷](<../带 空格/景(1).png> "注释")';
  const sized = sizedReference(raw, 380);
  assert.equal(sized, raw.replace('谷]', '谷|380]'));
  assert.equal(sizedReference(sizedReference(sized, 512), null), raw);
  assert.equal(sizedReference('![](a)', 120, true), '![\\|120](a)');
  assert.deepEqual(imageSize('标题|480'), { alt: '标题', width: 480 });
  assert.equal(imageSize('a|b').width, null);
  assert.equal(sizedReference('![图 [一]](a.png)', 32), '![图 [一]|32](a.png)');
  assert.throws(() => sizedReference(raw, 8193));
});

test('shortcut recording respects IME, reserved keys and duplicate combinations', () => {
  assert.equal(keyCombo({ key: 'm', code: 'KeyM', ctrlKey: true, altKey: true }), 'Ctrl+Alt+M');
  assert.equal(keyCombo({ key: 'Enter', isComposing: true }), '');
  assert.equal(keyCombo({ key: 'Shift', shiftKey: true }), '');
  for (const [name, key] of Object.entries(defaults)) assert.equal(keyIssue(key, name, defaults), '');
  assert.ok(keyIssue('Ctrl+V', '专注写作', defaults));
  assert.ok(keyIssue('Ctrl+S', '专注写作', defaults));
  assert.ok(keyIssue('A', '专注写作', defaults));
  assert.equal(bindingsFor({ 专注写作: 'F9' }).专注写作, 'F9');
  assert.deepEqual(bindingsFor({ 专注写作: 'Ctrl+S' }), defaults);
});

test('code coloring escapes markup and handles aliases, unknown languages and oversized blocks', () => {
  const html = highlightCode('const s = "<script>";', 'js');
  assert.ok(html.includes('hljs-keyword') && !html.includes('<script>'));
  assert.equal(languageName('Python linenums'), 'python');
  assert.equal(languageName('"><img'), '');
  assert.equal(highlightCode('plain text', 'unknown-lang'), null);
  assert.equal(highlightCode('a'.repeat(100001), 'sql'), null);
});

test('Mermaid refuses embedded configuration and oversized diagrams before starting a renderer', async () => {
  await assert.rejects(diagramImage('%%{init: {}}%%\nflowchart TD'), /配置/);
  await assert.rejects(diagramImage('x'.repeat(30001)), /30,000/);
});
