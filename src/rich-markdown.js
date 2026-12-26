import { Node } from '@tiptap/core';
import Paragraph from '@tiptap/extension-paragraph';
import { wikiToken } from './wiki.js';
import { imageSize } from './image-size.js';
import { showImage } from './images.js';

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
    start: (src) => src.search(/^ {0,3}(?:<!--|\[[^\]\n]+\]:|>\s*\[!)/m),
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
      if (context) showImage(dom, context.root, context.note, href, alt, width).then((img) => {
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
      return { dom, ignoreMutation: () => true };
    };
  },
  renderHTML({ node }) {
    return ['span', { class: 'verbatim-inline image-ref', title: node.attrs.raw }, '图片 · ' + (node.attrs.alt || '未命名')];
  },
  parseMarkdown: (token, helpers) => helpers.createNode('imageReference', { raw: token.raw, ...imageSize(token.text), href: token.href }),
});

const types = {
  heading: 'heading', paragraph: 'paragraph', hr: 'horizontalRule', table: 'table',
  code: 'codeBlock', blockquote: 'blockquote', markdownBlock: 'markdownBlock', blockMath: 'blockMath',
};

// Only reuse source slices when every lexer block maps unambiguously to a
// top-level editor node. Keep separators separate (including frontmatter).
export function sourceSlices(manager, text, doc) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const tokens = manager.instance.lexer(normalized);
  if (tokens.map((t) => t.raw).join('') !== normalized) return null;
  const slices = [];
  let offset = 0;
  for (const token of tokens) {
    if (token.type !== 'space') {
      if (slices.length >= doc.childCount) return null;
      const name = doc.child(slices.length).type.name;
      if (token.type === 'list' ? !/List$/.test(name) : name !== types[token.type]) return null;
      slices.push({ from: offset, to: offset + token.raw.replace(/\n+$/, '').length });
    }
    offset += token.raw.length;
  }
  if (slices.length !== doc.childCount) return null;
  return { normalized, slices };
}

export function serializeEdits(editor, baseline) {
  const doc = editor.state.doc;
  const original = baseline.doc;
  const mapping = baseline.mapping;
  const trailing = doc.childCount === original.childCount + 1 && doc.lastChild.type.name === 'paragraph'
    && doc.lastChild.content.size === 0 && original.lastChild?.type.name !== 'paragraph';
  if (!mapping || (original.childCount !== doc.childCount && !trailing)) return editor.getMarkdown();
  let result = '';
  let offset = 0;
  for (const [index, slice] of mapping.slices.entries()) {
    const node = doc.child(index);
    if (original.child(index).eq(node)) continue;
    if (node.type.name !== original.child(index).type.name || !node.content.size) return editor.getMarkdown();
    const next = editor.markdown.serialize({ type: 'doc', content: [node.toJSON()] });
    result += mapping.normalized.slice(offset, slice.from) + next;
    offset = slice.to;
  }
  return result + mapping.normalized.slice(offset);
}
