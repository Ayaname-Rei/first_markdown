import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDocumentSaver, openSnapshot, relocatedPath, serializeDocument } from '../src/document-session.js';

function session(write) {
  let doc = openSnapshot('root', 'note.md', { content: 'original', version: 'v1' });
  const states = [];
  const errors = [];
  const saver = createDocumentSaver({
    current: () => doc,
    update: (next) => { doc = next; },
    setState: (state) => states.push(state),
    onError: (error) => errors.push(error),
    write,
  });
  return {
    saver, states, errors,
    current: () => doc,
    edit: (content) => { doc = { ...doc, content, dirty: true }; },
  };
}

test('BOM, CRLF, page settings and Markdown round-trip together', () => {
  const raw = '\uFEFF<!-- inkspace:view {"font":"serif"} -->\r\n# 标题\r\n\r\n行尾  \r\n';
  const doc = openSnapshot('root', 'note.md', { content: raw });
  assert.equal(doc.content, '# 标题\n\n行尾  \n');
  assert.deepEqual(doc.viewOverrides, { font: 'serif' });
  assert.equal(serializeDocument(doc), raw);
  assert.equal(serializeDocument({ ...doc, content: doc.content + 'test\n' }), raw + 'test\r\n');
});

test('malformed view metadata remains editable text', () => {
  const raw = '<!-- inkspace:view oops -->\nhello';
  assert.equal(serializeDocument(openSnapshot('root', 'note.md', { content: raw })), raw);
});

test('saving an unmodified document does no disk I/O', async () => {
  const { saver } = session(() => assert.fail('unexpected write'));
  assert.equal(await saver.flush(), true);
});

test('close, autosave and manual save share a write and drain later edits in version order', async () => {
  const calls = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { saver, edit, current } = session(async (_root, _path, text, version) => {
    calls.push([text, version]);
    if (calls.length === 1) await gate;
    return { version: 'v' + (calls.length + 1) };
  });
  edit('first');
  saver.schedule();
  const first = saver.flush();
  edit('next');
  edit('last');
  const closing = saver.flush();
  assert.equal(first, closing);
  release();
  assert.equal(await closing, true);
  assert.deepEqual(calls, [['first', 'v1'], ['last', 'v2']]);
  assert.equal(current().version, 'v3');
  assert.equal(current().dirty, false);
});

test('conflict pauses subsequent saves and keeps the latest draft', async () => {
  let writes = 0;
  const { saver, edit, current } = session(async () => {
    writes++;
    return { conflict: true };
  });
  edit('my edit');
  assert.equal(await saver.flush(), false);
  edit('keep this too');
  saver.schedule();
  assert.equal(await saver.flush(), false);
  assert.equal(writes, 1);
  assert.equal(current().content, 'keep this too');
  assert.equal(current().dirty, true);
});

test('write errors leave the draft dirty and allow retry', async () => {
  let attempts = 0;
  const { saver, edit, errors, current } = session(async () => {
    if (++attempts === 1) throw new Error('disk full');
    return { version: 'v2' };
  });
  edit('retry me');
  assert.equal(await saver.flush(), false);
  assert.equal(current().dirty, true);
  assert.equal(errors[0].message, 'disk full');
  assert.equal(await saver.flush(), true);
  assert.equal(current().dirty, false);
});

test('folder and parent renames move nested paths without touching similar names', () => {
  const page = { kind: 'file', relativePath: '项目.md' };
  assert.equal(relocatedPath('项目/日记/今天.md', page, '新项目.md'), '新项目/日记/今天.md');
  assert.equal(relocatedPath('项目书/今天.md', page, '新项目.md'), '项目书/今天.md');
  assert.equal(relocatedPath('资料/文件.md', { kind: 'folder', relativePath: '资料' }, '笔记'), '笔记/文件.md');
});
