import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readDocumentFile, writeDocumentFile, renameWithSubpages, pageChildrenFolder } from '../electron/document-files.cjs';

async function fixture(t, text = 'first') {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, '测试.md');
  await fs.writeFile(file, text);
  return { folder, file };
}

test('save returns the new byte length and version without leftover temporary files', async (t) => {
  const { file, folder } = await fixture(t);
  const original = await readDocumentFile(file);
  const text = '标题\r\n新的内容';
  const saved = await writeDocumentFile(file, text, original.version);
  assert.equal(saved.size, Buffer.byteLength(text));
  assert.notEqual(saved.version, original.version);
  assert.deepEqual(await readDocumentFile(file), { ...saved, content: text });
  assert.deepEqual(await fs.readdir(folder), ['测试.md']);
});

test('a same-size external edit with the same timestamp is preserved', async (t) => {
  const { file, folder } = await fixture(t);
  const { version, modifiedAt } = await readDocumentFile(file);
  await fs.writeFile(file, 'third');
  await fs.utimes(file, new Date(modifiedAt), new Date(modifiedAt));
  assert.deepEqual(await writeDocumentFile(file, 'mine', version), { conflict: true });
  assert.equal(await fs.readFile(file, 'utf8'), 'third');
  assert.deepEqual(await fs.readdir(folder), ['测试.md']);
});

test('a removed file is not recreated by autosave and a copy can still be saved', async (t) => {
  const { file, folder } = await fixture(t);
  const { version } = await readDocumentFile(file);
  await fs.unlink(file);
  assert.deepEqual(await writeDocumentFile(file, 'mine', version), { conflict: true });
  const copy = path.join(folder, '副本.md');
  await writeDocumentFile(copy, 'mine');
  assert.deepEqual(await fs.readdir(folder), ['副本.md']);
  assert.equal((await readDocumentFile(copy)).content, 'mine');
});

test('an invalid UTF-8 file is rejected before any lossy conversion', async (t) => {
  const { file } = await fixture(t, Buffer.from([0xff, 0xfe, 0x61, 0]));
  await assert.rejects(readDocumentFile(file), /UTF-8/);
});

test('rename refuses a name collision without changing either note', async (t) => {
  const { file, folder } = await fixture(t);
  const other = path.join(folder, 'existing.md');
  await fs.writeFile(other, 'second');
  await assert.rejects(renameWithSubpages(file, other, true), /已被使用/);
  assert.equal(await fs.readFile(file, 'utf8'), 'first');
  assert.equal(await fs.readFile(other, 'utf8'), 'second');
});

test('subpage collisions are checked before the parent is moved', async (t) => {
  const { file, folder } = await fixture(t);
  const dest = path.join(folder, '笔记.markdown');
  const from = pageChildrenFolder(file);
  const to = pageChildrenFolder(dest);
  await fs.mkdir(from);
  await fs.mkdir(to);
  await fs.writeFile(path.join(from, 'child.md'), 'child');
  await assert.rejects(renameWithSubpages(file, dest, true), /已被使用/);
  assert.equal(await fs.readFile(file, 'utf8'), 'first');
  await fs.rmdir(to);
  await renameWithSubpages(file, dest, true);
  assert.equal(await fs.readFile(path.join(to, 'child.md'), 'utf8'), 'child');
  await renameWithSubpages(dest, path.join(folder, '笔记.md'), true);
  assert.deepEqual(await fs.readdir(to), ['child.md']);
});

test('a subpage path cannot be the current or parent folder', () => {
  assert.throws(() => pageChildrenFolder('..md'));
  assert.throws(() => pageChildrenFolder('...md'));
});
