import CodeBlock from '@tiptap/extension-code-block';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { colorRanges, languageName } from './highlight';
import { displayDiagram } from './diagrams';

const key = new PluginKey('codeColors');
const ranges = new WeakMap();

function decorations(doc, edit) {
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
        button.timer = setTimeout(() => displayDiagram(output, text), 250);
        return button;
      }, { key: 'diagram:' + text, side: -1, destroy: (dom) => clearTimeout(dom.timer), stopEvent: () => true }));
    } else {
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
  addOptions() { return { ...this.parent(), onEdit: null }; },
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
    const render = (doc) => decorations(doc, this.options.onEdit);
    return [...this.parent(), new Plugin({
      key,
      state: {
        init: (_, state) => render(state.doc),
        apply: (tr, previous) => tr.docChanged ? render(tr.doc) : previous,
      },
      props: { decorations: (state) => key.getState(state) },
    })];
  },
});
