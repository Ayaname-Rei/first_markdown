import DOMPurify from 'dompurify';
import katex from 'katex';
import { imageSize } from './image-size.js';
import { highlightCode, languageName } from './highlight';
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
  const references = [];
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
        start: (src) => src.search(/^ {0,3}\$\$[ \t]*\n/m),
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
        tokenizer(src) {
          const match = /^\[\[([^\]|#\n]+)(?:\|([^\]\n]+))?\]\]/.exec(src);
          if (match && match[1].trim()) return { type: 'pageLink', raw: match[0],
            page: match[1].trim(), label: (match[2] || match[1]).trim() };
        },
        renderer: ({ page, label }) => '<a class="wiki-link" href="#page-' + encodeURIComponent(page)
          + '" title="打开 ' + escapeHtml(page) + '">' + escapeHtml(label) + '</a>',
      },
      {
        name: 'noticeBlock', level: 'block', start: (src) => src.search(/^> *\[!/m),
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
        name: 'footnoteDefinition', level: 'block', start: (src) => src.search(/^\[\^/m),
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
          const index = references.indexOf(id);
          const n = index < 0 ? references.push(id) : index + 1;
          return '<sup class="footnote-ref"><a ' + (index < 0 ? 'id="ref-' + n + '" ' : '')
            + 'href="#fn-' + n + '">[' + n + ']</a></sup>';
        },
      },
    ],
  });
  return (source) => {
    let html = parser.parse(source);
    if (references.length) {
      const items = references.map((id, i) => '<li id="fn-' + (i + 1) + '">[' + (i + 1) + '] '
        + escapeHtml(definitions.get(id)) + ' <a href="#ref-' + (i + 1) + '" aria-label="返回正文">↩</a></li>');
      html += '<section class="markdown-footnotes" aria-label="脚注"><ol>' + items.join('') + '</ol></section>';
    }
    return html;
  };
}

export function renderMarkdown(markdown) {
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
  const raw = header + parserForDocument()(source);

  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: [
      'a', 'annotation', 'aside', 'b', 'blockquote', 'br', 'code', 'del', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
      'i', 'input', 'kbd', 'li', 'mark', 'math', 'menclose', 'mfrac', 'mi', 'mmultiscripts', 'mn', 'mo', 'mover', 'mpadded', 'mroot', 'mrow', 'ms', 'mspace', 'msqrt', 'mstyle', 'msub', 'msubsup', 'msup', 'mtable', 'mtd', 'mtext', 'mtr', 'munder', 'munderover', 'none', 'ol', 'p', 'pre', 's', 'section', 'semantics', 'span', 'strong', 'sup',
      'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul',
    ],
    ALLOWED_ATTR: ['accent', 'accentunder', 'aria-label', 'align', 'checked', 'class', 'colspan', 'data-callout', 'display', 'disabled', 'encoding', 'href', 'id', 'mathvariant', 'rowspan', 'separator', 'start', 'stretchy', 'title', 'type', 'xmlns'],
    FORBID_ATTR: ['background', 'src', 'srcset', 'style'],
  });
}
