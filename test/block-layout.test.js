import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { blockIndex, findBlocks, hiddenParts, partAt, positionFor, safeBoundary } from '../src/block-index.js';
import { packBlocks } from '../src/page-model.js';
import { LongDocument, LayoutPage } from '../src/virtual-pages.js';
import { NoteTable, richSnapshot } from '../src/rich-markdown.js';
import { plainRow, visibleRows } from '../src/table-scroll.js';
import { editTableSource } from '../src/table-source.js';

const extensions = [StarterKit.configure({ document: false }), LongDocument, LayoutPage, NoteTable, TableRow, TableCell, TableHeader];
const schema = getSchema(extensions);
const manager = new MarkdownManager({ extensions });
const parse = text => schema.nodeFromJSON(manager.parse(text));
const long = '沿途记录🌊温度变化。'.repeat(4000);

test('long text keeps graphemes and both selection ends out of hidden gaps', () => {
  const doc = parse(long);
  const [b] = findBlocks(doc);
  const selection = TextSelection.create(doc, 4001, 26001);
  const gaps = hiddenParts(b, selection, 12);
  assert.ok(gaps.length > 1);
  for (const pos of [selection.anchor, selection.head]) {
    const part = partAt(b.info.starts, pos - 1);
    assert.ok(!gaps.some(([a,z]) => a <= part && part < z));
  }
  assert.ok(b.info.starts.every(start => safeBoundary(long, start) === start));
  assert.equal(safeBoundary('x👩‍💻y', 4), 1);
  assert.equal(safeBoundary('abc\u0301d', 3), 2);
  assert.equal(doc.resolve(positionFor(b, 6)).parentOffset, 4);
  assert.equal(blockIndex(parse('短句').firstChild), undefined);
});

test('paged and unpaged code keep exact line offsets, blank lines and long lines', () => {
  const code = 'const x = 1;\n\n'.repeat(520) + 'x'.repeat(45000);
  const json = manager.parse('~~~js\n' + code + '\n~~~\n');
  for (const content of [json.content, packBlocks(json.content)]) {
    const doc = schema.nodeFromJSON({ type: 'doc', content });
    const [block] = findBlocks(doc);
    assert.equal(block.info.count, 1041);
    assert.equal(doc.resolve(positionFor(block, 3)).parentOffset, 14);
    assert.equal(doc.resolve(positionFor(block, 1041)).parentOffset, 14 * 520);
    assert.ok(block.info.starts.length > 20);
  }
});

const tableText = '| 站名 | 温度 | 备注 |\r\n| :---- | ---: | --- |\r\n' +
  Array.from({ length: 210 }, (_, i) => '| 第 ' + i + ' 站 |  15 ℃  | __记录__ \\| 测温 |').join('\r\n') + '\r\n';

test('only the edited table cell changes including next to escaped pipes and padded cells', () => {
  const doc = parse(tableText);
  const [b] = findBlocks(doc);
  const pos = positionFor(b, 111, 1);
  assert.equal(doc.resolve(pos).parent.textContent, '15 ℃');
  const next = EditorState.create({doc}).tr.insertText('16', pos, pos + 2).doc;
  const result = String(richSnapshot(next, manager, {doc, text: tableText}));
  assert.equal(result, tableText.replace('第 109 站 |  15 ℃', '第 109 站 |  16 ℃'));
  assert.ok(parse(result).eq(next));
  assert.equal(blockIndex(b.node), b.info);
  assert.equal(b.info.count, 211);
});

test('alignment and structure changes use full table serialization', () => {
  const original = parse(tableText).firstChild;
  const changed = parse(tableText.replace(':----', ':---:')).firstChild;
  const fewer = parse(tableText.split('\r\n').slice(0, -2).join('\n')).firstChild;
  assert.equal(editTableSource(tableText.trim(), original, changed, manager), undefined);
  assert.equal(editTableSource(tableText.trim(), original, fewer, manager), undefined);
});

test('incremental table save preserves header syntax and escapes a newly typed pipe', () => {
  const text = '站点 | 状态\n--- | ---\n东岸 | 已到\n';
  const doc = parse(text);
  const next = EditorState.create({ doc }).tr.insertText(' | 新', 6).doc;
  const saved = String(richSnapshot(next, manager, { doc, text }));
  assert.ok(saved.includes('\\|'));
  assert.ok(parse(saved).eq(next));
});

test('the scroll window stays inside the gap and is bounded by the viewport', () => {
  assert.deepEqual(visibleRows(50, 100000, 40000, 800, 40), { first: 1045, last: 1075 });
  assert.deepEqual(visibleRows(50, 105, -100, 800, 40), { first: 50, last: 73 });
  assert.deepEqual(visibleRows(50, 105, 2000, 800, 40), { first: 95, last: 105 });
  assert.equal(visibleRows(50, 105, 5000, 800, 40), null);
});

test('temporary cells preserve text and alignment and reject complex or wrapping content', () => {
  const table = parse('| 编号 | 结果 |\n| ---: | :---: |\n| 1200 | 溪谷 1200 |\n| 2 | **复核** |\n| 3 | |').firstChild;
  assert.deepEqual(plainRow(table.child(1), 8), [{ text: '1200', align: 'right' }, { text: '溪谷 1200', align: 'center' }]);
  assert.equal(plainRow(table.child(1), 4), undefined);
  for (const i of [0, 2, 3]) assert.equal(plainRow(table.child(i), 20), undefined);
});
