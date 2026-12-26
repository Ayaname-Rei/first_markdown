import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { blockIndex, findBlocks, hiddenParts, partAt, positionFor } from './block-index.js';
import { colorRanges, languageName } from './highlight.js';
import { pageController } from './virtual-pages.js';

const key = new PluginKey('blockLayout');
const colors = new WeakMap();

export function blockLayout(editor) {
  return editor && !editor.isDestroyed ? key.getState(editor.state) : undefined;
}

// No table schema changes. Non-visible rows have a tr but no contentDOM,
// so ProseMirror need not build their thousands of individual cell views.
function collapsed(inner) {
  let hidden = false;
  inner.forEachSet((set) => {
    if (set.find(0, 1, (spec) => spec.hiddenRow).length) hidden = true;
  });
  return hidden;
}

function rowView(node, _view, _pos, _outer, inner) {
  const dom = document.createElement('tr');
  const hidden = collapsed(inner);
  if (hidden) {
    dom.className = 'folded-row';
    dom.setAttribute('aria-hidden', 'true');
  }
  return {
    dom, contentDOM: hidden ? undefined : dom,
    update: (next, outer, decorations) => next.type === node.type && collapsed(decorations) === hidden,
    ignoreMutation: ({ type, target }) => hidden || (type === 'attributes' && target === dom),
  };
}

function tableView(items, { pos, node, info, gaps }) {
  items.push(Decoration.node(pos, pos + node.nodeSize, {
    class: 'window-table', style: '--columns:' + node.firstChild.childCount,
  }));
  for (const [i, j] of gaps) {
    const from = pos + 1 + info.starts[i];
    const to = pos + 1 + info.starts[j];
    items.push(Decoration.inline(from, to, {}, { hiddenRow: true }));
    items.push(Decoration.node(from, from + node.child(i).nodeSize, {
      class: 'block-gap row-gap', 'data-start': i, 'data-end': j, 'data-block': pos,
      style: 'height:calc(' + (j - i) + ' * (1lh + 15px))',
    }));
  }
}

const tokenGroups = [
  ['key', /hljs-(keyword|selector-tag|meta|doctag|section)\b/],
  ['name', /hljs-(title|name|built_in|attr|attribute|type|selector-class)\b/],
  ['string', /hljs-(string|regexp|addition|symbol|template-tag)\b/],
  ['number', /hljs-(number|literal|deletion|variable|bullet)\b/],
  ['comment', /hljs-(comment|quote)\b/],
];

// Native highlights leave each visible run as a single text node. A few
// hundred inline decorations would fragment that node on every keystroke.
function paintCode(view, groups) {
  for (const { node, pos, info, gaps } of key.getState(view.state).blocks) {
    if (info.type !== 'codeBlock') continue;
    const language = languageName(node.attrs.language);
    if (!language || language === 'mermaid' || !view.nodeDOM(pos)?.isConnected) continue;
    let cache = colors.get(node);
    if (!cache) colors.set(node, cache = new Map());
    for (let i = 0; i < info.starts.length; i++) {
      if (gaps.some(([start, end]) => start <= i && i < end)) continue;
      const start = info.starts[i];
      const point = view.domAtPos(pos + start + 1, 1);
      if (point.node.nodeType !== Node.TEXT_NODE) continue;
      if (!cache.has(start)) {
        const text = node.textContent.slice(start, info.starts[i + 1]);
        cache.set(start, colorRanges(text, language));
        if (cache.size > 12) cache.delete(cache.keys().next().value);
      }
      for (const { from, to, name } of cache.get(start)) {
        const group = tokenGroups.find(([, pattern]) => pattern.test(name));
        if (!group || point.offset + to > point.node.length) continue;
        groups.get(group[0]).add(new StaticRange({
          startContainer: point.node, startOffset: point.offset + from,
          endContainer: point.node, endOffset: point.offset + to,
        }));
      }
    }
  }
}

function colorView(view) {
  let timer;
  const active = new Map();
  function clear() {
    clearTimeout(timer);
    for (const [name, colors] of active) {
      if (CSS.highlights.get('code-' + name) === colors) CSS.highlights.delete('code-' + name);
    }
    active.clear();
  }
  function update(view, previous) {
    if (previous && key.getState(previous) === key.getState(view.state) &&
      previous.doc === view.state.doc && view.state.doc.firstChild?.type.name !== 'layoutPage') return;
    clear();
    if (!key.getState(view.state).blocks.some(b => b.info.type === 'codeBlock')) return;
    timer = setTimeout(() => {
      if (view.isDestroyed || !view.dom.isConnected) return;
      for (const [name] of tokenGroups) active.set(name, new Highlight());
      paintCode(view, active);
      for (const [name, group] of active) {
        group.priority = -1;
        if (group.size) CSS.highlights.set('code-' + name, group);
      }
    }, previous && previous.doc !== view.state.doc ? 140 : 24);
  }
  update(view);
  return { update, destroy: clear };
}

function textView(items, block, columns) {
  const { node, info, pos, gaps } = block;
  const code = info.type === 'codeBlock';
  items.push(Decoration.node(pos, pos + node.nodeSize, {
    class: 'window-text' + (code && info.lengths ? ' wrap-code' : ''),
    spellcheck: 'false',
  }));
  for (const [i, j] of gaps) {
    const from = pos + 1 + info.starts[i];
    const to = pos + 1 + info.starts[j];
    let lines = 0;
    if (info.lengths) {
      for (let n = i; n < j; n++) lines += Math.ceil(info.lengths[n] / columns);
    } else lines = partAt(info.lines, info.starts[j]) - partAt(info.lines, info.starts[i]);
    items.push(Decoration.inline(from, to, { class: 'block-folded' }));
    items.push(Decoration.widget(from, () => {
      const dom = document.createElement('span');
      dom.className = 'block-gap text-gap';
      dom.setAttribute('aria-hidden', 'true');
      dom.dataset.start = i;
      dom.dataset.end = j;
      dom.dataset.block = pos;
      dom.style.height = lines + 'lh';
      return dom;
    }, { side: -1, marks: [], key: [pos, i, j, lines].join('/') }));
  }
}

function layout(doc, selection, blocks, columns = 44, previous) {
  let changed = !previous || previous.columns !== columns || blocks.length !== previous.blocks.length;
  const next = blocks.map((block, i) => {
    const center = Math.max(0, Math.min(block.info.starts.length - 1, block.center ?? 0));
    const gaps = hiddenParts(block, selection, center);
    const old = previous?.blocks[i];
    if (!old || old.node !== block.node || old.pos !== block.pos || old.center !== center
      || old.gaps.length !== gaps.length || gaps.some(([a,b], j) => old.gaps[j][0] !== a || old.gaps[j][1] !== b)) changed = true;
    return { ...block, center, gaps };
  });
  if (!changed) return previous;
  const items = [];
  for (const block of next) {
    if (block.info.type === 'table') tableView(items, block);
    else textView(items, block, columns);
  }
  return { columns, blocks: next, decorations: DecorationSet.create(doc, items) };
}

function decorations(state) {
  const { decorations, blocks } = key.getState(state);
  if (!blocks.length || !state.selection.empty) return decorations;
  const { $head } = state.selection;
  let depth = $head.depth;
  while (depth && $head.node(depth).type.name !== 'table') depth--;
  if (!depth || $head.depth < depth + 2) return decorations;
  const table = $head.node(depth);
  if (!blockIndex(table)) return decorations;
  const start = $head.before(depth);
  const cell = $head.before(depth + 2);
  const row = $head.before(depth + 1);
  if (!blocks.some((b) => b.pos === start)) return decorations;
  return decorations.add(state.doc, [
    Decoration.node(row, row + $head.node(depth + 1).nodeSize, { class: 'active-row' }),
    Decoration.node(cell, cell + $head.node(depth + 2).nodeSize, { class: 'active-cell' }),
  ]);
}

function move(view, shifts, columns) {
  view.dispatch(view.state.tr.setMeta(key, { shifts, columns }).setMeta('addToHistory', false));
}

// Avoid asking Chromium to diff the entire text block after a simple
// insertion. Keep paste, replacements and IME composition on the native path.
function directInput(view, event) {
  if (event.inputType !== 'insertText' || !event.cancelable || !view.editable ||
      event.isComposing || view.composing || !event.data || /[\r\n]/.test(event.data)) return false;
  const { state } = view;
  const { from, to, empty, $head } = state.selection;
  if (!empty || !$head.parent.isTextblock || !key.getState(state).blocks.some(b => b.node === $head.parent)) return false;
  const insert = () => state.tr.insertText(event.data, from, to).scrollIntoView();
  event.preventDefault();
  if (!view.someProp('handleTextInput', fn => fn(view, from, to, event.data, insert))) view.dispatch(insert());
  return true;
}

export const BlockLayout = Extension.create({
  name: 'blockLayout',
  priority: 1050,
  addKeyboardShortcuts() {
    // Browsers may stop a native selection at a non-editable spacer.
    const jump = (end, extend) => {
      if (!blockLayout(this.editor)?.blocks.length) return false;
      const { view, state } = this.editor;
      const edge = end ? TextSelection.atEnd(state.doc) : TextSelection.atStart(state.doc);
      const selection = extend ? TextSelection.between(state.selection.$anchor, edge.$head) : edge;
      view.dispatch(state.tr.setSelection(selection).scrollIntoView());
      return true;
    };
    return {
      'Mod-Home': () => jump(false, false),
      'Mod-End': () => jump(true, false),
      'Mod-Shift-Home': () => jump(false, true),
      'Mod-Shift-End': () => jump(true, true),
    };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      key,
      state: {
        init: (_, state) => layout(state.doc, state.selection, findBlocks(state.doc)),
        apply(tr, previous) {
          const action = tr.getMeta(key);
          if (!action && !tr.docChanged && (!tr.selectionSet || !previous.blocks.length)) return previous;
          let blocks = previous.blocks;
          if (tr.docChanged) {
            const centers = new Map(blocks.map((b) => [tr.mapping.map(b.pos), b.center]));
            blocks = findBlocks(tr.doc).map((b) => ({ ...b, center: centers.get(b.pos) }));
          }
          if (action) blocks = blocks.map((b) => ({ ...b, center: action.shifts.get(b.pos) ?? b.center }));
          return layout(tr.doc, tr.selection, blocks, action?.columns ?? previous.columns, previous);
        },
      },
      view: colorView,
      props: {
        handleDOMEvents: { beforeinput: directInput },
        nodeViews: { tableRow: rowView },
        decorations,
      },
    })];
  },
});

function containing(editor, pos) {
  return blockLayout(editor)?.blocks.find((b) => b.pos < pos && pos < b.pos + b.node.nodeSize);
}

export function blockMounted(editor, pos) {
  const block = containing(editor, pos);
  if (!block) return true;
  const i = partAt(block.info.starts, pos - block.pos - 1);
  return !block.gaps.some(([a,b]) => a <= i && i < b);
}

export function revealBlock(editor, pos) {
  const block = containing(editor, pos);
  if (!block || blockMounted(editor, pos)) return;
  move(editor.view, new Map([[block.pos, partAt(block.info.starts, pos - block.pos - 1)]]));
}

export function jumpInBlock(editor, block, number, column) {
  const pos = positionFor(block, number, column);
  const view = editor.view;
  pageController(view.dom)?.reveal(pos);
  revealBlock(editor, pos);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
  view.focus();
  const pane = view.dom.closest('.document-content');
  const box = pane.getBoundingClientRect();
  const cursor = view.coordsAtPos(pos);
  const parent = view.domAtPos(pos).node;
  const wrapper = (parent.nodeType === 1 ? parent : parent.parentElement).closest('pre,.tableWrapper');
  if (wrapper) {
    const bounds = wrapper.getBoundingClientRect();
    if (cursor.left < bounds.left || cursor.right > bounds.right) wrapper.scrollLeft += cursor.left - bounds.left - 16;
  }
  pane.scrollTop += cursor.top - box.top - box.height * .32;
}

export function syncBlocks(editor, pane) {
  const state = blockLayout(editor);
  if (!state?.blocks.length || editor.view.composing) return;
  const view = editor.view;
  const bounds = pane.getBoundingClientRect();
  const shifts = new Map();
  for (const gap of view.dom.querySelectorAll('.block-gap')) {
    const rect = gap.getBoundingClientRect();
    if (!rect.height || rect.bottom < bounds.top - 440 || rect.top > bounds.bottom + 440) continue;
    const { start, end, block } = gap.dataset;
    const fraction = Math.max(0, Math.min(.999, (bounds.top + bounds.height / 2 - rect.top) / rect.height));
    shifts.set(+block, +start + Math.floor((end - start) * fraction));
  }
  if (!shifts.size) return;
  // Wrapped cells can be taller than a collapsed row. Keep the visible row
  // in place as the set of rows above it changes.
  const row = document.elementFromPoint(bounds.left + bounds.width / 2,
    bounds.top + bounds.height / 2)?.closest('.window-table tr:not(.folded-row)');
  const top = row?.getBoundingClientRect().top;
  move(view, shifts);
  if (row?.isConnected && !row.classList.contains('folded-row')) {
    const drift = row.getBoundingClientRect().top - top;
    if (Math.abs(drift) > 0.5) pane.scrollTop += drift;
  }
}

export function watchBlocks(editor, pane) {
  if (!editor || editor.isDestroyed || !pane) return;
  const surface = editor.view.dom;
  const resize = new ResizeObserver(() => {
    if (!blockLayout(editor)?.blocks.length || !surface.clientWidth) return;
    const columns = Math.max(8, Math.floor(surface.clientWidth / parseFloat(getComputedStyle(surface).fontSize)));
    if (columns !== blockLayout(editor).columns) move(editor.view, new Map(), columns);
    syncBlocks(editor, pane);
  });
  resize.observe(surface);
  return () => resize.disconnect();
}
