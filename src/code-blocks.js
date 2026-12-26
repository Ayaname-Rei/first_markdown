import CodeBlock from '@tiptap/extension-code-block';
import { ReplaceStep } from '@tiptap/pm/transform';
import { nearViewport } from './near-viewport';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { blockIndex } from './block-index';
import { colorRanges, languageName } from './highlight';
import { displayDiagram } from './diagrams';

const key = new PluginKey('codeColors');
const ranges = new WeakMap();

function decorations(doc, edit, lazyMedia) {
  const items = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.type.name !== 'codeBlock') return false;
    if (node.type.name !== 'codeBlock') return;
    const language = languageName(node.attrs.language);
    if (!language) return false;
    items.push(Decoration.node(pos, pos + node.nodeSize, { 'data-language': language }));
    if (language === 'mermaid') {
      const text = node.textContent;
      items.push(Decoration.widget(pos + node.nodeSize, (_view, getPos) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'diagram-widget';
        button.setAttribute('aria-label', '编辑图表');
        const output = document.createElement('span');
        output.textContent = '正在绘制图表…';
        const label = document.createElement('span');
        label.textContent = '编辑图表';
        button.append(output, label);
        button.onclick = () => {
          const to = getPos();
          if (to != null) edit({ from: to - node.nodeSize, to, text });
        };
        const load = () => { button.timer = setTimeout(() => displayDiagram(output, text), 250); };
        if (lazyMedia) button.stopObserving = nearViewport(button, load);
        else load();
        return button;
      }, { key: 'diagram:' + text, side: -1, destroy: (dom) => {
        dom.stopObserving?.();
        clearTimeout(dom.timer);
      }, stopEvent: () => true }));
    } else {
      if (blockIndex(node)) {
        const parent = doc.resolve(pos).parent;
        if (parent === doc || parent.type.name === 'layoutPage') return false;
      }
      if (!ranges.has(node)) ranges.set(node, colorRanges(node.textContent, language));
      for (const { from, to, name } of ranges.get(node)) {
        items.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: name }));
      }
    }
    return false;
  });
  return DecorationSet.create(doc, items);
}

// Tiptap's default serializer always writes three backticks, which can
// prematurely end a Markdown example containing another fenced block.
export const CodeFeatures = CodeBlock.extend({
  addOptions() { return { ...this.parent(), onEdit: null, lazyMedia: false }; },
  addAttributes() {
    return { ...this.parent(), fence: { default: '```', rendered: false } };
  },
  parseMarkdown(token, helpers) {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(token.raw)?.[1] || '```';
    return helpers.createNode('codeBlock', { language: token.lang || null, fence },
      token.text ? [helpers.createTextNode(token.text)] : []);
  },
  renderMarkdown(node) {
    const language = node.attrs?.language || '';
    const body = (node.content || []).map((child) => child.text).join('');
    const fence = node.attrs?.fence || '```';
    const mark = language.includes('`') ? '~' : fence[0];
    let length = fence.length;
    for (const match of body.matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*$/gm)) {
      if (match[1][0] === mark) length = Math.max(length, match[1].length + 1);
    }
    const boundary = mark.repeat(length);
    return [boundary + language, body, boundary].join('\n');
  },
  addProseMirrorPlugins() {
    const render = (doc) => decorations(doc, this.options.onEdit, this.options.lazyMedia);
    return [...this.parent(), new Plugin({
      key,
      state: {
        init: (_, state) => render(state.doc),
        apply(tr, previous) {
          if (!tr.docChanged) return previous;
          // A plain edit inside a single prose block can only shift code
          // positions. Remap the existing decorations without retokenizing.
          const step = tr.steps[0];
          if (tr.steps.length === 1 && step instanceof ReplaceStep && !step.slice.openStart && !step.slice.openEnd) {
            const from = tr.before.resolve(step.from);
            if (from.parent.isTextblock && !from.parent.type.spec.code && step.to <= from.end()
              && (!step.slice.size || (step.slice.content.childCount === 1 && step.slice.content.firstChild.isText))) {
              return previous.map(tr.mapping, tr.doc);
            }
          }
          return render(tr.doc);
        },
      },
      props: { decorations: (state) => key.getState(state) },
    })];
  },
});
