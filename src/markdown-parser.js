import katex from 'katex';
import { Marked } from 'marked';
import { splitFrontmatter } from './markdown-meta.js';
import { blockTokenizer, inlineTokenizer } from './math-tokenizers.js';

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function renderFormula(source, displayMode = false) {
  const formula = String(source || '').trim();
  if (!formula) return '';
  try {
    return katex.renderToString(formula, { displayMode, output: 'mathml', throwOnError: false, strict: 'ignore' });
  } catch {
    return `<code>${escapeHtml(formula)}</code>`;
  }
}

function renderFrontmatter(frontmatter) {
  if (!frontmatter) return '';
  const rows = frontmatter.split(/\r?\n/).map((line) => {
    const separator = line.indexOf(':');
    if (separator < 1) return '';
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    return key ? `<div><span>${escapeHtml(key)}</span><code>${escapeHtml(value)}</code></div>` : '';
  }).join('');
  return `<section class="markdown-frontmatter" aria-label="文档属性">${rows}</section>`;
}

const calloutTypes = new Set(['note', 'info', 'tip', 'success', 'important', 'warning', 'caution', 'quote', 'example']);

// Let Marked consume code spans and fenced blocks intact, rather than looking
// for formulas and links in the entire source and replacing placeholder strings.
const extensions = [
  {
    name: 'blockMath',
    level: 'block',
    start: (src) => src.search(/^ {0,3}\$\$[ \t]*$/m),
    tokenizer: blockTokenizer,
    renderer: ({ formula }) => `<div class="math-block" aria-label="数学公式">${renderFormula(formula, true)}</div>`,
  },
  {
    name: 'inlineMath',
    level: 'inline',
    start: (src) => src.indexOf('$'),
    tokenizer: inlineTokenizer,
    renderer: ({ formula }) => `<span class="math-inline" aria-label="数学公式">${renderFormula(formula)}</span>`,
  },
  {
    name: 'wikiLink',
    level: 'inline',
    start: (src) => src.indexOf('[['),
    tokenizer(src) {
      const match = /^\[\[([^\]|#\n]+)(?:\|([^\]\n]+))?\]\]/.exec(src);
      const page = match?.[1].trim();
      if (page) return { type: 'wikiLink', raw: match[0], page, text: (match[2] || page).trim() };
    },
    renderer: ({ page, text }) => `<a class="wiki-link" href="#page-${encodeURIComponent(page)}" title="本地页面链接">${escapeHtml(text)}</a>`,
  },
  {
    name: 'callout',
    level: 'block',
    tokenizer(src) {
      const header = /^>[ \t]*\[!([A-Za-z]+)\][+-]?[ \t]*([^\n]*)(?:\n|$)/.exec(src);
      if (!header) return;
      const body = /^(?:>[^\n]*(?:\n|$))*/.exec(src.slice(header[0].length))[0];
      const type = header[1].toLowerCase();
      return {
        type: 'callout', raw: header[0] + body, body: body.replace(/^> ?/gm, ''),
        kind: calloutTypes.has(type) ? type : 'note',
        title: header[2] || type[0].toUpperCase() + type.slice(1),
      };
    },
    renderer: ({ kind, title, body }) => `<aside class="markdown-callout callout-${kind}" data-callout="${kind}"><strong>${escapeHtml(title)}</strong><div>${parseMarkdown(body)}</div></aside>`,
  },
];

// Returns unsanitized parser output. Only renderMarkdown applies the HTML allowlist.
export function parseMarkdown(markdown) {
  const { frontmatter, body } = splitFrontmatter(String(markdown || ''));
  const definitions = new Map();
  const used = new Map();
  const parser = new Marked({
    gfm: true,
    breaks: true,
    extensions: [
      ...extensions,
      {
        name: 'footnoteDefinition',
        level: 'block',
        start: (src) => src.search(/^\[\^[^\]\n]+\]:/m),
        tokenizer(src) {
          const match = /^\[\^([^\]\n]+)\]:[ \t]*([^\n]+)(?:\n|$)/.exec(src);
          if (!match) return;
          definitions.set(match[1], match[2].trim());
          return { type: 'footnoteDefinition', raw: match[0] };
        },
        renderer: () => '',
      },
      {
        name: 'footnoteReference',
        level: 'inline',
        tokenizer(src) {
          const match = /^\[\^([^\]\n]+)\]/.exec(src);
          if (match) return { type: 'footnoteReference', raw: match[0], id: match[1] };
        },
        renderer({ id, raw }) {
          if (!definitions.has(id)) return escapeHtml(raw);
          if (!used.has(id)) used.set(id, used.size + 1);
          return `<sup class="footnote-ref"><a href="#fn-${escapeHtml(id)}">[${used.get(id)}]</a></sup>`;
        },
      },
    ],
  });
  const html = renderFrontmatter(frontmatter) + parser.parse(body);
  if (!used.size) return html;
  const items = [...used.keys()].map((id) => `<li id="fn-${escapeHtml(id)}">${escapeHtml(definitions.get(id))}</li>`).join('');
  return html + `<section class="markdown-footnotes" aria-label="脚注"><ol>${items}</ol></section>`;
}
