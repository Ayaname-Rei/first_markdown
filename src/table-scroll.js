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
  function settle() {
    if (!gap) return;
    clear();
    if (!editor.isDestroyed && surface.isConnected) sync();
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(settle, 125);
  }

  function update(bounds) {
    const { anchor, start, end, node, pitch, width } = gap;
    if (!anchor.isConnected || pane.clientWidth !== gap.paneWidth) return false;
    const top = bounds.top - anchor.getBoundingClientRect().top;
    const range = visibleRows(start, end, top, bounds.height, pitch);
    if (!range) return false;
    const { first, last } = range;
    const next = new Map();
    if (first > start) next.set(start, first - start);
    if (last < end) next.set(end - 1, end - last);
    for (let i = first; i < last; i++) {
      const cells = painted.get(i)?.cells || plainRow(node.child(i), width);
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
        tr.style.height = value * pitch + 'px';
      } else if (!saved.cells) {
        saved.cells = value;
        tr.className = 'scroll-row';
        tr.style.height = '';
        for (const { text, align } of value) {
          const td = tr.insertCell();
          if (align) td.style.textAlign = align;
          td.appendChild(document.createElement('p')).textContent = text;
        }
      }
    }
    schedule();
    return true;
  }
  function startAt(anchor, node, bounds) {
    const start = Number(anchor.dataset.start), end = Number(anchor.dataset.end);
    const rect = anchor.getBoundingClientRect();
    const table = anchor.closest('table');
    if (end - start < 32 || !table || table.rows.length !== node.childCount) return false;
    const pitch = rect.height / (end - start);
    const width = (table.clientWidth / node.firstChild.childCount - 22) / parseFloat(getComputedStyle(table).fontSize);
    if (pitch < 1 || width < 1) return false;
    gap = { anchor, node, start, end, pitch, width, paneWidth: pane.clientWidth };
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
