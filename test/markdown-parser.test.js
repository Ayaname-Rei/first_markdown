import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../src/markdown-parser.js';

test('code spans and long fences preserve literal examples of extended syntax', () => {
  const html = parseMarkdown([
    '示例 `$x$ [[page]] [^a]`', '',
    '````markdown', '```', '> [!warning]', '$x$', '[^a]: literal', '[[target]]', '````',
    '', '~~~', '$x$', '~~~',
  ].join('\n'));
  assert.match(html, /<code>\$x\$ \[\[page\]\] \[\^a\]<\/code>/);
  assert.match(html, /\[\^a\]: literal/);
  assert.doesNotMatch(html, /<math|<aside|<a |class="footnote-ref"/);
});

test('inline and display math share editor delimiters without replacing user text', () => {
  const html = parseMarkdown('INKSPACE_MATH_TOKEN_0__ $x_1$\n\n$$\n\\frac{1}{2}\n$$\n');
  assert.match(html, /INKSPACE_MATH_TOKEN_0__/);
  assert.match(html, /class="math-inline"/);
  assert.match(html, /class="math-block"/);
  assert.match(html, /<mfrac>/);
});

test('frontmatter, callouts and wiki labels use escaped text', () => {
  const html = parseMarkdown('---\ntitle: A & B\n---\n> [!tip] <title>\n> **重点** [[中文|A & B]]');
  assert.match(html, /<code>A &amp; B<\/code>/);
  assert.match(html, /callout-tip/);
  assert.match(html, /&lt;title&gt;/);
  assert.match(html, /<strong>重点<\/strong>/);
  assert.match(html, /class="wiki-link"[^>]+>A &amp; B<\/a>/);
});

test('repeated footnote references share a number only within their own document', () => {
  const html = parseMarkdown('正文[^b]、重复[^b]、再见[^a]\n\n[^a]: first\n[^b]: second');
  assert.equal(html.match(/href="#fn-b">\[1\]/g)?.length, 2);
  assert.equal(html.match(/id="fn-b"/g)?.length, 1);
  assert.ok(html.indexOf('>second</li>') < html.indexOf('>first</li>'));
  assert.doesNotMatch(parseMarkdown('下一篇[^b]'), /footnote-ref/);
});
