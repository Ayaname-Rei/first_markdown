import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MarkdownManager } from '@tiptap/markdown';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { MarkdownBlock, NoteTable, NoteTasks, richSnapshot } from '../src/rich-markdown.js';
import { markdownChunks } from '../src/markdown-render.js';
import { readPosition, restorePosition } from '../src/reading-position.js';

test('preview chunks share footnote numbers, link definitions and complete block structure with exports', () => {
  const text = [
    '---\ntitle: 测试\n---', '# 标题', '[跨段链接][x] 和脚注[^注]', '> [!tip] 提示\n> $x^2$',
    '| 标题 | 值 |\n| --- | --- |\n| 第一列 | **粗体** |', '再引用[^注] 与 [[页面|链接]]',
    '~~~js\nlet code = "[^注]"\n~~~', '末行\n$$\ny=2\n$$', '[^注]: 只出现一次', '[x]: 目录/其他.md',
  ].join('\r\n\r\n');
  const full = [...markdownChunks(text)][0].html;
  const parts = [...markdownChunks(text, 2)];
  assert.ok(parts.length > 4);
  assert.equal(parts.at(-1).progress, 1);
  assert.equal(parts.map(({ html }) => html).join(''), full);
  assert.equal((full.match(/href="#fn-1"/g) || []).length, 2);
  assert.equal((full.match(/只出现一次/g) || []).length, 1);
  assert.match(full, /href="[^"]+\.md"/);
  for (const marker of ['markdown-frontmatter', 'markdown-callout', 'math-block', 'tableWrapper', 'language-js', 'wiki-link']) {
    assert.ok(full.includes(marker), marker);
  }
});

test('HTML spanning Markdown blocks goes through one sanitizer input, even with a small batch size', () => {
  const source = '<div>\n\n# 标题\n\n正文\n\n</div>\n';
  const parts = [...markdownChunks(source, 1)];
  assert.equal(parts.length, 1);
  assert.ok(parts[0].html.includes('<h1>标题</h1>'));
  assert.deepEqual([...markdownChunks('', 1)], [{ html: '', progress: 1 }]);
});

test('bounded table and task probes parse identically to their Tiptap counterparts', () => {
  const parse = (table, tasks, text) => new MarkdownManager({
    extensions: [StarterKit, table, TableRow, TableCell, TableHeader, tasks, TaskItem.configure({ nested: true }), MarkdownBlock],
  }).parse(text);
  const text = [
    '# 计划', '正文\n> [!note]\n> 提示', '- [x] 一\n  - [ ] 二\n  - [X] 三\n- [ ] 四',
    '下文 | 并非表格', '| 名称 | 内容 |\n| --- | --- |\n| 竖线 | `a|b` |',
    '一级标题\n---', '末尾',
  ].join('\n\n');
  const next = parse(NoteTable, NoteTasks, text);
  assert.deepEqual(next, parse(Table, TaskList, text));
  assert.ok(next.content.some((node) => node.type === 'table'));
  assert.ok(next.content.some((node) => node.type === 'taskList'));
});

test('deferred rich snapshots preserve each immutable draft, original punctuation, undo and CRLF', () => {
  const manager = new MarkdownManager({ extensions: [StarterKit] });
  const schema = getSchema([StarterKit]);
  const text = '# 标题\r\n\r\n保留 __原有加粗__ 的写法。\r\n';
  const doc = schema.nodeFromJSON(manager.parse(text));
  const baseline = { doc, text };
  const first = richSnapshot(doc.replace(2, 2, doc.slice(1, 2)), manager, baseline);
  const second = richSnapshot(doc.replace(3, 3, doc.slice(2, 3)), manager, baseline);
  assert.equal(baseline.mapping, undefined);
  assert.equal(String(second), text.replace('标题', '标题题'));
  assert.equal(String(first), text.replace('标题', '标标题'));
  assert.equal(String(richSnapshot(doc, manager, baseline)), text);
});

test('large outlines measure logarithmically and restore the same chapter on a resized page', () => {
  let calls = 0;
  const headings = Array.from({ length: 10000 }, (_, offset) => ({ offset }));
  const viewport = {
    matches: () => true, clientHeight: 600, scrollHeight: 1000000, scrollTop: 871214,
  };
  const root = { querySelector: () => viewport, querySelectorAll: () => [viewport] };
  const source = { blockTop(i) { calls++; return 100 * i; } };
  const anchor = readPosition(root, headings, source);
  assert.equal(anchor.index, 8712);
  assert.equal(anchor.fraction, 0.5);
  assert.ok(calls < 20);
  viewport.scrollHeight *= 2;
  restorePosition(root, anchor, headings, { blockTop: (i) => i * 200 });
  assert.equal(viewport.scrollTop, 8712 * 200 + 100 - 36);
});
