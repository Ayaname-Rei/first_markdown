import { paragraphStart } from './block-scan.js';
import katex from 'katex';
import { wikiToken } from './wiki.js';
import { imageSize } from './image-size.js';
import { highlightCode, languageName } from './highlight.js';
import { Marked, marked } from 'marked';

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

// Run custom syntax in the lexer. Marked consumes fenced/indented code and
// code spans first, so examples are never rewritten by a global substitution.
function parserForDocument() {
  const definitions = new Map();
  const references = new Map();
  const renderer = new marked.Renderer();
  renderer.code = ({ text, lang }) => {
    const language = languageName(lang);
    const attr = language ? ' class="language-' + language + '"' : '';
    return '<pre><code' + attr + '>' + (highlightCode(text, language) ?? escapeHtml(text)) + '\n</code></pre>\n';
  };
  renderer.table = function (token) {
    return '<div class="tableWrapper">' + marked.Renderer.prototype.table.call(this, token) + '</div>';
  };
  renderer.image = ({ text, href }) => {
    const { alt, width } = imageSize(text);
    return '<span class="verbatim-inline image-ref" data-note-image="' + escapeHtml(href)
      + '" data-width="' + (width || '') + '" data-alt="' + escapeHtml(alt) + '" title="' + escapeHtml(href)
      + '">图片 · ' + escapeHtml(alt || '未命名') + '</span>';
  };
  const parser = new Marked({
    gfm: true, breaks: true, renderer,
    extensions: [
      {
        name: 'formulaBlock', level: 'block',
        start: paragraphStart(/^ {0,3}\$\$[ \t]*\n/m),
        tokenizer(src) {
          const match = /^ {0,3}\$\$[ \t]*\n([\s\S]*?)\n[ \t]*\$\$[ \t]*(?:\n|$)/.exec(src);
          if (match) return { type: 'formulaBlock', raw: match[0], formula: match[1] };
        },
        renderer: ({ formula }) => '<div class="math-block" aria-label="数学公式">' + renderFormula(formula, true) + '</div>',
      },
      {
        name: 'formulaInline', level: 'inline', start: (src) => src.indexOf('$'),
        tokenizer(src) {
          const match = /^\$(?!\$)((?:\\.|[^$\n\\])+?)\$(?!\$)/.exec(src);
          if (match) return { type: 'formulaInline', raw: match[0], formula: match[1] };
        },
        renderer: ({ formula }) => '<span class="math-inline" aria-label="数学公式">' + renderFormula(formula) + '</span>',
      },
      {
        name: 'pageLink', level: 'inline', start: (src) => src.indexOf('[['),
        tokenizer: wikiToken,
        renderer: ({ page, label }) => '<a class="wiki-link" href="#page-' + encodeURIComponent(page)
          + '" title="打开 ' + escapeHtml(page) + '">' + escapeHtml(label) + '</a>',
      },
      {
        name: 'noticeBlock', level: 'block', start: paragraphStart(/^> *\[!/m),
        tokenizer(src) {
          const header = /^> *\[!([a-z]+)\][+-]?[ \t]*([^\n]*)(?:\n|$)/i.exec(src);
          if (!header) return;
          const body = /^(?:>[^\n]*(?:\n|$))*/.exec(src.slice(header[0].length))[0];
          const type = header[1].toLowerCase();
          const kind = /^(note|info|tip|success|important|warning|caution|quote|example)$/.test(type) ? type : 'note';
          const title = header[2] || type[0].toUpperCase() + type.slice(1);
          return { type: 'noticeBlock', raw: header[0] + body, title, kind,
            tokens: this.lexer.blockTokens(body.replace(/^> ?/gm, ''), []) };
        },
        renderer({ title, kind, tokens }) {
          return '<aside class="markdown-callout callout-' + kind + '" data-callout="' + kind
            + '"><strong>' + escapeHtml(title) + '</strong><div>' + this.parser.parse(tokens) + '</div></aside>';
        },
      },
      {
        name: 'footnoteDefinition', level: 'block', start: paragraphStart(/^\[\^/m),
        tokenizer(src) {
          const match = /^\[\^([^\]\n]+)\]:[ \t]*([^\n]+)(?:\n|$)/.exec(src);
          if (!match) return;
          definitions.set(match[1], match[2].trim());
          return { type: 'footnoteDefinition', raw: match[0] };
        },
        renderer: () => '',
      },
      {
        name: 'footnoteReference', level: 'inline', start: (src) => src.indexOf('[^'),
        tokenizer(src) {
          const match = /^\[\^([^\]\n]+)\]/.exec(src);
          if (match) return { type: 'footnoteReference', raw: match[0], id: match[1] };
        },
        renderer({ raw, id }) {
          if (!definitions.has(id)) return escapeHtml(raw);
          const first = !references.has(id);
          if (first) references.set(id, references.size + 1);
          const n = references.get(id);
          return '<sup class="footnote-ref"><a ' + (first ? 'id="ref-' + n + '" ' : '')
            + 'href="#fn-' + n + '">[' + n + ']</a></sup>';
        },
      },
    ],
  });
  function footnotes() {
    if (references.size) {
      const items = Array.from(references.keys(), (id, i) => '<li id="fn-' + (i + 1) + '">[' + (i + 1) + '] '
        + escapeHtml(definitions.get(id)) + ' <a href="#ref-' + (i + 1) + '" aria-label="返回正文">↩</a></li>');
      return '<section class="markdown-footnotes" aria-label="脚注"><ol>' + items.join('') + '</ol></section>';
    }
    return '';
  }
  return { parser, footnotes };
}

// Resolve document-wide references in a single lexer pass. Only split at
// complete top-level blocks. Raw HTML can span multiple blocks, so it must
// be parsed and sanitized as one tree. Output is untrusted until sanitized.
export function* markdownChunks(markdown, batchSize = Infinity) {
  let source = String(markdown || '');
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  let header = '';
  if (match) {
    const rows = match[1].split(/\r?\n/).map((line) => {
      const split = line.indexOf(':');
      const key = split < 1 ? '' : line.slice(0, split).trim();
      return '<div><span>' + escapeHtml(key) + '</span><code>' + escapeHtml(line.slice(key ? split + 1 : 0).trim()) + '</code></div>';
    }).join('');
    header = '<section class="markdown-frontmatter" aria-label="文档属性">' + rows + '</section>';
    source = source.slice(match[0].length);
  }
  const { parser, footnotes } = parserForDocument();
  const tokens = parser.lexer(source);
  let batch = Math.max(1, batchSize);
  if (Number.isFinite(batch) && source.includes('<')) {
    parser.walkTokens(tokens, (token) => {
      if (token.type === 'html') batch = Infinity;
    });
  }
  for (let i = 0; ; i += batch) {
    const end = Math.min(i + batch, tokens.length);
    const done = end === tokens.length;
    const html = (i ? '' : header) + parser.parser(tokens.slice(i, end)) + (done ? footnotes() : '');
    yield { html, progress: done ? 1 : end / tokens.length };
    if (done) break;
  }
}
