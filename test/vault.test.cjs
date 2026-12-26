const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const {
  createDocument, createFolder, deleteNode, grantFolder, isGrantedDocument, prepareDocumentOpen, readDocument,
  renameNode, resolveInVault, safeLeafName, writeDocument,
} = require('../electron/vault.cjs');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, '随笔.md'), '原始内容');
  await fs.writeFile(path.join(dir, '第二篇.markdown'), '第二篇');
  return fs.realpath(dir);
}

test('opening a file grants access only to that file', async (t) => {
  const dir = await fixture(t);
  const { vault, relativePath } = await prepareDocumentOpen(path.join(dir, '随笔.md'));
  assert.deepEqual(vault.tree.children.map((child) => child.relativePath), ['随笔.md']);
  assert.equal((await readDocument(dir, relativePath)).content, '原始内容');
  await writeDocument(dir, relativePath, '字', (await readDocument(dir, relativePath)).revision);
  assert.equal((await readDocument(dir, relativePath)).content, '字');
  await assert.rejects(readDocument(dir, '第二篇.markdown'));
  await assert.rejects(createDocument(dir, '', '第三篇'));
  await assert.rejects(renameNode(dir, relativePath, '新名称'));
});

test('opening a file from recent paths refuses a replaced directory before granting access', async t => {
  const parent = await fixture(t);
  const other = await fixture(t);
  const dir = path.join(parent, '笔记');
  const file = path.join(dir, '随笔.md');
  await fs.mkdir(dir);
  await fs.writeFile(file, '# 初稿');
  const { vault } = await prepareDocumentOpen(file);
  assert.equal(vault.filePath, file);
  assert.ok(isGrantedDocument(file));
  await fs.rename(dir, path.join(parent, '原笔记'));
  await fs.symlink(other, dir, 'junction');
  await assert.rejects(prepareDocumentOpen(file, { recent: true }), /位置已更改/);
  assert.equal(isGrantedDocument(path.join(other, '随笔.md')), false);
});

test('reading UTF-8 preserves a BOM and literal replacement characters but rejects malformed bytes', async (t) => {
  const dir = await grantFolder(await fixture(t));
  const file = path.join(dir, '随笔.md');
  const text = '\uFEFF# 随笔\r\n\uFFFD🌙';
  await fs.writeFile(file, text);
  const result = await readDocument(dir, '随笔.md');
  assert.equal(result.content, text);
  assert.equal(result.size, Buffer.byteLength(text));
  await fs.writeFile(file, Buffer.from([0xe4, 0xb8]));
  await assert.rejects(readDocument(dir, '随笔.md'), /UTF-8/);
});

test('invalid paths and reserved Windows names are rejected', async (t) => {
  const root = await grantFolder(await fixture(t));
  for (const name of ['NUL.md', 'con', 'aux.txt', '..', 'a/b', 'a:b', 'file.']) {
    assert.throws(() => safeLeafName(name));
  }
  for (const relative of ['', '.', '..', 'a/../b', 'C:/随笔.md', '/随笔.md', 'a\\b.md']) {
    await assert.rejects(resolveInVault(root, relative));
  }
  await assert.rejects(deleteNode(root, '.', assert.fail));
  await assert.rejects(renameNode(root, '.', '别名'));
});

test('autosave does not recreate a removed file', async (t) => {
  const root = await grantFolder(await fixture(t));
  const file = path.join(root, '随笔.md');
  await fs.unlink(file);
  await assert.rejects(writeDocument(root, '随笔.md', '未完成'));
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
});

test('duplicate names never replace another document', async (t) => {
  const root = await grantFolder(await fixture(t));
  await assert.rejects(renameNode(root, '随笔.md', '第二篇.markdown'));
  await assert.rejects(createDocument(root, '', '随笔'));
  assert.equal((await readDocument(root, '第二篇.markdown')).content, '第二篇');
  assert.equal((await readDocument(root, '随笔.md')).content, '原始内容');
});

test('renaming a page moves its subpages and removing it uses the trash callback', async (t) => {
  const root = await grantFolder(await fixture(t));
  const { relativePath } = await createDocument(root, '', '子页面', '随笔.md');
  assert.equal(relativePath, '随笔/子页面.md');
  await renameNode(root, '随笔.md', '日记');
  assert.equal((await readDocument(root, '日记/子页面.md')).content, '# 子页面\n\n');
  const items = [];
  await deleteNode(root, '日记.md', async (item) => items.push(path.basename(item)));
  assert.deepEqual(items, ['日记', '日记.md']);
});

test('a same-stem file or an unlisted attachment is never moved along with a note', async (t) => {
  const root = await grantFolder(await fixture(t));
  await createFolder(root, '', '随笔');
  await fs.writeFile(path.join(root, '随笔', '附件.txt'), '保留');
  await fs.writeFile(path.join(root, '第二篇'), '保留');
  const items = [];
  for (const target of ['随笔', '随笔.md', '第二篇.markdown']) {
    await assert.rejects(deleteNode(root, target, (item) => items.push(item)));
    await assert.rejects(renameNode(root, target, '新名称'));
  }
  assert.deepEqual(items, []);
});

test('directory links are not followed when opening, saving or creating a subpage', async (t) => {
  const root = await grantFolder(await fixture(t));
  const other = await fixture(t);
  await fs.symlink(other, path.join(root, '随笔'), 'junction');
  await assert.rejects(readDocument(root, '随笔/随笔.md'));
  await assert.rejects(writeDocument(root, '随笔/随笔.md', '修改'));
  await assert.rejects(createDocument(root, '', '测试', '随笔.md'));
  assert.equal(await fs.readFile(path.join(other, '随笔.md'), 'utf8'), '原始内容');
});

test('saving a copy can recover a missing source without recreating it', async (t) => {
  const { authorizedPath, writeChosenFile } = require('../electron/vault.cjs');
  const dir = await fixture(t);
  const file = path.join(dir, '随笔.md');
  const { relativePath } = await prepareDocumentOpen(file);
  await fs.unlink(file);
  assert.equal(authorizedPath(dir, relativePath, { document: true }), file);
  const copy = path.join(dir, '恢复.md');
  await writeChosenFile(copy, '最新内容');
  assert.equal(await fs.readFile(copy, 'utf8'), '最新内容');
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
});

test('autosave detects same-size external edits and keeps both versions available', async (t) => {
  const root = await grantFolder(await fixture(t));
  const name = '随笔.md';
  const start = await readDocument(root, name);
  await fs.writeFile(path.join(root, name), '外部内容');
  await fs.utimes(path.join(root, name), new Date(), new Date(start.modifiedAt));
  const stale = await writeDocument(root, name, '草稿', start.revision);
  assert.equal(stale.conflict, true);
  assert.equal((await readDocument(root, name)).content, '外部内容');
  assert.equal((await writeDocument(root, name, '无版本')).conflict, true);
  const current = await readDocument(root, name);
  const next = await writeDocument(root, name, '新稿', current.revision);
  assert.equal(next.revision, (await readDocument(root, name)).revision);
  await writeDocument(root, name, '', next.revision);
  assert.equal((await readDocument(root, name)).content, '');
});

test('files with invalid UTF-8 cannot be silently rewritten as replacement characters', async (t) => {
  const root = await grantFolder(await fixture(t));
  await fs.writeFile(path.join(root, '随笔.md'), Buffer.from([0xff, 0x80]));
  await assert.rejects(readDocument(root, '随笔.md'), /UTF-8/);
});

test('image attachments stay within an explicitly opened workspace', async (t) => {
  const { readImage, storeImage } = require('../electron/images.cjs');
  const root = await fixture(t);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await prepareDocumentOpen(path.join(root, '随笔.md'));
  await assert.rejects(storeImage(root, '随笔.md', png));
  await grantFolder(root);
  const child = await createDocument(root, '', '笔记', '随笔.md');
  const ref = await storeImage(root, child.relativePath, png);
  assert.ok(ref.startsWith('../.inkspace-images/'));
  assert.equal(await readImage(root, child.relativePath, ref), 'data:image/png;base64,' + png.toString('base64'));
  for (const invalid of ['https://example.com/a.png', '../../outside.png', 'file:///a.png', '笔记.md']) {
    await assert.rejects(readImage(root, child.relativePath, invalid));
  }
  await assert.rejects(storeImage(root, child.relativePath, Buffer.from('text')));
});

test('templates apply only on creation and do not change an existing file', async (t) => {
  const root = await grantFolder(await fixture(t));
  const file = await createDocument(root, '', '研讨会', '', 'meeting');
  const text = (await readDocument(root, file.relativePath)).content;
  assert.ok(text.startsWith('# 研讨会'));
  assert.ok(text.includes('## 会议结论'));
  await assert.rejects(createDocument(root, '', '研讨会', '', 'diary'));
  assert.equal((await readDocument(root, file.relativePath)).content, text);
});

test('a deleted note with a known revision enters conflict recovery and is never recreated', async t => {
  const root = await grantFolder(await fixture(t));
  const { revision } = await readDocument(root, '随笔.md');
  const file = path.join(root, '随笔.md');
  await fs.unlink(file);
  assert.deepEqual(await writeDocument(root, '随笔.md', '内容', revision), { conflict: true });
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
});

test('full saves stage a new file, preserve permissions and clean up after errors', async t => {
  const root = await grantFolder(await fixture(t));
  const file = path.join(root, '随笔.md');
  await fs.chmod(file, 0o600);
  const note = await readDocument(root, '随笔.md');
  const original = await fs.stat(file);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (temp, target) => {
    assert.equal(path.dirname(temp), root);
    assert.equal(target, file);
    assert.equal(await fs.readFile(file, 'utf8'), note.content);
    assert.equal(await fs.readFile(temp, 'utf8'), '准备提交');
    throw new Error('模拟写入失败');
  });
  await assert.rejects(writeDocument(root, '随笔.md', '准备提交', note.revision), /模拟写入失败/);
  fs.rename.mock.restore();
  assert.equal(fs.rename, rename);
  assert.equal(await fs.readFile(file, 'utf8'), note.content);
  await writeDocument(root, '随笔.md', '新稿', note.revision);
  assert.equal(await fs.readFile(file, 'utf8'), '新稿');
  assert.equal((await fs.stat(file)).mode, original.mode);
  assert.equal((await fs.readdir(root)).some(name => name.endsWith('.tmp')), false);
});

test('an external change during staging wins over the pending full save', async t => {
  const root = await grantFolder(await fixture(t));
  const file = path.join(root, '随笔.md');
  const { revision } = await readDocument(root, '随笔.md');
  const open = fs.open;
  t.mock.method(fs, 'open', async (name, ...args) => {
    const handle = await open(name, ...args);
    if (name.endsWith('.tmp')) await fs.writeFile(file, '其他程序的版本');
    return handle;
  });
  assert.deepEqual(await writeDocument(root, '随笔.md', '草稿', revision), { conflict: true });
  assert.equal(await fs.readFile(file, 'utf8'), '其他程序的版本');
  assert.equal((await fs.readdir(root)).some(name => name.endsWith('.tmp')), false);
});
