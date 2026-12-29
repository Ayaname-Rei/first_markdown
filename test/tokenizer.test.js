import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { NoteTable, NoteTasks } from '../src/rich-markdown.js';

function parser(tasks, table) {
  return new MarkdownManager({
    extensions: [StarterKit, tasks, TaskItem.configure({ nested: true }), table, TableRow, TableHeader, TableCell],
  });
}

const standard = parser(TaskList, Table);
const optimized = parser(NoteTasks, NoteTable);

function compare(text) {
  // Matching JSON alone would miss differences in raw slices used when saving.
  assert.deepEqual(optimized.instance.lexer(text), standard.instance.lexer(text));
  assert.deepEqual(optimized.parse(text), standard.parse(text));
}

test('task boundaries preserve nested blocks, blank lines and trailing separators', () => {
  const items = [
    '\n\n- [x] 完成\n+ [ ] 继续\n* [X] 最后一项',
    '- [ ] 父项\n  正文\n \t\n  - [x] 子项\n\t\t- [ ] 孙项\n- [ ] 下一项',
    '* [x] 原文\n\n\u3000缩进\n\n  > 引用\n\n  1. 编号',
    '  + [ ] 待办\n    - 普通项目\n    - [x] 子项\n\n- [ ] 另一组',
    '- [x] A\n\t\n- [ ] B\n\n\n+ [ ] C\n',
  ];
  for (const item of items) {
    for (const next of ['', '\n正文', '\n## 下节', '\n\n> 后文', '\n- 普通列表', '\n\n- [ ] 新任务']) {
      compare(item + next);
      compare((item + next).replaceAll('\n', '\r\n'));
    }
  }
});

test('short task labels and formatted exceptions retain inline tokens and offsets', () => {
  for (const value of ['站点 A 30', '进度，已复核。', 'café', 'www.example.org', 'a@b.com', 'x|y', '行尾  ', '有 **标记**', '[链接](a.md)', '`code`']) {
    const source = '- [x] ' + value + '\n- [ ] 复核\n  - [X] ' + value + '\n\n## 下一章';
    compare(source);
    compare(source.replaceAll('\n', '\r\n'));
  }
});

test('table probes preserve escaped pipes, single columns, alignment and non-tables', () => {
  for (const source of [
    '名称 | 备注\n:--- | ---:\n甲 | `a|b`\n乙 | a\\|b',
    '名称\n| --- |\n| `a|b` |\n',
    '| 甲 | 乙 |\n|:-:|--:|\n| x | `a|b` |\n# 后文',
    '普通标题\n---\n\n正文 | 竖线\n不是 | 分隔符\n',
    '标题\n\n| --- |\n| `a|b` |',
  ]) compare(source);
});

test('many short lists and compact headings do not split all remaining lines per block', (t) => {
  const tasks = t.mock.method(TaskList.config.markdownTokenizer, 'tokenize');
  const table = t.mock.method(Table.config.markdownTokenizer, 'tokenize');
  const list = '- [x] 完成\n- [ ] 继续\n\n';
  const text = list.repeat(300) + '## 06-20 | 每日记录\n'.repeat(1200);
  const doc = optimized.parse(text);
  assert.equal(doc.content.filter(node => node.type === 'taskList').length, 300);
  assert.equal(doc.content.filter(node => node.type === 'heading').length, 1200);
  assert.equal(tasks.mock.callCount(), 300);
  assert.ok(tasks.mock.calls.every(call => call.arguments[0].length <= list.length));
  assert.equal(table.mock.callCount(), 0);
});

const header = '| **编号** | 观测点 | 温度 | 备注 |\n|---:|:---|:---:|---|\n';
const body = Array.from({ length: 640 }, (_, i) =>
  '| ' + i + ' | 溪谷 09 | 23.5 °C | 已复核 |').join('\n');

test('large literal tables keep alignments, empty cells and exact GFM block boundaries', () => {
  const shape = tokens => tokens.map(({ type, raw }) => ({ type, raw }));
  for (const suffix of ['', '\n', '\n\n\n## 后文\n']) {
    const source = header + body + '\n| 641 ||\t -1.3 °C \t|   |  ' + suffix;
    for (const text of [source, source.replaceAll('\n', '\r\n')]) {
      const tokens = optimized.instance.lexer(text);
      assert.equal(tokens[0].literalRows?.length, 641);
      assert.deepEqual(shape(tokens), shape(standard.instance.lexer(text)));
      assert.deepEqual(optimized.parse(text), standard.parse(text));
    }
  }
});

test('a single non-literal or irregular row keeps the full table parser', () => {
  for (const value of ['www.example.org', 'x@y.com', 'a\\|b', '`a|b`', '**标注**', '多|一列']) {
    compare(header + body + '\n| 641 | 地点 | 21 | ' + value + ' |\n');
  }
  compare(header + body + '\n## 后文');
  compare(header + body + '\n  \n\n## 后文');
  compare(header + body + '\n\t\n\n');
  compare(header + body + '\n| 缺列 |');
  compare(header.replace('|---:|', '|---:|---|') + body);
});
