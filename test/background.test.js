import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { syntaxTokens, syntaxNames, visitTokens } from '../src/syntax-tokens.js';
import { syntaxService } from '../src/syntax-service.js';
import { savePayload } from '../src/save-patch.js';
import { editPlainLines } from '../src/rich-markdown.js';
import { findBlocks, positionFor, hiddenParts } from '../src/block-index.js';
import save from '../electron/save-range.cjs';
import vault from '../electron/vault.cjs';

function colors(text, language, start = 0, end = text.length) {
  const tokens = syntaxTokens(text, language);
  assert.ok(tokens instanceof Uint32Array);
  const result = [];
  visitTokens(tokens, start, end, (a, b, group) => result.push([text.slice(a, b), syntaxNames[group]]));
  return result;
}

test('a viewport inside a long comment or string inherits the opener outside the window', () => {
  const body = 'const station = "🌊";\n'.repeat(800);
  for (const [open, close, style] of [['/*', '*/', 'comment'], ['`', '`', 'string']]) {
    const full = open + body + close + '\nconst end = 42;';
    const at = full.indexOf('const station', 8100);
    assert.deepEqual(colors(full, 'JS extra', at, at + 5), [['const', style]]);
    assert.deepEqual(colors(full, 'js', full.lastIndexOf('const')), [['const', 'key'], ['42', 'number']]);
  }
});

test('UTF-16 offsets survive embedded languages, entities, emoji and language aliases', () => {
  const text = '<script>const msg = "🌊<&";</script>';
  assert.deepEqual(colors(text, 'html'), [
    ['script', 'name'], ['const', 'key'], ['"🌊<&"', 'string'], ['script', 'name'],
  ]);
  assert.ok(colors('const x: number = 123;', 'tsx').some(([s, group]) => s === '123' && group === 'number'));
  assert.equal(syntaxTokens(text, 'unknown'), null);
});

test('a cancelled worker reply cannot color a replacement document', t => {
  const workers = [];
  class MockWorker {
    constructor() { workers.push(this); }
    postMessage(data) { this.id = data.id; }
    finish() { this.onmessage({ data: { id: this.id, state: 'ready' } }); }
    terminate() { this.stopped = true; }
  }
  const original = globalThis.Worker;
  globalThis.Worker = MockWorker;
  let changes = 0;
  const cache = syntaxService(() => changes++);
  t.after(() => {
    cache.reset();
    if (original) globalThis.Worker = original;
    else delete globalThis.Worker;
  });
  cache.request('old', 'js', () => 'x');
  cache.retain(new Set());
  cache.request('new', 'ts', () => 'y');
  workers[0].finish();
  assert.equal(workers[0].stopped, true);
  assert.equal(changes, 0);
  workers[1].finish();
  assert.equal(cache.get('new').state, 'ready');
  assert.equal(cache.get('old'), undefined);
  for (let i = 0; i < 5; i++) {
    cache.request(i, 'JS', () => 'text');
    workers[1].finish();
  }
  cache.trim(new Set(['new']));
  assert.ok(cache.get('new') && !cache.get(0));
  cache.request('retry', 'js', () => 'err');
  workers[1].onerror();
  assert.equal(cache.get('retry').state, 'error');
  cache.retry('retry');
  assert.equal(cache.get('retry'), undefined);
});

const prefix = '\uFEFF# 河流\r\n' + '水文调查\r\n'.repeat(6000);
const tail = '🌊'.repeat(2000) + '\r\n';

test('incremental payloads preserve BOM, CRLF, shared surrogate halves, append and truncate', () => {
  for (const [old, replacement] of [['🌊', '🌍'], ['😀', '🨀'], ['冬', '夏'], ['水', 'x'], ['', '新增'], ['删除', '']]) {
    const before = prefix + old + tail;
    const after = prefix + replacement + tail;
    const patch = savePayload(before, after);
    assert.equal(patch.text, replacement);
    const { bytes, start, end } = save.materialize(Buffer.from(before), patch);
    assert.ok(bytes.equals(Buffer.from(after)));
    assert.equal(start, Buffer.byteLength(prefix));
    assert.equal(end, Buffer.byteLength(old) === Buffer.byteLength(replacement)
      ? start + Buffer.byteLength(replacement) : bytes.length);
  }
  for (const [a,b] of [[prefix, prefix + tail], [prefix + tail, prefix]]) {
    const patch = savePayload(a, b);
    assert.equal(patch.from, prefix.length);
    assert.ok(save.materialize(Buffer.from(a), patch).bytes.equals(Buffer.from(b)));
  }
  assert.equal(savePayload('短文', '短文二'), '短文二');
  assert.equal(savePayload(prefix, '全新内容'), '全新内容');
});

test('invalid edits cannot split a surrogate, use a stale length or write malformed text', () => {
  const disk = Buffer.from('A🌊B');
  for (const change of [{ from: 2 }, { to: 2 }, { to: 5 }, { from: -1 }, { from: 3.5 },
    { from: 3, to: 1 }, { length: 5 }, { text: '\uD800' }, { kind: 'other' }]) {
    assert.throws(() => save.materialize(disk, { kind: 'splice', length: 4, from: 1, to: 3, text: '', ...change }));
  }
});

test('short writes resume at the right offset and an interrupted write restores the original bytes', async () => {
  const disk = Buffer.from('abcdefgh');
  const change = save.materialize(disk, { kind: 'splice', length: 8, from: 2, to: 3, text: '长内容' });
  for (const fail of [true, false]) {
    let count = 0;
    const target = Buffer.alloc(40);
    disk.copy(target);
    let size = disk.length;
    const handle = {
      write(bytes, at, length, position) {
        if (++count === 2 && fail) return { bytesWritten: 0 };
        const end = at + Math.min(length, 2);
        size = Math.max(size, position + end - at);
        return { bytesWritten: bytes.copy(target, position, at, end) };
      },
      truncate(end) { size = end; },
    };
    if (fail) await assert.rejects(save.applyChange(handle, disk, change), /写入中断/);
    else await save.applyChange(handle, disk, change);
    assert.ok(target.subarray(0, size).equals(fail ? disk : change.bytes));
  }
});

test('a verified range save records old history and new backup, skips no-ops and rejects external changes', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'inkspace-save-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const root = await vault.grantFolder(folder);
  const file = path.join(root, 'river.md');
  const before = prefix + 'a' + tail;
  const after = prefix + 'b' + tail;
  await writeFile(file, before);
  const note = await vault.readDocument(root, 'river.md');
  const history = [], backups = [];
  const write = (patch, revision) => vault.writeDocument(root, 'river.md', patch, revision,
    (_, bytes) => history.push(bytes.toString()), (_, bytes) => backups.push(bytes.toString()));
  const result = await write(savePayload(before, after), note.revision);
  assert.equal(result.written, 1);
  assert.equal(result.incremental, true);
  assert.ok(await readFile(file, 'utf8') === after);
  const noop = await write(savePayload(after, after), result.revision);
  assert.equal(noop.written, 0);
  assert.equal(noop.modifiedAt, result.modifiedAt);
  await writeFile(file, before);
  assert.deepEqual(await write(savePayload(after, before), result.revision), { conflict: true });
  assert.ok(await readFile(file, 'utf8') === before);
  assert.deepEqual(history, [before]);
  assert.deepEqual(backups, [after]);
});

const schema = getSchema([StarterKit]);
const paragraph = text => schema.node('paragraph', null, schema.text(text));
const list = text => schema.node('listItem', null, paragraph(text));

test('nested indexes move with their parents and selection pins both containing windows', () => {
  const code = schema.node('codeBlock', null, schema.text('x = 1;\n'.repeat(400)));
  const items = Array.from({length: 500}, (_,i) => list('记录 ' + i));
  items[300] = schema.node('listItem', null, [paragraph('代码'), code]);
  const quote = schema.node('blockquote', null, schema.node('orderedList', { start: 11 }, items));
  const doc = schema.node('doc', null, quote);
  const [outer, inner] = findBlocks(doc);
  const shifted = findBlocks(schema.node('doc', null, [paragraph('前言'), quote]));
  assert.equal(shifted[0].info, outer.info);
  assert.equal(shifted[1].pos, inner.pos + 4);
  assert.equal(doc.resolve(positionFor(outer, 301)).parent.textContent, '代码');
  const head = positionFor(inner, 218);
  assert.equal(doc.resolve(head).parentOffset, 217 * 7);
  for (const block of [outer, inner]) {
    const gaps = hiddenParts(block, {anchor: 1, head}, 0);
    assert.ok(gaps.length);
    for (const [a,b] of gaps) assert.ok(head < block.pos + 1 + block.info.starts[a] || head >= block.pos + 1 + block.info.starts[b]);
  }
});

test('simple list edits preserve original markers and fall back when markup or structure changes', () => {
  const items = Array.from({length: 1500}, (_, i) => list('记录观测点 ' + i));
  const make = children => schema.node('blockquote', null, schema.node('bulletList', null, children.slice()));
  const before = make(items);
  const raw = items.map(item => '> *  ' + item.textContent).join('\n');
  items[800] = list('修订记录');
  assert.ok(editPlainLines(raw, before, make(items)) === raw.replace('记录观测点 800', '修订记录'));
  assert.equal(editPlainLines(raw, before, make(items.slice(1))), undefined);
  items[800] = list('*强调*');
  assert.equal(editPlainLines(raw, before, make(items)), undefined);
  items[800] = list('修订记录');
  assert.equal(editPlainLines(raw.replace('记录观测点 1', '其他'), before, make(items)), undefined);
});
