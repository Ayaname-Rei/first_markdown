import { DOMSerializer } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { Decoration } from '@tiptap/pm/view';
import { resolveSpan, rowSlots } from './block-index.js';

// Clip the DOM only. ProseMirror, clipboard and Markdown serialization
// always see the actual rowspan, including while a gap moves past a cell.
export function spanningCell(extension) {
  return extension.extend({
    addNodeView: () => ({ node, decorations }) => {
      if (node.attrs.rowspan <= 1) return null;
      const { dom, contentDOM } = DOMSerializer.renderSpec(document, node.type.spec.toDOM(node));
      function resize(outer) {
        const rows = outer.find(d => d.spec.visibleRows)?.spec.visibleRows ?? node.attrs.rowspan;
        if (dom.rowSpan !== rows) dom.rowSpan = rows;
      }
      resize(decorations);
      return {
        dom, contentDOM,
        update(next, outer) {
          if (!node.sameMarkup(next)) return false;
          resize(outer);
          return true;
        },
      };
    },
  });
}

export function continuation(span, start, end) {
  const dom = document.createElement('td');
  dom.contentEditable = 'false';
  dom.dataset.continuation = span.column;
  dom.dataset.owner = span.origin;
  dom.rowSpan = Math.min(end, span.end) - start;
  dom.colSpan = span.cell.attrs.colspan;
  dom.title = '合并单元格从第 ' + (span.origin + 1) + ' 行开始，点击前往';
  const label = dom.appendChild(document.createElement('span'));
  label.textContent = span.cell.textBetween(0, Math.min(96, span.cell.content.size), ' ', '…') || '合并单元格';
  return dom;
}

export function spanDecorations(items, block) {
  const { info, gaps, pos } = block;
  if (!info.carry) return;
  for (let i = 0; i <= gaps.length; i++) {
    const start = i ? gaps[i-1][1] : 0;
    const end = gaps[i]?.[0] ?? info.count;
    for (const span of info.carry.get(end) || []) {
      if (span.origin < start) continue;
      const { cell, offset } = resolveSpan(block, span);
      const at = pos + 1 + offset;
      items.push(Decoration.node(at, at + cell.nodeSize, {}, { visibleRows: end - span.origin }));
    }
    if (info.carry.has(start)) {
      for (const slot of rowSlots(block, start)) {
        if (slot.origin === start) continue;
        const owner = pos + slot.offset + 3;
        items.push(Decoration.widget(pos + 1 + slot.insert, view => {
          const dom = continuation(slot, start, end);
          dom.setAttribute('role', 'button');
          dom.tabIndex = 0;
          dom.setAttribute('aria-label', dom.title + ' · ' + dom.textContent);
          const jump = event => {
            event.preventDefault();
            if (view.isDestroyed) return;
            const { state } = view;
            view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(owner))).scrollIntoView());
            view.focus();
          };
          dom.onmousedown = event => event.preventDefault();
          dom.onclick = jump;
          dom.onkeydown = event => {
            if (event.key === 'Enter' || event.key === ' ') jump(event);
          };
          return dom;
        }, { raw: true, side: -1, stopEvent: () => true, ignoreSelection: true }));
      }
    }
  }
}
