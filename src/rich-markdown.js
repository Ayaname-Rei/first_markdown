import { Node } from '@tiptap/core';
import TaskList from '@tiptap/extension-task-list';
import { Table } from '@tiptap/extension-table';
import { preserveLineEndings } from './markdown-meta.js';
import { paragraphStart } from './block-scan.js';
import Paragraph from '@tiptap/extension-paragraph';
import { wikiToken } from './wiki.js';
import { imageSize } from './image-size.js';
import { editTableSource, editHTMLTable, hasSpans, tableHTML } from './table-source.js';
import { flatBlocks } from './page-model.js';
import { showImage, watchImage } from './images.js';

// Tiptap splits its entire input into lines. A flush-left non-list line
// ends the list, as does a blank line followed by any flush-left content.
// Preserve indentation, leading blanks and the last item's newline for raw.
const tasks = TaskList.config.markdownTokenizer;
export const NoteTasks = TaskList.extend({
  markdownTokenizer: {
    ...tasks,
    tokenize(src, tokens, helpers) {
      if (tasks.start(src) !== 0) return;
      const first = src.search(/\S/);
      const end = src.slice(first).search(/\n(?:[^\s+*-]|[^\S\n]*\n(?=\S))/);
      // Keep indentation and list boundaries in Tiptap. Plain checklist
      // labels need only one text token, with no inline extension probing.
      return tasks.tokenize(end < 0 ? src : src.slice(0, first + end + 1), tokens, {
        ...helpers,
        inlineTokens(text) {
          if (text && /^[\p{L}\p{M}\p{N} ，。！？、；：]+$/u.test(text)) {
            return [{ type: 'text', raw: text, text, escaped: false }];
          }
          return helpers.inlineTokens(text);
        },
      });
    },
  },
});

// Parsing an isolated <br> as arbitrary HTML rebuilds a schema and a DOM
// parser for every line break. Map it to Markdown's existing hard-break
// token. Leave raw HTML groups, attributes, escapes and code spans alone.
function tableBreaks(tokens) {
  let result;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'html') {
      if (!/^<br[ \t]*\/?>$/i.test(token.raw)) return tokens;
      result ??= tokens.slice();
      result[i] = { ...token, type: 'br' };
    } else if (token.tokens && ['strong', 'em', 'del', 'link'].includes(token.type)) {
      const children = tableBreaks(token.tokens);
      if (children !== token.tokens) {
        result ??= tokens.slice();
        result[i] = { ...token, tokens: children };
      }
    }
  }
  return result ?? tokens;
}

// A rectangular export can contain hundreds of thousands of literal cells.
// Avoid queuing a separate inline lexer and token array for each. Ask the
// configured lexer for the header and alignment, and keep all source offsets
// (including the blank lines consumed by GFM) exactly as it would.
function literalTable(src, delimiterEnd, helpers) {
  if (delimiterEnd < 0 || src.length < 16384 || src[0] !== '|') return;
  const blank = src.indexOf('\n\n', delimiterEnd);
  const end = blank < 0 ? src.length : blank;
  if (end - delimiterEnd < 16384) return;
  const header = src.slice(0, delimiterEnd);
  const [labels, separator] = header.split('\n');
  if (!labels.trimEnd().endsWith('|') || header.includes('\\') || header.includes('`')) return;
  const width = labels.split('|').length - 2;
  const parts = separator.trim().replace(/^\||\|$/g, '').split('|');
  if (width < 1 || parts.length !== width || !parts.every(s => /^:?-+:?$/.test(s.trim()))) return;
  const body = src.slice(delimiterEnd + 1, end);
  // Restrict punctuation to unambiguous text. In particular, GFM recognizes
  // bare www links and email, and extensions can interpret markup in cells.
  if (/[^\p{L}\p{M}\p{N} \t\n|.,，。！？、；：°%+-]/u.test(body) || /www\./i.test(body)) return;
  // A line containing only spaces or tabs can terminate the table or
  // become another row. Leave that decision to GFM.
  const rows = (body.endsWith('\n') ? body.slice(0, -1) : body).split('\n');
  if (rows.length < 256) return;
  for (const row of rows) {
    if (row[0] !== '|' || !row.trimEnd().endsWith('|')) return;
    let count = 0;
    for (let i = 1; i < row.length; i++) if (row[i] === '|') count++;
    if (count !== width) return;
  }
  const [token] = helpers.blockTokens(header);
  if (token?.type !== 'table' || token.raw !== header || token.header.length !== width) return;
  let through = end;
  while (src[through] === '\n') through++;
  return { ...token, raw: src.slice(0, through), literalRows: rows };
}

// The table start check only inspects the header and delimiter rows.
const table = Table.config.markdownTokenizer;
export const NoteTable = Table.extend({
  parseMarkdown(token, helpers) {
    const result = this.parent(token, {
      ...helpers,
      parseInline: tokens => helpers.parseInline(tableBreaks(tokens)),
    });
    if (token.literalRows) {
      for (const row of token.literalRows) {
        const cells = [];
        let from = 1;
        for (const align of token.align) {
          const end = row.indexOf('|', from);
          const text = row.slice(from, end).trim();
          const content = text ? [{ type: 'text', text }] : [];
          const cell = { type: 'tableCell', content: [{ type: 'paragraph', content }] };
          if (align) cell.attrs = { align };
          cells.push(cell);
          from = end + 1;
        }
        result.content.push({ type: 'tableRow', content: cells });
      }
    }
    return result;
  },
  markdownTokenizer: {
    ...table,
    start(src) {
      const header = src.indexOf('\n');
      if (header < 0) return -1;
      const end = src.indexOf('\n', header + 1);
      return table.start(end < 0 ? src : src.slice(0, end));
    },
    tokenize(src, tokens, helpers) {
      // Reject non-tables before Tiptap splits the entire block. Its pipe
      // escaping can apply even when the first row has no pipe.
      const header = src.indexOf('\n');
      if (header < 0) return;
      const end = src.indexOf('\n', header + 1);
      const delimiter = src.slice(header + 1, end < 0 ? src.length : end);
      if (!delimiter.includes('|') || !/^[ \t|:]*-[ \t|:-]*$/.test(delimiter)) return;
      return literalTable(src, end, helpers) ?? table.tokenize(src, tokens, helpers);
    },
  },
});

// Keep syntax that the common Markdown schema would otherwise flatten. The
// source of each atom belongs to the document, so it moves and undoes with it.
const specialBlocks = [
  ['文档属性', /^\uFEFF?---[ \t]*\n(?=[\s\S]*?:)[\s\S]*?\n---[ \t]*(?:\n|$)/],
  ['注释', /^ {0,3}<!--[\s\S]*?-->[ \t]*(?:\n|$)/],
  ['提示框', /^ {0,3}>[ \t]*\[![a-z]+\][^\n]*(?:\n {0,3}>[^\n]*)*(?:\n|$)/i],
  ['引用定义', /^ {0,3}\[[^\]\n]+\]:[^\n]*(?:\n(?: {2,}|\t)[^\n]*)*(?:\n|$)/],
];

export const MarkdownBlock = Node.create({
  name: 'markdownBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  isolating: true,
  addAttributes: () => ({ label: { default: 'Markdown' } }),
  renderHTML({ node }) {
    return ['pre', { class: 'verbatim-block', 'data-kind': node.attrs.label }, ['code', {}, 0]];
  },
  markdownTokenName: 'markdownBlock',
  markdownTokenizer: {
    name: 'markdownBlock', level: 'block',
    start: paragraphStart(/^ {0,3}(?:<!--|\[[^\]\n]+\]:|>\s*\[!)/m),
    tokenize(src, tokens) {
      for (const [label, pattern] of specialBlocks) {
        if (label === '文档属性' && tokens.length) continue;
        const raw = pattern.exec(src)?.[0];
        if (raw) return { type: 'markdownBlock', raw, label, text: raw.replace(/\n$/, '') };
      }
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.createNode('markdownBlock', { label: token.label }, [{ type: 'text', text: token.text }]);
  },
  renderMarkdown: (node) => (node.content || []).map((n) => n.text).join(''),
});

// Marked passes the accumulating token array to block tokenizers. Capture
// it during the initial parse, and drop the tokens as soon as we have source
// ranges. Nested parses and rewritten raw tokens must not seed an invalid map.
export function indexedMarkdownBlock(text) {
  const tokenizer = MarkdownBlock.config.markdownTokenizer;
  let captured;
  return MarkdownBlock.extend({
    markdownTokenizer: {
      ...tokenizer,
      tokenize(src, tokens) {
        captured ??= tokens;
        return tokenizer.tokenize(src, tokens);
      },
    },
    onCreate() {
      if (captured) this.storage.mapping = sourceSlices(this.editor.markdown, text, flatBlocks(this.editor.state.doc), captured) ?? undefined;
      captured = false;
      text = '';
      // Marked's configured tokenizer references its most recent lexer.
      // Release that token tree once the source ranges have been validated.
      this.editor.markdown.instance.lexer('');
    },
  });
}

const literals = /^\[\[[^\n\]]+\]\]|^\[\^[^\]\n]+\]|^!?\[(?:\\.|[^\]\n])*\]\[[^\]\n]*\]|^<!--[\s\S]*?-->/;
export const MarkdownLiteral = Node.create({
  name: 'markdownLiteral',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ raw: { default: '' } }),
  renderHTML({ node }) {
    const raw = node.attrs.raw;
    const link = wikiToken(raw);
    if (link) return ['span', { class: 'wiki-link', role: 'link', tabindex: 0, 'data-wiki-page': link.page, title: '打开 ' + link.page }, link.label];
    return ['span', { class: 'verbatim-inline', title: raw }, raw];
  },
  markdownTokenName: 'markdownLiteral',
  markdownTokenizer: {
    name: 'markdownLiteral', level: 'inline',
    start: (src) => src.search(/!?\[|<!--/),
    tokenize(src) {
      const raw = literals.exec(src)?.[0];
      if (raw) return { type: 'markdownLiteral', raw };
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode('markdownLiteral', { raw: token.raw }),
  renderMarkdown: (node) => node.attrs.raw,
});

// Tiptap normally unwraps standalone images into block nodes. Our reference
// is inline, so retain a paragraph even when the image is its only child.
export const ImageParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    if (token.tokens?.length === 1 && token.tokens[0].type === 'image') {
      return helpers.createNode('paragraph', {}, helpers.parseInline(token.tokens));
    }
    return this.parent(token, helpers);
  },
});

// Use Marked's built-in image parser for escaped characters and nested parentheses.
// Never load an arbitrary path or URL from a document into the renderer.
export const ImageReference = MarkdownLiteral.extend({
  name: 'imageReference',
  markdownTokenName: 'image',
  markdownTokenizer: null,
  addOptions: () => ({ context: () => null, onResize: null }),
  addAttributes: () => ({ raw: { default: '' }, alt: { default: '' }, href: { default: '' }, width: { default: null } }),
  addNodeView() {
    return ({ node, getPos }) => {
      const { raw, alt, href, width } = node.attrs;
      const dom = document.createElement('span');
      dom.className = 'verbatim-inline image-ref';
      dom.textContent = '图片 · ' + (alt || '未命名');
      dom.title = raw;
      const context = this.options.context();
      if (!context) return { dom, ignoreMutation: () => true };
      const load = signal => showImage(dom, context.root, context.note, href, alt, width, { signal }).then((img) => {
        if (!img) return;
        dom.title = '调整图片尺寸 · ' + alt;
        dom.tabIndex = 0;
        dom.setAttribute('role', 'button');
        dom.setAttribute('aria-label', dom.title);
        const resize = (event) => {
          event.preventDefault();
          event.stopPropagation();
          const pos = getPos();
          if (pos != null) this.options.onResize({ pos, node, alt, width, src: img.src,
            natural: img.naturalWidth, height: img.naturalHeight });
        };
        dom.onmousedown = (event) => event.preventDefault();
        dom.onclick = resize;
        dom.onkeydown = (event) => { if (event.key === 'Enter' || event.key === ' ') resize(event); };
      });
      return { dom, destroy: watchImage(dom, load), ignoreMutation: () => true };
    };
  },
  renderHTML({ node }) {
    return ['span', { class: 'verbatim-inline image-ref', title: node.attrs.raw }, '图片 · ' + (node.attrs.alt || '未命名')];
  },
  parseMarkdown: (token, helpers) => helpers.createNode('imageReference', { raw: token.raw, ...imageSize(token.text), href: token.href }),
});

const types = {
  heading: 'heading', paragraph: 'paragraph', hr: 'horizontalRule', table: 'table',
  taskList: 'taskList', code: 'codeBlock', blockquote: 'blockquote', markdownBlock: 'markdownBlock', blockMath: 'blockMath',
};

// Only reuse source slices when every lexer block maps unambiguously to a
// top-level editor node. Keep separators separate (including frontmatter).
function sourceSlices(manager, text, doc, captured) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const tokens = captured || manager.instance.lexer(normalized);
  if (!captured) manager.instance.lexer('');
  if (tokens.map((t) => t.raw).join('') !== normalized) return null;
  const slices = [];
  let offset = 0;
  for (const token of tokens) {
    if (token.type !== 'space') {
      if (slices.length >= doc.childCount) return null;
      const name = doc.child(slices.length).type.name;
      const htmlTable = token.type === 'html' && name === 'table' && /^\s*<table\b/i.test(token.raw);
      if (token.type === 'list' ? !/List$/.test(name) : !htmlTable && name !== types[token.type]) return null;
      slices.push({ from: offset, to: offset + token.raw.replace(/\n+$/, '').length });
    }
    offset += token.raw.length;
  }
  if (slices.length !== doc.childCount) return null;
  return { normalized, slices };
}

// For simple, line-oriented notes verify the original spelling of every
// paragraph before reusing its prefix. Any formatting, structure change,
// wrapped source line or ambiguous match falls back to Markdown serialization.
const plainLine = /^[\p{L}\p{M}\p{N}，。！？、；： ]+$/u;
const lineContainers = new Set(['blockquote', 'bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem']);
export function editPlainLines(source, before, after) {
  if (source.length < 16384) return;
  const lines = source.split('\n');
  let line = 0;
  function visit(old, next) {
    if (!old.sameMarkup(next) || old.childCount !== next.childCount) return false;
    if (old.type.name === 'paragraph') {
      const first = old.firstChild;
      const last = next.firstChild;
      if (old.childCount !== 1 || !first.isText || !last.isText || first.marks.length || last.marks.length) return false;
      while (line < lines.length && /^[> \t]*$/.test(lines[line])) line++;
      const raw = lines[line];
      if (!raw?.endsWith(first.text)) return false;
      const prefix = raw.slice(0, -first.text.length);
      if (!/^[> \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?$/.test(prefix)) return false;
      if (first.text !== last.text) {
        if (!plainLine.test(first.text) || !plainLine.test(last.text) || last.text !== last.text.trim()) return false;
        lines[line] = prefix + last.text;
      }
      line++;
      return true;
    }
    if (!lineContainers.has(old.type.name)) return false;
    for (let i = 0; i < old.childCount; i++) {
      if (!visit(old.child(i), next.child(i))) return false;
    }
    return true;
  }
  if (visit(before, after) && line === lines.length) return lines.join('\n');
}

function serializeBlocks(blocks, manager) {
  const content = blocks.content.map(node => hasSpans(node)
    ? { type: 'markdownBlock', content: [{ type: 'text', text: tableHTML(node) }] }
    : node.toJSON());
  return manager.serialize({ type: 'doc', content });
}

export function serializeEdits(doc, manager, baseline) {
  const original = baseline.blocks ??= flatBlocks(baseline.doc);
  const blocks = flatBlocks(doc);
  if (baseline.mapping === undefined) baseline.mapping = sourceSlices(manager, baseline.text, original);
  const mapping = baseline.mapping;
  const trailing = blocks.childCount === original.childCount + 1 && blocks.lastChild.type.name === 'paragraph'
    && blocks.lastChild.content.size === 0 && original.lastChild?.type.name !== 'paragraph';
  if (!mapping || (original.childCount !== blocks.childCount && !trailing)) return serializeBlocks(blocks, manager);
  let result = '';
  let offset = 0;
  for (const [index, slice] of mapping.slices.entries()) {
    const node = blocks.child(index);
    if (original.child(index).eq(node)) continue;
    if (node.type.name !== original.child(index).type.name || !node.content.size) return serializeBlocks(blocks, manager);
    const source = mapping.normalized.slice(slice.from, slice.to);
    let edited;
    if (node.type.name !== 'table') edited = editPlainLines(source, original.child(index), node);
    else if (/^\s*<table\b/i.test(source)) edited = editHTMLTable(source, original.child(index), node) ?? tableHTML(node);
    else if (hasSpans(node)) edited = tableHTML(node);
    else edited = editTableSource(source, original.child(index), node, manager);
    const next = edited ?? manager.serialize({ type: 'doc', content: [node.toJSON()] });
    result += mapping.normalized.slice(offset, slice.from) + next;
    offset = slice.to;
  }
  return result + mapping.normalized.slice(offset);
}

// Save timers, exports and mode switches must see this transaction's immutable
// tree, even when a newer transaction has already replaced editor.state.doc.
export function richSnapshot(doc, manager, baseline, previous = baseline.text, preserve) {
  let text;
  return {
    get formulaSource() { return text ?? previous; },
    toString() {
      if (text === undefined) {
        if (doc.eq(baseline.doc)) text = baseline.text;
        else {
          const next = serializeEdits(doc, manager, baseline);
          text = preserveLineEndings(baseline.text, preserve ? preserve(previous, next) : next);
        }
        doc = manager = baseline = previous = null;
      }
      return text;
    },
  };
}
