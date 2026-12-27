import { lineHeightForGap, rowAtHeight, rowDistance, rowPadding } from './table-metrics.js';

// Table rows folded by the editor still own a non-editable, empty <tr>.
// While scrolling, fill just the visible ones without dispatching a full
// ProseMirror transaction for every change of the window. Editing always
// uses the real cell views. Never put document HTML into these placeholders.
export function visibleRows(start, end, top, height, pitch) {
  const first = Math.max(start, start + Math.floor(top / pitch) - 5);
  const last = Math.min(end, start + Math.ceil((top + height) / pitch) + 5);
  if (first >= last) return null;
  return { first, last };
}

// Use the estimate only for simple cells that fit one line. Spans, marks,
// embedded nodes, wrapped text and empty paragraphs need the normal layout.
export function plainRow(row, width) {
  const cells = [];
  for (let i = 0; i < row.childCount; i++) {
    const cell = row.child(i);
    const p = cell.firstChild;
    if (cell.type.name !== 'tableCell' || cell.attrs.colspan !== 1 || cell.attrs.rowspan !== 1 ||
        cell.attrs.colwidth || cell.childCount !== 1 || p.type.name !== 'paragraph' || p.childCount !== 1 ||
        !p.firstChild.isText || p.firstChild.marks.length) return;
    const text = p.firstChild.text;
    if (text.length > width * 2 || /[\t\r\n]/.test(text)) return;
    const units = text.replace(/[0-9 .,]/g, '').length;
    if (units + (text.length - units) * .6 > width) return;
    cells.push({ text, align: cell.attrs.align });
  }
  return cells;
}

// Render only schema tokens whose geometry we can reproduce safely. Links
// have the same typography but no navigation or focus target during a scroll.
const tags = new Map(Object.entries({
  bold: 'strong', italic: 'em', strike: 's', code: 'code', underline: 'u', link: 'a', highlight: 'mark',
}));

export function formattedRow(row) {
  const cells = [];
  for (let i = 0; i < row.childCount; i++) {
    const cell = row.child(i);
    const p = cell.firstChild;
    if (cell.type.name !== 'tableCell' || cell.attrs.colspan !== 1 || cell.attrs.rowspan !== 1 ||
        cell.attrs.colwidth || cell.childCount !== 1 || p.type.name !== 'paragraph' ||
        p.content.size > 4096 || p.childCount > 128) return;
    for (const part of p.content.content) {
      if ((!part.isText && part.type.name !== 'hardBreak') || part.marks.some(mark => !tags.has(mark.type.name))) return;
    }
    cells.push({ parts: p.content.content, align: cell.attrs.align });
  }
  return cells;
}

function paintCell(tr, { text, parts, align }) {
  const td = tr.insertCell();
  if (align) td.style.textAlign = align;
  const p = td.appendChild(document.createElement('p'));
  if (!parts) {
    p.textContent = text;
    return;
  }
  for (const part of parts) {
    if (part.type.name === 'hardBreak') {
      p.appendChild(document.createElement('br'));
      continue;
    }
    let parent = p;
    for (const mark of part.marks) parent = parent.appendChild(document.createElement(tags.get(mark.type.name)));
    parent.appendChild(document.createTextNode(part.text));
  }
  if (!parts.length || parts.at(-1).type.name === 'hardBreak') {
    p.appendChild(document.createElement('br')).className = 'ProseMirror-trailingBreak';
  }
}

export function tableScroll(editor, pane, sync) {
  const surface = editor.view.dom;
  const painted = new Map();
  let gap, timer, frame;

  function restore(i) {
    const { tr, className, height } = painted.get(i);
    tr.replaceChildren();
    tr.className = className;
    tr.style.height = height;
    painted.delete(i);
  }
  function clear() {
    if (!gap) return;
    clearTimeout(timer);
    for (const i of painted.keys()) restore(i);
    gap = null;
  }
  function settle(event) {
    if (!gap) return;
    const { table, block } = gap;
    const bounds = pane.getBoundingClientRect();
    const hit = event?.target?.closest?.('.scroll-row') ||
      document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)?.closest('.scroll-row');
    const pin = hit && table.contains(hit)
      ? { table, block, index: hit.rowIndex, top: hit.getBoundingClientRect().top } : null;
    clear();
    if (!editor.isDestroyed && surface.isConnected) sync(pin);
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(settle, 125);
  }

  function update(bounds) {
    const { anchor, start, end, node, lines, lineHeight, width, uniform } = gap;
    if (!anchor.isConnected || pane.clientWidth !== gap.paneWidth) return false;
    const top = bounds.top - anchor.getBoundingClientRect().top;
    const distance = (a, b) => rowDistance(lines, a, b, lineHeight);
    if (top > distance(start, end) || top + bounds.height < 0) return false;
    const range = uniform ? visibleRows(start, end, top, bounds.height, lineHeight + rowPadding) : {
      first: Math.max(start, rowAtHeight(lines, start, end, lineHeight, top) - 5),
      last: Math.min(end, rowAtHeight(lines, start, end, lineHeight, top + bounds.height) + 6),
    };
    if (!range) return false;
    const { first, last } = range;
    const next = new Map();
    if (first === gap.first && last === gap.last) {
      schedule();
      return true;
    }
    if (first > start) next.set(start, distance(start, first));
    if (last < end) next.set(end - 1, distance(last, end));
    for (let i = first; i < last; i++) {
      const cells = painted.get(i)?.cells || plainRow(node.child(i), width) || formattedRow(node.child(i));
      if (!cells) return false;
      next.set(i, cells);
    }
    const rows = anchor.parentElement.children;
    for (const i of painted.keys()) if (!next.has(i)) restore(i);
    for (const [i, value] of next) {
      const spacer = typeof value === 'number';
      let saved = painted.get(i);
      if (saved && Boolean(saved.cells) === spacer) {
        restore(i);
        saved = null;
      }
      if (!saved) {
        const tr = rows[i];
        if (!tr?.classList.contains('folded-row')) return false;
        saved = { tr, className: tr.className, height: tr.style.height };
        painted.set(i, saved);
      }
      const { tr } = saved;
      if (spacer) {
        tr.className = 'folded-row block-gap row-gap';
        tr.style.height = value + 'px';
      } else if (!saved.cells) {
        saved.cells = value;
        tr.className = 'scroll-row';
        tr.style.height = '';
        for (const cell of value) paintCell(tr, cell);
      }
    }
    gap.first = first;
    gap.last = last;
    schedule();
    return true;
  }
  function startAt(anchor, { node, pos, lines }, bounds) {
    const start = Number(anchor.dataset.start), end = Number(anchor.dataset.end);
    const rect = anchor.getBoundingClientRect();
    const table = anchor.closest('table');
    if (end - start < 32 || !table || table.rows.length !== node.childCount) return false;
    const lineHeight = lineHeightForGap(lines, start, end, rect.height);
    const width = (table.clientWidth / node.firstChild.childCount - 22) / parseFloat(getComputedStyle(table).fontSize);
    if (!(lineHeight > 0 && width >= 1)) return false;
    const uniform = lines[end] - lines[start] === end - start;
    gap = { anchor, node, table, block: pos, start, end, lines, lineHeight, uniform, width, paneWidth: pane.clientWidth };
    if (update(bounds)) return true;
    clear();
    return false;
  }
  function beforeTransaction() {
    if (!gap) return;
    // A selection or a metadata change may replace the folded row views.
    // Restore their DOM before the editor reconciles the document.
    clear();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!editor.isDestroyed && surface.isConnected && !gap) sync();
    });
  }
  const events = ['pointerdown', 'keydown', 'beforeinput', 'compositionstart', 'dragstart', 'contextmenu'];
  for (const type of events) surface.addEventListener(type, settle, true);
  editor.on('beforeTransaction', beforeTransaction);
  return {
    startAt, update, clear,
    get active() { return Boolean(gap); },
    destroy() {
      clear();
      cancelAnimationFrame(frame);
      editor.off('beforeTransaction', beforeTransaction);
      for (const type of events) surface.removeEventListener(type, settle, true);
    },
  };
}
