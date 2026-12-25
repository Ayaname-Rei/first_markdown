import test from 'node:test';
import assert from 'node:assert/strict';
import { fileErrorMessage, filterOptions, flattenFiles, nameError, normalizeLink, pageCandidates } from '../src/ui-utils.js';

test('file name feedback checks Windows restrictions and visible page names', () => {
  for (const name of ['山居笔记', '文稿.md', '一.二.markdown', '2026-03-01']) assert.equal(nameError(name, false), '');
  for (const name of ['AUX', 'prn.md', '提纲?.md', '一/二', '隐藏..md', '.md', 'a'.repeat(161)]) {
    assert.ok(nameError(name, false), name);
  }
  assert.ok(nameError('node_modules', true));
  assert.equal(nameError('node_modules', false), '');
});

test('file dialogs explain conflicts and preserve localized errors', () => {
  const conflict = new Error("Error invoking remote method 'create': Error: EEXIST: file already exists, open 'example.md'");
  assert.match(fileErrorMessage(conflict), /同名/);
  assert.equal(fileErrorMessage(new Error('Error: 此名称已被使用。')), '此名称已被使用。');
  assert.match(fileErrorMessage(new Error('EPERM')), /权限/);
});

test('link entry keeps web and mail links, supplies https and rejects other schemes', () => {
  assert.equal(normalizeLink(' example.com/阅读 '), 'https://example.com/阅读');
  for (const url of ['http://localhost:8080/path', 'https://example.com/?a=1#x', 'mailto:hello@example.com']) {
    assert.equal(normalizeLink(url), url);
  }
  for (const url of ['', 'https://', 'file:///test', 'mailto:', 'bad input', 'javascript:alert(1)', 'data:text/plain,x']) {
    assert.equal(normalizeLink(url), '');
  }
});

test('search includes all pages, nested paths and multiple query terms', () => {
  const pages = Array.from({ length: 30 }, (_, i) => ({ kind: 'file', relativePath: '归档/Note-' + i + '.md' }));
  const files = flattenFiles({ kind: 'folder', children: [{ kind: 'file', relativePath: '归档.md', children: pages }] });
  const items = files.map(({ relativePath }) => ({ label: '文档', detail: relativePath }));
  assert.equal(filterOptions(items, '  ').length, 31);
  assert.equal(filterOptions(items, '归档 note').length, 30);
  assert.equal(filterOptions(items, 'note-29 文档')[0].detail, '归档/Note-29.md');
  assert.equal(filterOptions(items, '不存在').length, 0);
});

test('wiki links resolve only against visible pages and preserve ambiguous choices', () => {
  const tree = { kind: 'folder', children: [
    { kind: 'file', name: '资料.md', relativePath: '资料.md', children: [
      { kind: 'file', name: '提纲.markdown', relativePath: '资料/提纲.markdown' },
    ] },
    { kind: 'file', name: '提纲.md', relativePath: '提纲.md' },
  ] };
  assert.equal(pageCandidates(tree, '提纲').length, 2);
  assert.equal(pageCandidates(tree, '资料/提纲')[0].relativePath, '资料/提纲.markdown');
  assert.deepEqual(pageCandidates(tree, '../提纲'), []);
});
