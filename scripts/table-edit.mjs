// Measure only the row/spanning-cell index and line estimates. The UI
// tests separately exercise ProseMirror transactions, rendering and saving.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table';

const schema = getSchema([StarterKit, Table, TableRow, TableCell, TableHeader]);
const { table, tableRow, tableCell, paragraph, hardBreak } = schema.nodes;
const cell = (label, attrs, extra) => tableCell.create(attrs, paragraph.create(null,
  extra ? [schema.text(label), hardBreak.create(), schema.text(extra)] : schema.text(label)));
function station(index, change = '') {
  return tableRow.create(null, [
    cell('站点' + index), cell('区域' + index + change, { rowspan:2, colspan:2 }),
    cell('检查记录', null, change || '已确认'),
  ]);
}
const count = 12000;
const rows = Array.from({length:count}, (_, i) => i % 2
  ? tableRow.create(null, [cell('补测' + i), cell('记录', null, '降雨后复核')])
  : station(i));

async function measure(root) {
  const load = name => import(pathToFileURL(path.resolve(root, 'src', name)));
  const { blockIndex, tableCellAt, reuseTableIndex } = await load('block-index.js');
  const { tableLines } = await load('table-metrics.js');
  const times = [];
  let node = table.create(null, rows);
  let prev = {node, info:blockIndex(node), lines:tableLines(node,44,4)};
  for (let i = 0; i < 24; i++) {
    const at = 2 * (i * 7919 % (count / 2));
    const change = '已核实'.repeat(1 + i % 7);
    node = node.copy(node.content.replaceChild(at, station(at, change)));
    const start = performance.now();
    reuseTableIndex?.(node, prev);
    const info = blockIndex(node);
    const lines = tableLines(node,44,info.columns,prev);
    if (i >= 4) times.push(performance.now() - start);
    prev = { node, info, lines };
    const slot = tableCellAt(prev, at + 1, 2);
    assert.equal(slot.cell.textContent, '区域' + at + change);
    assert.equal(node.nodeAt(slot.offset), slot.cell);
  }
  const full = table.create(null, node.content);
  assert.deepEqual(prev.lines,tableLines(full,44,4));
  assert.deepEqual(prev.info.starts,blockIndex(full).starts);
  times.sort((a,b) => a-b);
  const round = n => Math.round(n * 1000) / 1000;
  console.log('Edit measurements', JSON.stringify({root,count,samples:times.length,
    medianMs:round((times[9]+times[10])/2),p95Ms:round(times[18])}));
}

for (const root of process.argv.length > 2 ? process.argv.slice(2) : ['.']) await measure(root);
