import React, { lazy, Suspense } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { Pencil } from 'lucide-react';
import { paragraphStart } from './block-scan';

const Formula = lazy(() => import('./formula').then(module => ({ default: module.Formula })));
const Dialog = lazy(() => import('./formula'));

export function FormulaDialog(props) {
  return <Suspense fallback={null}><Dialog {...props} /></Suspense>;
}

function FormulaNodeView({ node, extension, getPos }) {
  const displayMode = node.type.name === 'blockMath';
  const formula = node.attrs.formula || '';
  function edit(event) {
    event.preventDefault();
    event.stopPropagation();
    extension.options.onEdit({ type: node.type.name, pos: getPos(), formula });
  }
  return (
    <NodeViewWrapper
      as={displayMode ? 'div' : 'span'}
      className={'live-math-node ' + (displayMode ? 'live-math-block-node' : 'live-math-inline-node')}
      contentEditable={false} title="点击编辑公式" role="button" tabIndex={0}
      onMouseDown={(event) => event.preventDefault()} onClick={edit}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') edit(event); }}
    >
      <Suspense fallback={<span>{formula}</span>}>
        <Formula formula={formula} displayMode={displayMode} />
      </Suspense>
      <Pencil className="live-math-edit-icon" size={14} aria-hidden="true" />
    </NodeViewWrapper>
  );
}

function inlineTokenizer(src) {
  const match = /^\$(?!\$)([^$\r\n]+?)\$(?!\$)/.exec(src);
  if (!match) return undefined;
  return { type: 'inlineMath', raw: match[0], text: match[1], formula: match[1] };
}

export const InlineMath = Node.create({
  name: 'inlineMath',
  priority: 1100,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { formula: { default: '' } };
  },

  parseHTML() {
    return [{ tag: 'span[data-inline-math]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-inline-math': '', 'data-formula': node.attrs.formula })];
  },

  markdownTokenName: 'inlineMath',
  parseMarkdown(token, helpers) {
    return helpers.createNode('inlineMath', { formula: token.formula || token.text || '' });
  },
  renderMarkdown(node) {
    return `$${node.attrs.formula || ''}$`;
  },
  markdownTokenizer: {
    name: 'inlineMath',
    level: 'inline',
    start(src) { return src.indexOf('$'); },
    tokenize: inlineTokenizer,
  },

  addNodeView() {
    return ReactNodeViewRenderer(FormulaNodeView, { as: 'span' });
  },
});

function blockTokenizer(src) {
  // Keep the delimiters on their own lines, matching Obsidian/KaTeX display math.
  const match = /^[ \t]{0,3}\$\$[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\$\$[ \t]*(?:\r?\n|$)/.exec(src);
  if (!match) return undefined;
  return { type: 'blockMath', raw: match[0], text: match[1], formula: match[1] };
}

export const BlockMath = Node.create({
  name: 'blockMath',
  // Let Paragraph (1000) remain the default block in empty cells and lists.
  priority: 990,
  group: 'block',
  atom: true,
  selectable: true,
  isolating: true,

  addAttributes() {
    return { formula: { default: '' } };
  },

  parseHTML() {
    return [{ tag: 'div[data-block-math]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-block-math': '', 'data-formula': node.attrs.formula })];
  },

  markdownTokenName: 'blockMath',
  parseMarkdown(token, helpers) {
    return helpers.createNode('blockMath', { formula: token.formula || token.text || '' });
  },
  renderMarkdown(node) {
    return `$$\n${node.attrs.formula || ''}\n$$`;
  },
  markdownTokenizer: {
    name: 'blockMath',
    level: 'block',
    start: paragraphStart(/\$\$/),
    tokenize: blockTokenizer,
  },

  addNodeView() {
    return ReactNodeViewRenderer(FormulaNodeView, { as: 'div' });
  },
});
