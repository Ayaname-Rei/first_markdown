import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDocumentView, writeDocumentView } from '../src/document-session.js';

test('BOM, view header and Markdown use the original newline convention', () => {
  for (const bom of ['', '\uFEFF']) for (const eol of ['\n', '\r\n']) {
    const md = bom + '# 标题' + eol + '内容' + eol;
    const opened = readDocumentView(md);
    const view = { font: 'serif', textSize: 'large' };
    const styled = writeDocumentView(opened.content, view, opened);
    assert.equal(styled, bom + '<!-- inkspace:view {"font":"serif","textSize":"large"} -->' + eol + md.slice(bom.length));
    const parsed = readDocumentView(styled);
    assert.deepEqual(parsed.viewOverrides, view);
    assert.equal(writeDocumentView(parsed.content, {}, parsed), md);
  }
});

test('unrecognized view metadata stays editable', () => {
  for (const value of ['null', 'invalid', '{"untouched":true}']) {
    const text = '<!-- inkspace:view ' + value + ' -->\n正文';
    const doc = readDocumentView(text);
    assert.equal(doc.content, text);
    assert.equal(writeDocumentView(doc.content, doc.viewOverrides, doc), text);
  }
});

test('page styling preserves YAML at the start, including legacy headers and EOF', () => {
  for (const eol of ['\r\n','\n']) for (const tail of ['', eol, eol + eol + '# Test' + eol]) {
    const yaml = ['---','title: Demo','---'].join(eol);
    const original = '\uFEFF' + yaml + tail;
    const view = { lineWidth: 'wide' };
    const opened = readDocumentView(original);
    const styled = writeDocumentView(opened.content, view, opened);
    assert.ok(styled.startsWith('\uFEFF' + yaml + eol + '<!-- inkspace:view '));
    const parsed = readDocumentView(styled);
    assert.deepEqual(parsed.viewOverrides, view);
    assert.equal(writeDocumentView(parsed.content, {}, parsed), original);
    const legacy = readDocumentView('\uFEFF<!-- inkspace:view {"lineWidth":"wide"} -->' + eol + yaml + tail);
    assert.equal(writeDocumentView(legacy.content, legacy.viewOverrides, legacy), styled);
  }
});
