import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countWords, extractHeadings } from '../src/markdown-meta.js';

test('count Chinese characters and Latin words, excluding code blocks and link targets', () => {
  assert.equal(countWords('你好Inkspace 世界 [笔记](https://example.com)'), 7);
  assert.equal(countWords('~~~js\nlet a = 1\n~~~\n\n中文'), 2);
  assert.equal(countWords(''), 0);
});

test('outline skips metadata and fenced code, preserving repeated headings', () => {
  const text = '---\ntitle: note\n---\n# 文档\n\n## **重复**\n~~~md\n# 示例\n~~~\n## 重复';
  const headings = extractHeadings(text);
  assert.deepEqual(headings.map(({ level, text }) => ({ level, text })), [
    { level: 1, text: '文档' }, { level: 2, text: '重复' }, { level: 2, text: '重复' },
  ]);
  assert.equal(headings[0].offset, text.indexOf('# 文档'));
  assert.equal(headings[2].offset, text.lastIndexOf('## 重复'));
});

test('outline offsets still include reference definitions before a heading', () => {
  const text = '# 笔记\n\n[ref]: https://example.org\n\n[^1]: 脚注\n\n## 下一节\n';
  assert.equal(extractHeadings(text).at(-1).offset, text.indexOf('## 下一节'));
});
