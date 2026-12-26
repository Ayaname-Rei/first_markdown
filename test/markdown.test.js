import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeMarkdown, countWords, extractHeadings } from '../src/markdown-meta.js';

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

test('a single scan skips YAML, math, longer closing fences and incomplete code', () => {
  const md = ['---', '# YAML', 'title: 说明', '---', '', '# **介绍**', '````md',
    '```', '# fake', '`````', '$$', '# formula', '$$', '## 介绍 ##', '~~~', '# unfinished'].join('\n');
  const { headings, words } = analyzeMarkdown(md);
  assert.equal(words, 4);
  assert.deepEqual(headings, [
    { level: 1, text: '介绍', offset: md.indexOf('# **') },
    { level: 2, text: '介绍', offset: md.indexOf('## 介绍') },
  ]);
  assert.equal(countWords('It’s 中文abc123，𠮷。'), 5);
});

test('setext and quoted headings keep LF offsets beside math and definitions', () => {
  const md = '标题\n===\n\n$$\n# ignore\n$$\n\n> ### 子节\n\n## 尾声';
  const headings = extractHeadings(md.replaceAll('\n', '\r\n'));
  assert.deepEqual(headings.map(h => h.text), ['标题', '子节', '尾声']);
  assert.equal(headings[2].offset, md.indexOf('## 尾声'));
});
