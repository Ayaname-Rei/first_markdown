import { Node } from '@tiptap/core';
import { simpleNote } from './simple-notes.js';
import { Markdown } from '@tiptap/markdown';
import { EditorState, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { canJoin } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isPaged, livePages, packBlocks, pageIndex, pageSize, pageThreshold, pageType,
  estimatedHeight, unwrapSlice } from './page-model.js';

const windowKey = new PluginKey('longDocumentWindow');
const controllers = new WeakMap();
export function pageController(surface) {
  const flow = controllers.get(surface);
  return flow?.active ? flow : null;
}

export const LongDocument = Node.create({
  name: 'doc', topNode: true, content: 'block+ | layoutPage+',
  renderMarkdown: (node, h) => h.renderChildren(node.content || [], '\n\n'),
});

export const PagedMarkdown = Markdown.extend({
  onBeforeCreate() {
    const { options } = this.editor;
    const note = this.editor.storage.markdownBlock && options.contentType === 'markdown' &&
      typeof options.content === 'string' && simpleNote(options.content);
    if (note) {
      // Initialize the normal manager for paste and serialization. Preserve
      // source ranges so the first edit doesn't trigger another full parse.
      options.content = note.doc;
      options.contentType = 'json';
      this.editor.storage.markdownBlock.mapping = note.mapping;
    }
    try { this.parent(); }
    finally { if (note) options.contentType = 'markdown'; }
    const initial = options.content;
    if (initial?.content?.length >= pageThreshold) {
      this.editor.options.content = { type: 'doc', content: packBlocks(initial.content) };
    }
  },
});

function windowState(doc, selection, center, index = pageIndex(doc), through = center) {
  const shown = livePages(index.pages.length, center, selection);
  // The viewport can span more pages than the normal scroll buffer, e.g.
  // a portrait monitor showing short paragraphs at a small type size.
  for (let i = center + 1; i <= through && i < index.pages.length; i++) shown.add(i);
  const items = [];
  for (const i of shown) {
    const { node, pos } = index.pages[i];
    items.push(Decoration.node(pos, pos + node.nodeSize, { 'data-mounted': 'true' }, { live: true }));
  }
  return { index, shown, center, through, decorations: DecorationSet.create(doc, items) };
}

// Supply the same live pages to both the first EditorView paint and
// plugin initialization. Avoid building placeholder views for pages that
// will immediately be replaced by their editable counterparts.
const opening = new WeakMap();
export function initialPages(state, blocks) {
  if (!isPaged(state.doc) || windowKey.getState(state)) return blocks;
  const pages = windowState(state.doc, state.selection, 0);
  opening.set(state.doc, { pages, selection: state.selection });
  return blocks.add(state.doc, pages.decorations.find());
}

function initializePages(_, state) {
  const cached = opening.get(state.doc);
  opening.delete(state.doc);
  return cached?.selection.eq(state.selection) ? cached.pages : windowState(state.doc, state.selection, 0);
}

// Backspace/Delete at a view boundary should join the two paragraphs in a
// single undoable transaction, not merely erase an invisible wrapper.
function joinAcrossPage(editor, forward) {
  const { doc, selection } = editor.state;
  const { $from } = selection;
  if (!isPaged(doc) || !selection.empty || $from.depth !== 2 || !$from.parent.isTextblock) return false;
  if (forward ? $from.parentOffset !== $from.parent.content.size || $from.indexAfter(1) !== $from.node(1).childCount
    : $from.parentOffset !== 0 || $from.index(1) !== 0) return false;
  const cut = forward ? $from.after(1) : $from.before(1);
  if (cut === 0 || cut === doc.content.size || !canJoin(doc, cut)) return false;
  const tr = editor.state.tr.join(cut);
  const side = tr.doc.resolve(cut - 1);
  if (side.nodeBefore?.isTextblock && side.nodeAfter?.isTextblock && canJoin(tr.doc, cut - 1)) {
    tr.join(cut - 1);
    tr.setSelection(TextSelection.create(tr.doc, cut - 2));
  }
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

// Split only oversized pages after a paste or many paragraph breaks. Split
// steps are part of the edit so selections and history are mapped by PM.
function rebalance(transactions, _old, state) {
  if (!transactions.some((tr) => tr.docChanged)) return;
  const tr = state.tr;
  if (!isPaged(state.doc)) {
    if (state.doc.childCount < pageThreshold) {
      if (!state.doc.lastChild.isTextblock && state.doc.lastChild.isAtom) {
        return tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create());
      }
      return;
    }
    // Select-all followed by a large paste can replace all of the wrappers.
    const range = state.doc.resolve(0).blockRange(state.doc.resolve(state.doc.content.size));
    tr.wrap(range, [{ type: state.schema.nodes[pageType] }]);
  }
  const start = tr.steps.length;
  tr.doc.forEach((page, pos) => {
    if (page.childCount <= pageSize * 2) return;
    page.forEach((_, offset, index) => {
      if (index && index % pageSize === 0) tr.split(tr.mapping.slice(start).map(pos + 1 + offset));
    });
  });
  const last = tr.doc.lastChild.lastChild;
  if (!last.isTextblock && last.isAtom) tr.insert(tr.doc.content.size - 1, state.schema.nodes.paragraph.create());
  if (tr.docChanged) return tr;
}

function isLive(decorations) {
  return decorations.some((item) => item.spec.live);
}

function spacerHeight(node, storage) {
  const value = storage.sizes.get(node);
  if (value?.key === storage.key) return value.height + 'px';
  return estimatedHeight(node, storage.columns, storage.line) + 'em';
}

export const LayoutPage = Node.create({
  name: pageType,
  content: 'block+',
  selectable: false,
  priority: 1100,
  addStorage: () => ({ sizes: new WeakMap(), key: '', columns: 44, line: 1.85 }),
  renderHTML: () => ['div', 0],
  renderMarkdown: (node, h) => h.renderChildren(node.content || [], '\n\n'),
  addKeyboardShortcuts() {
    const boundary = (end, extend) => {
      const { state, view } = this.editor;
      if (!isPaged(state.doc)) return false;
      const next = end ? TextSelection.atEnd(state.doc) : TextSelection.atStart(state.doc);
      const selection = extend ? TextSelection.between(state.selection.$anchor, next.$head) : next;
      view.dispatch(state.tr.setMeta(windowKey, { center: end ? state.doc.childCount - 1 : 0 })
        .setSelection(selection).scrollIntoView());
      return true;
    };
    return {
      'Mod-Home': () => boundary(false, false),
      'Mod-End': () => boundary(true, false),
      'Mod-Shift-Home': () => boundary(false, true),
      'Mod-Shift-End': () => boundary(true, true),
      Backspace: () => joinAcrossPage(this.editor, false),
      Delete: () => joinAcrossPage(this.editor, true),
    };
  },
  onCreate() {
    // The editor state now owns the immutable tree. Do not retain the full
    // transient Markdown JSON as a second copy for the lifetime of the tab.
    if (typeof this.editor.options.content === 'object') this.editor.options.content = '';
  },
  onDestroy() {
    // History and React may keep the most recent editor object reachable.
    // Tiptap caches its state on unmount for remounting. Drop that cache only
    // on final destruction, after the real view has detached. This doesn't
    // dispatch an edit, mutate a pending save or affect preview round trips.
    const editor = this.editor;
    editor.on('unmount', () => {
      editor.view.updateState(EditorState.create({ schema: editor.schema }));
    });
  },
  addNodeView() {
    const storage = this.storage;
    return ({ node, decorations }) => {
      const live = isLive(decorations);
      const dom = document.createElement('div');
      dom.className = live ? 'page-panel' : 'page-spacer';
      let observer;
      if (live) {
        observer = new ResizeObserver(([entry]) => {
          const height = entry.borderBoxSize[0].blockSize;
          if (height && dom.isConnected) storage.sizes.set(node, { height, key: storage.key });
        });
        observer.observe(dom);
      } else {
        dom.style.height = spacerHeight(node, storage);
        dom.setAttribute('aria-hidden', 'true');
      }
      return {
        dom, contentDOM: live ? dom : undefined,
        update(next, outer) {
          if (live !== isLive(outer)) return false;
          if (node !== next && !live) dom.style.height = spacerHeight(next, storage);
          node = next;
          return true;
        },
        ignoreMutation: ({ type, target }) => !live || (type === 'attributes' && target === dom),
        destroy: () => observer?.disconnect(),
      };
    };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      key: windowKey,
      state: {
        init: initializePages,
        apply(tr, previous) {
          const target = tr.getMeta(windowKey);
          if (tr.docChanged) {
            const old = previous.index.pages[previous.center];
            const mapped = old ? tr.doc.resolve(tr.mapping.map(old.pos)).index(0) : 0;
            const center = Math.min(mapped, tr.doc.childCount - 1);
            return windowState(tr.doc, tr.selection, center, undefined, center + previous.through - previous.center);
          }
          if (!target && !tr.selectionSet) return previous;
          const { center, through } = target || previous;
          return windowState(tr.doc, tr.selection, center, previous.index, through);
        },
      },
      props: {
        decorations: (state) => windowKey.getState(state).decorations,
        transformCopied: unwrapSlice,
        transformPasted: unwrapSlice,
      },
      appendTransaction: rebalance,
    })];
  },
});

const headings = 'h1,h2,h3,h4,h5,h6';

// Use the page boxes themselves as a height index. Binary search avoids a
// full DOM scan on scroll. Attach this only after EditorContent has mounted.
export function connectPages(editor, viewport) {
  if (!editor || editor.isDestroyed || !viewport || !editor.storage.layoutPage) return;
  const view = editor.view;
  const surface = view.dom;
  const storage = editor.storage.layoutPage;
  const layout = () => windowKey.getState(view.state);
  const box = (i) => surface.children[i];
  function locate(y) {
    let low = 0;
    let high = surface.childElementCount - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (box(mid).getBoundingClientRect().bottom <= y) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  function centerOn(center, through = center) {
    const state = layout();
    if (!state.index.pages[center] || (state.center === center && through <= state.through)) return;
    view.dispatch(view.state.tr.setMeta(windowKey, { center, through }).setMeta('addToHistory', false));
  }
  function sync() {
    if (editor.isDestroyed || !layout().index.pages.length || !surface.isConnected) return;
    const bounds = viewport.getBoundingClientRect();
    const index = locate(bounds.top + 1);
    const last = locate(bounds.bottom + 80);
    const { center, shown } = layout();
    // Test the whole visible range, since the final page and selection
    // endpoints can be mounted on the far side of an unmounted gap.
    let missing = false;
    for (let i = index; i <= last; i++) {
      if (!shown.has(i)) { missing = true; break; }
    }
    if (missing || Math.abs(index - center) > (center === 0 ? 0 : 1)) {
      const before = box(index).getBoundingClientRect().top;
      centerOn(index, last);
      const shift = box(index).getBoundingClientRect().top - before;
      if (Math.abs(shift) > 0.5) viewport.scrollTop += shift;
    }
  }
  function resize() {
    if (editor.isDestroyed || !surface.clientWidth || !layout().index.pages.length) return;
    // Check coverage before writing heights, including height-only resizes.
    sync();
    const style = getComputedStyle(surface);
    const key = [surface.clientWidth, style.font, style.lineHeight].join('/');
    if (key === storage.key) return;
    const font = parseFloat(style.fontSize);
    storage.key = key;
    storage.line = parseFloat(style.lineHeight) / font || 1.85;
    storage.columns = Math.max(5, Math.floor(surface.clientWidth / font));
    layout().index.pages.forEach(({ node }, i) => {
      if (layout().shown.has(i)) return;
      const height = spacerHeight(node, storage);
      if (box(i).style.height !== height) box(i).style.height = height;
    });
  }
  const controller = {
    sync,
    get active() { return !editor.isDestroyed && Boolean(layout()?.index.pages.length); },
    get count() { return layout().index.paragraphCount; },
    currentHeading() {
      const top = viewport.getBoundingClientRect().top + 48;
      const { pages, headings: entries } = layout().index;
      if (!entries.length) return 0;
      if (viewport.scrollTop > 0 && viewport.scrollHeight - viewport.scrollTop <= viewport.clientHeight + 1) return entries.length - 1;
      const index = locate(top);
      let current = pages[index].heading - 1;
      for (const h of box(index).querySelectorAll(headings)) {
        if (h.getBoundingClientRect().top > top) break;
        current++;
      }
      return Math.max(0, current);
    },
    heading(i, reveal = false) {
      const item = layout().index.headings[i];
      if (!item) return;
      if (reveal) centerOn(item.index);
      return box(item.index).querySelectorAll(headings)[item.local];
    },
    readingParagraph() {
      const y = viewport.getBoundingClientRect().top + 48;
      const index = locate(y);
      const start = layout().index.pages[index].paragraph;
      const paragraphs = box(index).querySelectorAll(':scope > p');
      const next = Array.from(paragraphs).findIndex((p) => p.getBoundingClientRect().bottom > y);
      return Math.min(this.count, start + (next < 0 ? paragraphs.length : next) + 1);
    },
    jumpParagraph(number) {
      const pages = layout().index.pages;
      const i = pages.findLastIndex((p) => p.paragraph < number);
      if (i < 0) return;
      centerOn(i);
      const p = box(i).querySelectorAll(':scope > p')[number - 1 - pages[i].paragraph];
      if (!p) return;
      const pos = view.posAtDOM(p, 0);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
      view.focus();
      p.scrollIntoView({ block: 'start' });
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        p.animate([{ backgroundColor: getComputedStyle(surface).getPropertyValue('--accent-soft') },
          { backgroundColor: 'transparent' }], { duration: 1200, easing: 'ease-in' });
      }
    },
    reveal(pos) { centerOn(view.state.doc.resolve(pos).index(0)); },
    mounted(pos) { return layout().shown.has(view.state.doc.resolve(pos).index(0)); },
  };
  controllers.set(surface, controller);
  const observer = new ResizeObserver(resize);
  // ResizeObserver runs before paint, after the editor has its final width.
  observer.observe(surface);
  observer.observe(viewport);
  return () => {
    controllers.delete(surface);
    observer.disconnect();
  };
}
