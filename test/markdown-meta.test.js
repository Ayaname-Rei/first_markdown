import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeMarkdown, splitFrontmatter } from '../src/markdown-meta.js';

test('counts Han characters, English words and numbers without link targets', () => {
  assert.equal(analyzeMarkdown('你好，Inkspace用户！ 2026 [试用](https://example.com)').words, 8);
  assert.equal(analyzeMarkdown('It’s 中文abc123，𠮷。').words, 5);
  assert.equal(analyzeMarkdown('---\n\n...').words, 0);
});

test('outline ignores metadata, math, long fences and unclosed code', () => {
  const md = [
    '---', '# YAML', 'title: 说明', '---', '', '# **介绍**', '````md', '```', '# fake', '````',
    '$$', '# formula', '$$', '## 介绍 ##', '~~~', '# unfinished',
  ].join('\n');
  const { headings, words } = analyzeMarkdown(md);
  assert.equal(words, 4);
  assert.deepEqual(headings.map(({ level, text }) => [level, text]), [[1, '介绍'], [2, '介绍']]);
  assert.equal(md.slice(headings[1].start, headings[1].end), '## 介绍 ##');
  const { frontmatter, body } = splitFrontmatter(md);
  assert.equal(frontmatter + body, md);
  assert.ok(body.startsWith('# **介绍**'));
});
