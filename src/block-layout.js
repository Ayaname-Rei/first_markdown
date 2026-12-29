import { Extension } from '@tiptap/core';
import TaskItem from '@tiptap/extension-task-item';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { blockIndex, findBlocks, hiddenParts, partAt, positionFor, reuseTableIndex } from './block-index.js';
import { codePainter, scrollSyntax } from './code-paint.js';
import { initialPages, pageController } from './virtual-pages.js';
import { lineHeightForGap, rowAtHeight, rowPadding, tableLines } from './table-metrics.js';
import { spanDecorations } from './table-spans.js';
import { tableScroll } from './table-scroll.js';

const key = new PluginKey('blockLayout');
const tableWindows = new WeakMap();

// Tiptap constructs EditorView before installing its plugins. Without
// these first-pass decorations Chromium builds every cell, image and
// formula just to destroy them in the next synchronous update.
const initialLayouts = new WeakMap();
export function initialBlockDecorations(state) {
  if (key.getState(state)) return null;
  const first = layout(state.doc, state.selection, findBlocks(state.doc));
  initialLayouts.set(state.doc, { selection: state.selection, first });
  return initialPages(state, first.decorations);
}

function initialize(_, state) {
  const cached = initialLayouts.get(state.doc);
  initialLayouts.delete(state.doc);
  return cached?.selection.eq(state.selection) ? cached.first : layout(state.doc, state.selection, findBlocks(state.doc));
}

export function blockLayout(editor) {
  return editor && !editor.isDestroyed ? key.getState(editor.state) : undefined;
}

// Keep the schema and document intact. A folded row, list item or quoted
// paragraph has a placeholder element without any descendant views.
function collapsed(inner) {
  let hidden = false;
  inner.forEachSet((set) => {
    if (set.find(0, 1, (spec) => spec.folded).length) hidden = true;
  });
  return hidden;
}

// ProseMirror already checks the node type for single-type node views.
// Share these callbacks across all the offscreen rows. In particular, a
// placeholder should not keep a closure over its original row after edits.
function updateFolded(_node, _outer, inner) {
  return collapsed(inner);
}
function ignoreFolded() { return true; }

function childView({ node, innerDecorations }) {
  const tag = node.type.name === 'tableRow' ? 'tr' : node.type.name === 'paragraph' ? 'p' : 'li';
  const dom = document.createElement(tag);
  if (collapsed(innerDecorations)) {
    dom.className = tag === 'tr' ? 'folded-row' : 'folded-item';
    dom.setAttribute('aria-hidden', 'true');
    return { dom, update: updateFolded, ignoreMutation: ignoreFolded };
  }
  return {
    dom, contentDOM: dom,
    update: (_next, _outer, decorations) => !collapsed(decorations),
    ignoreMutation: ({ type, target }) => type === 'attributes' && target === dom,
  };
}

// Register these views on the schema nodes before ProseMirror's first
// render. Installing them later as plugin props rebuilds every node.
export function windowedChild(extension) {
  return extension.extend({ addNodeView: () => childView });
}

// Only give single-line candidates an estimated height. Rich content,
// longer notes and nested lists still need a full layout to scroll accurately.
function shortTask(node) {
  const paragraph = node.firstChild;
  return node.childCount === 1 && paragraph.type.name === 'paragraph' && paragraph.childCount === 1 &&
    paragraph.firstChild.isText && !paragraph.firstChild.marks.length && paragraph.content.size <= 18;
}

export const WindowTaskItem = TaskItem.extend({
  addNodeView() {
    const render = this.parent();
    return (props) => {
      if (collapsed(props.innerDecorations)) return childView(props);
      const task = render(props);
      const update = task.update;
      task.dom.classList.toggle('short-task', shortTask(props.node));
      task.update = (node, outer, inner) => {
        if (collapsed(inner) || !update(node, outer, inner)) return false;
        task.dom.classList.toggle('short-task', shortTask(node));
        return true;
      };
      return task;
    };
  },
});

function containerView(items, { pos, node, info, gaps }) {
  for (const [i, j] of gaps) {
    const from = pos + 1 + info.starts[i];
    const to = pos + 1 + info.starts[j];
    items.push(Decoration.inline(from, to, {}, { folded: true }));
    items.push(Decoration.node(from, from + node.child(i).nodeSize, {
      class: 'block-gap item-gap', 'data-start': i, 'data-end': j, 'data-block': pos,
      style: 'height:' + (info.heights[j] - info.heights[i]) + 'em',
    }));
    if (info.type === 'orderedList') {
      items.push(Decoration.node(to, to + node.child(j).nodeSize, { value: String((node.attrs.start ?? 1) + j) }));
    }
  }
}

function tableView(items, block) {
  const { pos, node, info, gaps, lines } = block;
  spanDecorations(items, block);
  items.push(Decoration.node(pos, pos + node.nodeSize, {
    class: 'window-table', style: '--columns:' + info.columns,
  }));
  for (const [i, j] of gaps) {
    const from = pos + 1 + info.starts[i];
    const to = pos + 1 + info.starts[j];
    items.push(Decoration.inline(from, to, {}, { folded: true }));
    items.push(Decoration.node(from, from + node.child(i).nodeSize, {
      class: 'block-gap row-gap', 'data-start': i, 'data-end': j, 'data-block': pos,
      style: 'height:calc(' + (lines[j] - lines[i]) + 'lh + ' + (j - i) * rowPadding + 'px)',
    }));
  }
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
    if (block.info.type === 'table') {
      const sameWidth = previous?.columns === columns && old?.info.columns === block.info.columns;
      const lines = sameWidth && old.node === block.node ? old.lines :
        tableLines(block.node, columns, block.info.columns, sameWidth ? old : null);
      return { ...block, center, gaps, lines };
    }
    return { ...block, center, gaps };
  });
  if (!changed) return previous;
  const items = [];
  for (const block of next) {
    if (block.info.heights) containerView(items, block);
    else if (block.info.type === 'table') tableView(items, block);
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
        init: initialize,
        apply(tr, previous) {
          const action = tr.getMeta(key);
          if (!action && !tr.docChanged && (!tr.selectionSet || !previous.blocks.length)) return previous;
          let blocks = previous.blocks;
          if (tr.docChanged) {
            const centers = new Map();
            for (const block of blocks) {
              const pos = tr.mapping.map(block.pos);
              centers.set(pos, block.center);
              if (block.lines) reuseTableIndex(tr.doc.nodeAt(pos), block);
            }
            blocks = findBlocks(tr.doc).map((b) => ({ ...b, center: centers.get(b.pos) }));
          }
          if (action) blocks = blocks.map((b) => ({ ...b, center: action.shifts.get(b.pos) ?? b.center }));
          return layout(tr.doc, tr.selection, blocks, action?.columns ?? previous.columns, previous);
        },
      },
      view: (view) => codePainter(view, (state) => key.getState(state)),
      props: {
        handleDOMEvents: { beforeinput: directInput },
        decorations,
      },
    })];
  },
});

function hiddenAt(block, pos) {
  if (pos <= block.pos || pos >= block.pos + block.node.nodeSize) return -1;
  const index = partAt(block.info.starts, pos - block.pos - 1);
  return block.gaps.some(([a,b]) => a <= index && index < b) ? index : -1;
}

export function blockMounted(editor, pos) {
  return !blockLayout(editor)?.blocks.some(b => hiddenAt(b, pos) >= 0);
}

export function revealBlock(editor, pos) {
  // A match may need both the enclosing list and its inner table to mount.
  const shifts = new Map();
  for (const block of blockLayout(editor)?.blocks || []) {
    const index = hiddenAt(block, pos);
    if (index >= 0) shifts.set(block.pos, index);
  }
  if (shifts.size) move(editor.view, shifts);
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

// A large table still has one ProseMirror shell per row. Query the mounted
// gaps once per layout, not on every wheel tick before reaching the gap.
// Page changes can mount different blocks without changing the layout.
const mountedGaps = new WeakMap();
function gapElements(view, state) {
  const cached = mountedGaps.get(view);
  if (cached?.layout === state && !pageController(view.dom) &&
      cached.elements.every(el => el.isConnected)) return cached.elements;
  const elements = Array.from(view.dom.querySelectorAll('.block-gap'));
  mountedGaps.set(view, { layout: state, elements });
  return elements;
}

export function syncBlocks(editor, pane, scrolling = false, pin) {
  const state = blockLayout(editor);
  if (!state?.blocks.length || editor.view.composing) return;
  const view = editor.view;
  scrollSyntax(view);
  const bounds = pane.getBoundingClientRect();
  const preview = tableWindows.get(view);
  if (preview?.active) {
    if (!scrolling) return;
    if (preview.update(bounds)) return preview.sameSection;
    preview.clear();
  }
  const shifts = new Map();
  let target;
  for (const gap of gapElements(view, state)) {
    const rect = gap.getBoundingClientRect();
    if (!rect.height || rect.bottom < bounds.top - 440 || rect.top > bounds.bottom + 440) continue;
    const { start, end, block } = gap.dataset;
    const fraction = Math.max(0, Math.min(.999, (bounds.top + bounds.height / 2 - rect.top) / rect.height));
    const entry = state.blocks.find(b => b.pos === +block);
    if (entry?.lines) {
      if (scrolling) {
        if (rect.top >= bounds.bottom || rect.bottom <= bounds.top) continue;
        target = { gap, entry };
      }
      const lh = lineHeightForGap(entry.lines, +start, +end, rect.height);
      shifts.set(+block, rowAtHeight(entry.lines, +start, +end, lh, rect.height * fraction));
      continue;
    }
    const heights = entry?.info.heights;
    shifts.set(+block, heights ? partAt(heights, heights[start] + (heights[end] - heights[start]) * fraction)
      : +start + Math.floor((end - start) * fraction));
  }
  if (pin) shifts.set(pin.block, pin.index);
  if (!shifts.size) return;
  if (target && shifts.size === 1 && preview?.startAt(target.gap, target.entry, bounds)) return;
  // Wrapped cells can be taller than a collapsed row. Keep the visible row
  // in place as the set of rows above it changes.
  const row = document.elementFromPoint(bounds.left + bounds.width / 2,
    bounds.top + bounds.height / 2)?.closest('.window-table tr:not(.folded-row),li:not(.folded-item),blockquote > p:not(.folded-item)');
  const top = row?.getBoundingClientRect().top;
  move(view, shifts);
  const mounted = pin ? pin.table.rows[pin.index] : row;
  if (mounted?.isConnected && !mounted.classList.contains('folded-row')) {
    const drift = mounted.getBoundingClientRect().top - (pin?.top ?? top);
    if (Math.abs(drift) > 0.5) pane.scrollTop += drift;
  }
}

export function watchBlocks(editor, pane) {
  if (!editor || editor.isDestroyed || !pane) return;
  const view = editor.view;
  const surface = view.dom;
  const preview = tableScroll(editor, pane, pin => syncBlocks(editor, pane, false, pin));
  tableWindows.set(view, preview);
  const resize = new ResizeObserver(() => {
    if (!blockLayout(editor)?.blocks.length || !surface.clientWidth) return;
    const columns = Math.max(8, Math.floor(surface.clientWidth / parseFloat(getComputedStyle(surface).fontSize)));
    if (columns !== blockLayout(editor).columns) move(editor.view, new Map(), columns);
    syncBlocks(editor, pane);
  });
  resize.observe(surface);
  return () => {
    resize.disconnect();
    preview.destroy();
    mountedGaps.delete(view);
    tableWindows.delete(view);
  };
}
