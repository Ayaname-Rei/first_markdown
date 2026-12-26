import React, { useMemo, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { Pencil, Sigma } from 'lucide-react';
import { paragraphStart } from './block-scan';
import katex from 'katex';
import { Modal, ModalHeading } from './modal';

function renderFormula(formula, displayMode) {
  try {
    return katex.renderToString(formula, {
      displayMode, output: 'mathml', strict: 'ignore', throwOnError: true,
    });
  } catch {
    // Never insert error messages or the raw input as HTML.
    return null;
  }
}

export function FormulaDialog({ initial, onSubmit, onClose }) {
  const [draft, setDraft] = useState(initial.formula || '');
  const [type, setType] = useState(initial.type);
  const displayMode = type === 'blockMath';
  const title = initial.pos == null ? '插入公式' : '编辑公式';
  const formula = draft.trim();
  const html = useMemo(() => formula && renderFormula(formula, displayMode), [formula, displayMode]);
  const issue = !displayMode && /[\n$]/.test(formula)
    ? '行内公式不支持换行或 $ 符号。'
    : formula && !html ? '暂时无法渲染，请检查括号和 LaTeX 命令。' : '';
  function submit(event) {
    event.preventDefault();
    if (html && !issue) onSubmit(formula, type);
  }
  return (
    <Modal className="formula-dialog" title={title} onClose={onClose}>
      <ModalHeading icon={Sigma} title={title} onClose={onClose} />
      <form onSubmit={submit}>
        <div className="formula-type">
          <label htmlFor="formula-input">LaTeX 源码</label>
          {initial.pos == null ? (
            <div className="choice-buttons" role="group" aria-label="公式位置">
              {[['inlineMath', '行内'], ['blockMath', '独立行']].map(([id, name]) => (
                <button key={id} type="button" aria-pressed={type === id} className={type === id ? 'active' : ''} onClick={() => setType(id)}>{name}</button>
              ))}
            </div>
          ) : <span>{displayMode ? '独立行公式' : '行内公式'}</span>}
        </div>
        <textarea id="formula-input" value={draft} onChange={(event) => setDraft(event.target.value)} spellCheck={false}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter' && (!displayMode || event.metaKey || event.ctrlKey)) submit(event);
          }}
          placeholder="例如  c = \sqrt{a^2 + b^2}" rows={displayMode ? 4 : 2} />
        <p>直接输入公式，无需添加两侧的 $ 符号。</p>
        <h3>实时预览</h3>
        <div className="formula-preview">
          {issue ? <p role="alert">{issue}</p> : html
            ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <p>输入后在这里查看效果</p>}
        </div>
        <footer>
          <kbd>{displayMode ? 'Ctrl + Enter' : 'Enter'} 应用</kbd>
          <button type="button" className="dialog-button" onClick={onClose}>取消</button>
          <button type="submit" className="dialog-button primary" disabled={!html || Boolean(issue)}>应用公式</button>
        </footer>
      </form>
    </Modal>
  );
}

function FormulaNodeView({ node, extension, getPos }) {
  const displayMode = node.type.name === 'blockMath';
  const formula = node.attrs.formula || '';
  const html = useMemo(() => renderFormula(formula, displayMode), [formula, displayMode]);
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
      {html ? <span className="live-math-render" dangerouslySetInnerHTML={{ __html: html }} />
        : <span className="math-error">{formula || '空公式'}</span>}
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
