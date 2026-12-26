import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { findInText, findInDocument, replaceInDocument } from '../src/find.js';
import { preserveLineEndings } from '../src/markdown-meta.js';

test('literal search handles Chinese, emoji offsets, punctuation, case and non-overlapping hits', () => {
  assert.deepEqual(findInText('📝[文]*. [文]*.', '[文]*.'), [{ from: 2, to: 7 }, { from: 8, to: 13 }]);
  assert.equal(findInText('aaaaa', 'aa').length, 2);
  assert.equal(findInText('一段文字', '').length, 0);
  assert.equal(findInText('Ink ink INK', 'ink', true).length, 1);
  assert.equal(findInText('Ink ink INK', 'ink').length, 3);
});

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'inline*' },
    text: { group: 'inline' },
    atom: { group: 'inline', inline: true, atom: true },
  },
  marks: { strong: {} },
});
const note = schema.node('doc', null, [
  schema.node('paragraph', null, [schema.text('春'), schema.text('风', [schema.mark('strong')]), schema.text('春')]),
  schema.node('paragraph', null, [schema.text('风春'), schema.node('atom'), schema.text('风春风')]),
]);

test('rich-text matches can cross bold text but not paragraphs or formula atoms', () => {
  assert.deepEqual(findInDocument(note, '春风'), [{ from: 1, to: 3 }, { from: 10, to: 12 }]);
});

test('replacing all hits keeps marks on formatted words and takes one undo', () => {
  const state = EditorState.create({ doc: note, plugins: [history()] });
  const hits = findInDocument(note, '风');
  const changed = state.apply(replaceInDocument(state.tr, hits, '$1秋'));
  assert.equal(changed.doc.textContent, '春$1秋春$1秋春$1秋春$1秋');
  assert.equal(changed.doc.firstChild.child(1).marks[0].type.name, 'strong');
  let restored;
  undo(changed, (tr) => { restored = changed.apply(tr); });
  assert.ok(restored.doc.eq(note));
});

test('Windows CRLF and final newline survive rich-text edits without accumulating newlines', () => {
  assert.equal(preserveLineEndings('旧\r\n', '一\n二\r\n'), '一\r\n二\r\n');
  assert.equal(preserveLineEndings('旧\n', '一\n二'), '一\n二\n');
  assert.equal(preserveLineEndings('旧', '新'), '新');
  assert.equal(preserveLineEndings('旧\n', ''), '');
});
