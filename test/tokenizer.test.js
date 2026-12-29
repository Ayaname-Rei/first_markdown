import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { simpleNote } from '../src/simple-notes.js';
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

test('paginated notes match the full parser including source ranges, end blocks and CRLF', () => {
  const blocks = ['# 观察记录', '## 第 2 天 · 天气', '正文 **记录** 内容。', '今天**加粗**明天',
    '- [x] 整理照片\n- [ ] 核对 **时间**', '- [X] Review', '标题，**复核**。', '**检查**'];
  const body = blocks.flatMap(a => blocks.flatMap(b => [a, b])).join('\n\n');
  for (const end of ['', '\n', '\n\n']) {
    for (const last of [blocks[0], blocks[2], blocks[4]]) {
      const text = (body + '\n\n').repeat(4) + last + end;
      const note = simpleNote(text);
      assert.deepEqual(note.doc, optimized.parse(text));
      assert.deepEqual(note, simpleNote(text.replaceAll('\n', '\r\n')));
      assert.equal(note.mapping.slices.length, note.doc.content.length);
      assert.deepEqual(note.mapping.slices.map(({ from, to }) => text.slice(from, to)),
        (end.length === 1 ? text.slice(0, -1) : text).split('\n\n'));
    }
  }
});

test('one ambiguous block defers the entire document to the configured Markdown manager', () => {
  const prefix = '## 进度\n\n明天再检查一次。\n\n'.repeat(290);
  for (const input of ['## 标题 #', 'https://a.b', '。****', ' | x |', '1. 列表', '[a]: path',
    '\n另起一行', '- [x] A\n  - [ ] B', '前\n后', '  空白', '[[页]]', '句子。  ', '脚注[^1]', '$x$', '**尾 **',
    '标题\n---', '~~~js\nx\n~~~', '正文\n\n\n']) {
    assert.equal(simpleNote(prefix + input), undefined, input);
  }
});
