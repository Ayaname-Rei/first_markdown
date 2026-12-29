import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { blockIndex, findBlocks, hiddenParts, partAt, positionFor, reuseTableIndex, safeBoundary, tableCellAt, tableColumn } from '../src/block-index.js';
import { packBlocks } from '../src/page-model.js';
import { LongDocument, LayoutPage } from '../src/virtual-pages.js';
import { NoteTable, richSnapshot } from '../src/rich-markdown.js';
import { tableLines, lineHeightForGap, rowAtHeight, rowDistance } from '../src/table-metrics.js';
import { bandSize, formattedRow, plainRow, visibleRows } from '../src/table-scroll.js';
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

test('scroll bands adapt to viewport height without repainting more than 56 cells', () => {
  assert.equal(bandSize(360, 40, 4), 8);
  assert.equal(bandSize(680, 40, 4), 14);
  assert.equal(bandSize(680, 40, 8), 7);
  for (let columns = 1; columns <= 8; columns++) {
    for (const height of [240, 900, 2160, 4000]) {
      for (const pitch of [29.25, 40, 58.8]) {
        const size = bandSize(height, pitch, columns);
        assert.ok(Number.isInteger(size) && size > 0 && size * columns <= 56);
      }
    }
  }
});

test('temporary cells preserve text and alignment and reject complex or wrapping content', () => {
  const table = parse('| 编号 | 结果 |\n| ---: | :---: |\n| 1200 | 溪谷 1200 |\n| 2 | **复核** |\n| 3 | |').firstChild;
  assert.deepEqual(plainRow(table.child(1), 8), [{ text: '1200', align: 'right' }, { text: '溪谷 1200', align: 'center' }]);
  const scratch = plainRow(table.child(1), 8);
  const slot = scratch[0];
  const one = parse('| 名称 |\n| --- |\n| 西岸 |').firstChild.child(1);
  assert.equal(plainRow(one, 8, scratch), scratch);
  assert.equal(scratch[0], slot);
  assert.deepEqual(scratch, [{ text: '西岸', align: null }]);
  assert.equal(plainRow(table.child(1), 4), undefined);
  for (const i of [0, 2, 3]) assert.equal(plainRow(table.child(i), 20), undefined);
});

test('multi-line tables keep formatting, explicit breaks and literal code separate', () => {
  const table = parse('| 编号 | 描述 |\n| ---: | --- |\n| 1 | **水温**<br>`<br>`<BR />*雨*<br/>末行 |\n| 2 | |\n| 3 | **晨<br>雾** |').firstChild;
  const parts = formattedRow(table.child(1))[1].parts;
  assert.deepEqual(parts.map(p => p.type.name), ['text','hardBreak','text','hardBreak','text','hardBreak','text']);
  assert.equal(parts[2].text, '<br>');
  assert.deepEqual([0,2,4].map(i => parts[i].marks[0].type.name), ['bold', 'code', 'italic']);
  assert.equal(formattedRow(table.child(1))[0].align, 'right');
  assert.equal(formattedRow(table.firstChild), undefined);
  assert.equal(formattedRow(table.child(2))[1].parts.length, 0);
  assert.equal(formattedRow(table.child(3))[1].parts[1].type.name, 'hardBreak');
  assert.deepEqual([...tableLines(table, 44)], [0,1,5,6,8]);
});

test('variable-height rows use width, partial gaps and actual line height for pixel lookup', () => {
  const table = parse('| A | B |\n| --- | --- |\n| 1 | 内容超过窄列时需要自动折行 |\n| 2 | 第一行<br>第二行 |\n| 3 | 短 |').firstChild;
  assert.deepEqual([...tableLines(table, 48)], [0,1,2,4,5]);
  const lines = tableLines(table, 12);
  assert.ok(lines[2] > 2);
  const pixels = rowDistance(lines, 1, 4, 26.5);
  const lh = lineHeightForGap(lines, 1, 4, pixels);
  assert.equal(lh, 26.5);
  for (let i = 1; i < 4; i++) {
    assert.equal(rowAtHeight(lines, 1, 4, lh, rowDistance(lines, 1, i, lh)), i);
    assert.equal(rowAtHeight(lines, 1, 4, lh, rowDistance(lines, 1, i+1, lh) - .1), i);
  }
});

test('merged tables keep spans together at both window boundaries and use logical columns', () => {
  const cell = (text, attrs = {}) => schema.nodes.tableCell.create(attrs, schema.nodes.paragraph.create(null, schema.text(text)));
  const row = (...cells) => schema.nodes.tableRow.create(null, cells);
  const rows = [row(cell('标题', {colspan:2}), cell('温度'))];
  for (let i = 0; i < 160; i++) {
    rows.push(row(cell('组' + i, {rowspan:2}), cell('测点', {colspan:2})), row(cell('乙'), cell('15')));
  }
  const table = schema.nodes.table.create(null, rows);
  const doc = schema.nodes.doc.create(null, table);
  const [block] = findBlocks(doc);
  assert.equal(block.info.columns, 3);
  for (let i = 0; i < rows.length; i++) {
    for (const [start, end] of hiddenParts(block, {anchor:0, head:0}, i)) {
      assert.ok(!block.info.boundaries.has(start) && !block.info.boundaries.has(end));
    }
  }
  assert.equal(doc.resolve(positionFor(block, 103, 0)).parent.textContent, '组50');
  assert.equal(doc.resolve(positionFor(block, 103, 2)).parent.textContent, '15');
  assert.equal(tableCellAt(block, 101, 2).cell.textContent, '测点');
  assert.equal(tableColumn(block, 102, 0), 1);
  assert.equal(tableColumn(block, 0, 1), 2);
  assert.equal(formattedRow(table.child(101))[0].rowspan, 2);
  assert.equal(formattedRow(table.child(101))[1].colspan, 2);
});

test('overlapping merges keep viewport cuts bounded and resolve both incoming and local cells', () => {
  const cell = (value, attrs) => schema.nodes.tableCell.create(attrs, schema.nodes.paragraph.create(null, schema.text(value)));
  const rows = [];
  for (let i = 0; i < 1800; i++) {
    const cells = [cell('站点' + i, {rowspan:i === 1799 ? 1 : 2})];
    if (!i) cells.push(cell('起点'));
    if (i % 300 === 0) cells.push(cell('区域' + i, {rowspan:300, colspan:2}));
    cells.push(cell('读数' + i));
    rows.push(schema.nodes.tableRow.create(null, cells));
  }
  const doc = schema.nodes.doc.create(null, schema.nodes.table.create(null, rows));
  const [block] = findBlocks(doc);
  const selection = TextSelection.create(doc, positionFor(block, 201, 4), positionFor(block, 1501, 4));
  const gaps = hiddenParts(block, selection, 890);
  assert.ok(1800 - gaps.reduce((n, [start,end]) => n + end-start, 0) < 200);
  for (const i of [0, 200, 890, 1500, 1799]) {
    assert.ok(!gaps.some(([a,b]) => a <= i && i < b));
  }
  for (const i of [1,2,299,300,301,882,1487,1799]) {
    assert.equal(tableCellAt(block, i, 0).cell.textContent, '站点' + (i - i % 2));
    assert.equal(tableCellAt(block, i, 1).cell.textContent, '站点' + (i - (i+1) % 2));
    assert.equal(doc.resolve(positionFor(block, i+1, 3)).parent.textContent, '区域' + (i-i%300));
    assert.equal(tableColumn(block, i, rows[i].childCount-1), 4);
    assert.equal(tableCellAt(block, i, 4).cell.textContent, '读数' + i);
  }
});

test('wide pipe tables do not allocate a grid or a span index', () => {
  const cell = schema.nodes.tableCell.createAndFill();
  const row = schema.nodes.tableRow.create(null, Array(16).fill(cell));
  const table = schema.nodes.table.create(null, Array(21000).fill(row));
  const info = blockIndex(table);
  assert.equal(info.columns, 16);
  assert.equal(info.carry, undefined);
  assert.equal(info.boundaries, undefined);
  assert.equal(tableCellAt({node:table, info}, 20500, 15).index, 15);
});

test('text edits reuse span topology without stale owners, shifted positions or mutated history', () => {
  const cell = (s, attrs) => schema.nodes.tableCell.create(attrs, schema.nodes.paragraph.create(null, schema.text(s)));
  const row = (...cells) => schema.nodes.tableRow.create(null, cells);
  const rows = Array.from({length:200}, (_,i) => i%2
    ? row(cell('左'),cell('右'))
    : row(cell('测站'),cell('跨行'+i,{rowspan:2,colspan:2}),cell('状态')));
  const old = schema.nodes.table.create(null, rows);
  const before = { node:old, info:blockIndex(old) };
  const starts = before.info.starts.slice();
  const node = old.copy(old.content.replaceChild(2, row(cell('测站编辑'), cell('改写合并内容',{rowspan:2,colspan:2}), cell('状态')))
    .replaceChild(5,row(cell('短'),cell('更长的文字'))));
  reuseTableIndex(node,before);
  const after = {node,info:blockIndex(node)};
  assert.equal(before.info.carry, after.info.carry);
  assert.equal(before.info.boundaries, after.info.boundaries);
  assert.equal(tableCellAt(after,3,2).cell.textContent,'改写合并内容');
  assert.equal(tableCellAt(before,3,2).cell.textContent,'跨行2');
  assert.deepEqual(before.info.starts, starts);
  const rebuilt = schema.nodeFromJSON(node.toJSON());
  const full = {node:rebuilt,info:blockIndex(rebuilt)};
  assert.deepEqual(after.info.starts, full.info.starts);
  for (let r=0; r<200; r++) for (let c=0; c<4; c++) {
    const slot = tableCellAt(after,r,c);
    assert.equal(node.nodeAt(slot.offset),slot.cell);
    assert.equal(slot.offset,tableCellAt(full,r,c).offset);
  }
});

test('structure edits invalidate the span cache, including a same-size colspan change', () => {
  const cells = [1,2].map(colspan => schema.nodes.tableCell.createAndFill({colspan}));
  const rows = Array(180).fill(schema.nodes.tableRow.create(null,[cells[0],cells[0]]));
  const node = schema.nodes.table.create(null,rows);
  const original = {node,info:blockIndex(node)};
  const next = schema.nodes.table.create(null,Array(180).fill(schema.nodes.tableRow.create(null,cells)));
  reuseTableIndex(next,original);
  assert.equal(blockIndex(next).columns,3);
  assert.equal(blockIndex(next).merged,true);
  const removed = schema.nodes.table.create(null,rows.slice(0,50));
  reuseTableIndex(removed,original);
  assert.equal(blockIndex(removed),undefined);
});

test('incremental line heights match full layout after edits, insertion, deletion and undo', () => {
  const source = parse('| A | B |\n| --- | --- |\n| 正文 | 第一行<br>第二行 |\n| 1 | **一行** |\n| 2 | 长文字测试折行'.padEnd(98,'甲')+' |').firstChild;
  const make = rows => schema.nodes.table.create(null,rows);
  const [head,multi,single,wrapped] = source.content.content;
  const rows = [head,...Array(300).fill(single),multi,wrapped];
  let old = make(rows);
  let lines = tableLines(old,16);
  for (const nextRows of [rows.with(5,wrapped).with(80,multi), rows.toSpliced(4,0,multi,wrapped),
    rows.toSpliced(0,3), rows.toSpliced(-3), rows]) {
    const node = make(nextRows);
    const next = tableLines(node,16,2,{node:old,lines});
    assert.deepEqual(next,tableLines(node,16));
    assert.deepEqual(lines,tableLines(old,16));
    old = node;
    lines = next;
  }
});
