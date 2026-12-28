import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { MarkdownManager } from '@tiptap/markdown';
import { packBlocks, isPaged, flatBlocks, livePages, pageIndex, pageSummary,
  estimatedHeight, unwrapSlice, pageSize, mayNeedPages, pageThreshold } from '../src/page-model.js';
import { LayoutPage, LongDocument } from '../src/virtual-pages.js';
import { richSnapshot } from '../src/rich-markdown.js';

const extensions = [StarterKit.configure({ document: false }), LongDocument, LayoutPage];
const manager = new MarkdownManager({ extensions });
const schema = getSchema(extensions);
const source = '# 标题\r\n\r\n' + Array.from({ length: 510 }, (_, i) => '段落 ' + i + ' 和 __加粗__。').join('\r\n\r\n') + '\r\n';
const json = manager.parse(source);
const doc = schema.nodeFromJSON({ type: 'doc', content: packBlocks(json.content) });
const plain = schema.nodeFromJSON(json);

test('page boundaries do not change block order, Markdown or multi-page clipboard slices', () => {
  doc.check();
  assert.ok(isPaged(doc) && !isPaged(plain));
  assert.ok(flatBlocks(doc).eq(plain.content));
  assert.ok(doc.childCount <= Math.ceil(json.content.length / pageSize) + 3);
  assert.equal(doc.child(2).childCount, pageSize);
  const range = TextSelection.create(doc, 2, doc.content.size - 2);
  const copy = unwrapSlice(range.content());
  assert.ok(copy.eq(TextSelection.create(plain, 1, plain.content.size - 1).content()));
  assert.equal(unwrapSlice(copy), copy);
  assert.equal(manager.serialize(doc.toJSON()), manager.serialize(plain.toJSON()));
});

test('a window stays bounded even for full-document selections and distant anchors', () => {
  const selection = TextSelection.create(doc, 2, doc.content.size - 2);
  const shown = livePages(doc.childCount, 8, selection);
  assert.ok(shown.has(0) && shown.has(8) && shown.has(doc.childCount - 1));
  assert.ok(shown.size <= 9);
  assert.equal(livePages(0, 0, selection).size, 0);
});

test('page metrics only invalidate the page containing an edit', () => {
  const before = pageIndex(doc);
  const pos = before.pages[7].pos + 2;
  const next = EditorState.create({ doc }).tr.insertText('修订', pos).doc;
  const after = pageIndex(next);
  assert.equal(after.paragraphCount, 510);
  assert.equal(after.headings.length, 1);
  assert.notEqual(pageSummary(doc.child(7)), pageSummary(next.child(7)));
  assert.equal(pageSummary(doc.child(8)), pageSummary(next.child(8)));
  assert.equal(after.pages[8].pos, before.pages[8].pos + 2);
  assert.ok(estimatedHeight(doc.child(0), 5, 1.85) > estimatedHeight(doc.child(0), 55, 1.85));
  const baseline = { doc, text: source };
  const saved = String(richSnapshot(next, manager, baseline));
  const n = before.pages[7].paragraph;
  assert.ok(saved === source.replace('段落 ' + n + ' 和 __加粗__。', '修订段落 ' + n + ' 和 **加粗**。'));
  assert.equal(String(richSnapshot(doc, manager, baseline)), source);
});

test('a multi-block edit serializes a normal Markdown document without layout nodes', () => {
  const state = EditorState.create({ doc });
  const next = state.tr.split(3).doc;
  const text = String(richSnapshot(next, manager, { doc, text: source }));
  assert.ok(text.includes('段落 509'));
  assert.ok(!text.includes('layoutPage'));
  assert.equal(manager.parse(text).content.length, json.content.length + 1);
});

test('medium notes keep a bounded initial view and the full editable block order', () => {
  assert.equal(mayNeedPages('a\n'.repeat(pageThreshold - 2)), false);
  assert.equal(mayNeedPages('a\r\n'.repeat(pageThreshold - 1)), true);
  const blocks = json.content.slice(0, pageThreshold);
  const note = schema.nodeFromJSON({ type: 'doc', content: packBlocks(blocks) });
  const first = livePages(note.childCount, 0, TextSelection.atStart(note));
  assert.deepEqual([...first], [0, 1, note.childCount - 1]);
  const next = livePages(note.childCount, 1, TextSelection.atStart(note));
  assert.ok(next.has(2) && next.has(3) && next.has(note.childCount - 1));
  assert.ok([...first].reduce((sum, i) => sum + note.child(i).childCount, 0) <= 24);
  assert.deepEqual(flatBlocks(note).toJSON(), schema.nodeFromJSON({ type: 'doc', content: blocks }).content.toJSON());
});

test('the first paint bounds both ends without losing a partial interior page', () => {
  for (let n = pageThreshold; n < 2 * pageThreshold + pageSize; n++) {
    const blocks = json.content.slice(0, n);
    const pages = packBlocks(blocks);
    assert.ok(pages.every(p => p.content.length > 0 && p.content.length <= pageSize));
    assert.equal(pages[0].content.length + pages[1].content.length, 12);
    assert.equal(pages.at(-1).content.length, 2);
    assert.deepEqual(pages.flatMap(p => p.content), blocks);
  }
});
