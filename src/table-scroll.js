import { continuation } from './table-spans.js';
import { rowSlots } from './block-index.js';
import { lineHeightForGap, rowAtHeight, rowDistance, rowPadding } from './table-metrics.js';

// Scroll a small, isolated preview inside the existing gap. Editing always
// uses real ProseMirror cells. Never put document HTML or URLs in the preview.
export function visibleRows(start, end, top, height, pitch) {
  const first = Math.max(start, start + Math.floor(top / pitch) - 5);
  const last = Math.min(end, start + Math.ceil((top + height) / pitch) + 5);
  if (first >= last) return null;
  return { first, last };
}

// Use the estimate only for simple cells that fit one line. Spans, marks,
// embedded nodes, wrapped text and empty paragraphs need the normal layout.
export function plainRow(row, width, cells = []) {
  for (let i = 0; i < row.childCount; i++) {
    const cell = row.child(i);
    const p = cell.firstChild;
    if (cell.type.name !== 'tableCell' || cell.attrs.colspan !== 1 || cell.attrs.rowspan !== 1 ||
        cell.attrs.colwidth || cell.childCount !== 1 || p.type.name !== 'paragraph' || p.childCount !== 1 ||
        !p.firstChild.isText || p.firstChild.marks.length) return;
    const text = p.firstChild.text;
    if (text.length > width * 2 || /[\t\r\n]/.test(text)) return;
    if (text.length > width) {
      const units = text.replace(/[0-9 .,]/g, '').length;
      if (units + (text.length - units) * .6 > width) return;
    }
    const slot = cells[i] ??= {};
    slot.text = text;
    slot.align = cell.attrs.align;
  }
  cells.length = row.childCount;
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
    if (cell.type.name !== 'tableCell' || cell.childCount !== 1 || p.type.name !== 'paragraph' ||
        p.content.size > 4096 || p.childCount > 128) return;
    for (const part of p.content.content) {
      if ((!part.isText && !['hardBreak', 'imageReference', 'inlineMath', 'markdownLiteral'].includes(part.type.name)) || part.marks.some(mark => !tags.has(mark.type.name))) return;
    }
    cells.push({ parts: p.content.content, align: cell.attrs.align, colspan: cell.attrs.colspan, rowspan: cell.attrs.rowspan });
  }
  return cells;
}

function paintCell(tr, { text, parts, align, colspan, rowspan }, td = tr.insertCell()) {
  if (colspan > 1) td.colSpan = colspan;
  if (rowspan > 1) td.rowSpan = rowspan;
  if (align) td.style.textAlign = align;
  if (!parts) {
    td.textContent = text;
    return;
  }
  const p = td.appendChild(document.createElement('p'));
  for (const part of parts) {
    if (part.type.name === 'hardBreak') {
      p.appendChild(document.createElement('br'));
      continue;
    }
    let parent = p;
    for (const mark of part.marks) parent = parent.appendChild(document.createElement(tags.get(mark.type.name)));
    if (part.isText) parent.appendChild(document.createTextNode(part.text));
    else {
      const label = parent.appendChild(document.createElement('span'));
      label.className = part.type.name === 'imageReference' ? 'scroll-atom scroll-image' : 'scroll-atom';
      const { alt, formula, raw } = part.attrs;
      label.textContent = (part.type.name === 'imageReference' ? '图片 · ' + (alt || '未命名') :
        part.type.name === 'inlineMath' ? 'ƒ  ' + formula : raw).slice(0, 96);
    }
  }
  if (!parts.length || parts.at(-1).type.name === 'hardBreak') {
    p.appendChild(document.createElement('br')).className = 'ProseMirror-trailingBreak';
  }
}

function updatePlain(tr, cells) {
  let td = tr.firstChild;
  for (const cell of cells) {
    const text = td.firstChild;
    if (text.data !== cell.text) text.data = cell.text;
    if (td.style.textAlign !== (cell.align || '')) td.style.textAlign = cell.align || '';
    td = td.nextSibling;
  }
}

// Equal-width single-line rows can be laid out in independent groups.
// A scroll typically rotates just one group. The remaining groups keep
// their layout, text nodes and paint positions, even on direction changes.
export function bandSize(height, pitch, columns) {
  // Most of one viewport per band, bounded for very wide or tall windows.
  return Math.max(1, Math.min(Math.max(8, Math.ceil(height / pitch * .8)), Math.floor(56 / columns)));
}

// Recycle a variable-height band one cell at a time. Markdown exports
// often repeat the same status, units or labels across thousands of rows.
// Only keep a formatted subtree when both attributes and content match.
function updateFormatted(gap, tr, row) {
  const cells = formattedRow(row);
  if (cells?.length !== gap.columns) return false;
  const prior = gap.painted.get(tr);
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell.colspan !== 1 || cell.rowspan !== 1 ||
        cell.parts.some(p => !p.isText && p.type.name !== 'hardBreak')) return false;
    const old = prior?.child(i);
    if (old?.eq(row.child(i))) continue;
    const td = tr.cells[i];
    if (td && old && cell.parts.length === 1 && cell.parts[0].isText && !cell.parts[0].marks.length &&
        old.firstChild.childCount === 1 && old.firstChild.firstChild.isText && !old.firstChild.firstChild.marks.length) {
      td.firstChild.firstChild.data = cell.parts[0].text;
      if (cell.align !== old.attrs.align) td.style.textAlign = cell.align || '';
    } else {
      if (td) {
        td.replaceChildren();
        td.style.textAlign = '';
      }
      paintCell(tr, cell, td);
    }
  }
  gap.painted.set(tr, row);
  return true;
}

function paintGroups(gap, range) {
  const { groups, start, end, width, node, columns, lineHeight } = gap;
  const size = gap.bandSize;
  const pitch = lineHeight + rowPadding;
  const first = start + Math.floor((range.first - start) / size) * size;
  const last = Math.min(end, start + Math.ceil((range.last - start) / size) * size);
  // Keep the previous band attached until its slot is actually needed.
  // Detaching on every boundary invalidates the containing table and
  // throws away the compositor layer just before a direction reversal.
  const available = [];
  for (const [index, layer] of groups) {
    if (index < first || index >= last) available.push([index, layer]);
  }
  if (first > gap.first) available.reverse();
  for (let i = first; i < last; i += size) {
    if (groups.has(i)) continue;
    const retired = available.pop();
    if (retired) groups.delete(retired[0]);
    const layer = retired ? retired[1] : gap.layer.cloneNode(true);
    const body = layer.firstChild.tBodies[0];
    const count = Math.min(size, last - i);
    let row = body.firstElementChild;
    for (let j = 0; j < count; j++) {
      if (gap.painted) {
        if (!row) {
          row = body.insertRow();
          row.className = 'scroll-row';
        }
        const index = i + j;
        if (!updateFormatted(gap, row, node.child(index))) return false;
        // Flex distributes rounding error over the band, including at
        // fractional zoom. Row height comes from the same prefix as hit tests.
        const weight = rowDistance(gap.lines, index, index + 1, lineHeight);
        if (row.style.flexGrow !== String(weight)) row.style.flexGrow = weight;
      } else {
        const cells = plainRow(node.child(i + j), width, gap.scratch);
        if (cells?.length !== columns) return false;
        if (row) updatePlain(row, cells);
        else {
          row = body.insertRow();
          row.className = 'scroll-row';
          for (const cell of cells) paintCell(row, cell);
        }
      }
      row.dataset.row = i + j;
      row = row.nextElementSibling;
    }
    while (body.childElementCount > count) body.lastChild.remove();
    const height = gap.painted ? rowDistance(gap.lines, i, i + count, lineHeight) : pitch * count;
    const offset = gap.painted ? rowDistance(gap.lines, start, i, lineHeight) : (i - start) * pitch;
    const cssHeight = Math.ceil(height) + 1 + 'px';
    if (layer.style.height !== cssHeight) layer.style.height = cssHeight;
    layer.style.transform = 'translateY(' + offset + 'px)';
    groups.set(i, layer);
    if (!layer.parentElement) gap.host.appendChild(layer);
  }
  // Retain at most one extra band. Height changes can shrink the viewport.
  for (const [index, layer] of available.slice(1)) {
    groups.delete(index);
    layer.remove();
  }
  gap.first = first;
  gap.last = last;
  return true;
}

export function tableScroll(editor, pane, sync) {
  const surface = editor.view.dom;
  let gap, timer, frame;
  function clear() {
    if (!gap) return;
    clearTimeout(timer);
    cancelAnimationFrame(gap.settleFrame);
    gap.host.remove();
    gap = null;
  }
  function settle(event) {
    if (!gap) return;
    const { table, block } = gap;
    const bounds = pane.getBoundingClientRect();
    let hit = event?.target?.closest?.('.scroll-row') ||
      document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)?.closest('.scroll-row');
    // A tall merged cell belongs to the first row of the span, which
    // can be many screens away. Pin the row under the pointer instead.
    if (hit && gap.info.carry) {
      const y = event?.clientY ?? bounds.top + bounds.height / 2;
      hit = [...gap.body.rows].find(row => {
        const rect = row.getBoundingClientRect();
        return rect.top <= y && rect.bottom > y;
      }) ?? hit;
    }
    const pin = hit && gap.host.contains(hit)
      ? { table, block, index: Number(hit.dataset.row), top: hit.getBoundingClientRect().top } : null;
    clear();
    if (!editor.isDestroyed && surface.isConnected) sync(pin);
  }
  function schedule() {
    clearTimeout(timer);
    cancelAnimationFrame(gap.settleFrame);
    timer = setTimeout(() => {
      if (!gap) return;
      // Give an already queued scroll the next frame to cancel restoration.
      // A quiet window can stop delivering frames, especially on battery.
      // Either callback clears both handles, as does any new scroll/input.
      const current = gap;
      const restore = () => {
        if (gap !== current) return;
        // If a compositor scroll beat its event to this frame, do not rebuild
        // an editable table at the old coordinates in the middle of a burst.
        if (pane.scrollTop !== current.scrollTop) {
          current.scrollTop = pane.scrollTop;
          schedule();
        } else settle();
      };
      gap.settleFrame = requestAnimationFrame(restore);
      timer = setTimeout(restore, 48);
    }, 110);
  }

  function update(bounds) {
    const { anchor, start, end, node, lines, lineHeight, width, uniform } = gap;
    if (!anchor.isConnected || pane.clientWidth !== gap.paneWidth) return false;
    gap.scrollTop = pane.scrollTop;
    const top = bounds.top - anchor.getBoundingClientRect().top;
    const distance = (a, b) => rowDistance(lines, a, b, lineHeight);
    const height = distance(start, end);
    if (top > height || top + bounds.height < 0) return false;
    // A fully visible viewport inside the same folded region cannot cross
    // a heading or a page boundary. Avoid rescanning thousands of siblings.
    const inside = top > 0 && top + bounds.height < height;
    gap.sameSection = inside && gap.inside;
    gap.inside = inside;
    const overscan = gap.painted ? 2 : 5;
    const range = uniform ? visibleRows(start, end, top, bounds.height, lineHeight + rowPadding) : {
      first: Math.max(start, rowAtHeight(lines, start, end, lineHeight, top) - overscan),
      last: Math.min(end, rowAtHeight(lines, start, end, lineHeight, top + bounds.height) + overscan + 1),
    };
    if (!range) return false;
    const { boundaries, body, layer } = gap;
    if (range.first >= gap.first && range.last <= gap.last) {
      schedule();
      return true;
    }

    if (gap.groups) {
      if (paintGroups(gap, range)) {
        schedule();
        return true;
      }
      // A wrapped or formatted row needs the shared table layout again.
      gap.groups = gap.painted = null;
      layer.className = '';
      gap.first = gap.last = undefined;
      gap.host.replaceChildren(layer);
    }
    // A large extra batch lowers the layout count but creates long frames
    // when it runs out. Bound the extra work by both rows and columns.
    const spare = Math.min(6, Math.floor(32 / gap.columns));
    let first = Math.max(start, range.first - spare);
    let last = Math.min(end, range.last + spare);
    first = boundaries?.get(first)?.[0] ?? first;
    last = boundaries?.get(last)?.[1] ?? last;
    if (last - first > 192) return false;

    // Keep overlapping rows attached. Updating the outer table's spacers
    // here would force a layout of every row on every scroll event.
    if (gap.continued && first < gap.first) {
      // While reversing, the real origin may re-enter the window.
      for (const cell of gap.continued) cell.remove();
    }
    const reusable = [];
    function detach(tr) {
      if (!gap.info.merged && tr.classList.contains('scroll-plain')) reusable.push(tr);
      tr.remove();
    }
    while (body.firstChild && +body.firstChild.dataset.row < first) detach(body.firstChild);
    while (body.lastChild && +body.lastChild.dataset.row >= last) detach(body.lastChild);
    const before = body.firstChild;
    const overlap = before ? +before.dataset.row : last;
    const leading = document.createDocumentFragment();
    const trailing = document.createDocumentFragment();
    for (let i = first; i < last; i++) {
      if (i >= overlap && i < gap.last) continue;
      const row = node.child(i);
      const plain = plainRow(row, width);
      const cells = plain || formattedRow(row);
      if (!cells) return false;
      const reuse = plain && reusable.pop();
      const tr = reuse || document.createElement('tr');
      tr.dataset.row = i;
      if (!uniform) tr.style.height = distance(i, i + 1) + 'px';
      if (reuse && tr.childElementCount === cells.length) {
        // Only recycle rows consisting of unmarked, single-line text.
        // Rich cells and merged rows must never inherit stale DOM.
        updatePlain(tr, cells);
      } else {
        if (reuse) tr.replaceChildren();
        tr.className = plain ? 'scroll-row scroll-plain' : 'scroll-row';
        for (const cell of cells) paintCell(tr, cell);
      }
      (i < overlap ? leading : trailing).appendChild(tr);
    }
    if (leading.firstChild) body.insertBefore(leading, before);
    if (trailing.firstChild) body.appendChild(trailing);
    if (first !== gap.first && gap.info.carry) {
      gap.continued = null;
      if (gap.info.carry.has(first)) {
        const tr = body.firstChild;
        const slots = rowSlots(gap, first);
        gap.continued = [];
        slots.forEach((slot, index) => {
          if (slot.origin === first) return;
          const cell = continuation(slot, first, end);
          tr.insertBefore(cell, tr.cells[index] ?? null);
          gap.continued.push(cell);
        });
      }
    }
    layer.style.transform = 'translateY(' + distance(start, first) + 'px)';
    gap.first = first;
    gap.last = last;
    schedule();
    return true;
  }
  function startAt(anchor, { node, pos, lines, info }, bounds) {
    const start = Number(anchor.dataset.start), end = Number(anchor.dataset.end);
    const rect = anchor.getBoundingClientRect();
    const table = anchor.closest('table');
    if (end - start < 32 || !table || table.tBodies[0]?.childElementCount !== node.childCount) return false;
    const lineHeight = lineHeightForGap(lines, start, end, rect.height);
    const width = (table.clientWidth / info.columns - 22) / parseFloat(getComputedStyle(table).fontSize);
    if (!(lineHeight > 0 && width >= 1)) return false;
    const uniform = lines[end] - lines[start] === end - start;
    // Keep the preview outside the editable table. Adding/removing even a
    // single <td> can invalidate the grid of tens of thousands of real rows.
    // The wrapper scrolls with the table, including horizontal scroll.
    const wrapper = table.parentElement;
    if (!wrapper?.matches('.tableWrapper.window-table')) return false;
    const box = wrapper.getBoundingClientRect();
    const host = document.createElement('div');
    host.className = 'scroll-host';
    host.contentEditable = 'false';
    host.style.left = rect.left - box.left + wrapper.scrollLeft + 'px';
    host.style.top = rect.top - box.top + wrapper.scrollTop + 'px';
    host.style.width = rect.width + 'px';
    host.style.height = rect.height + 'px';
    host.style.fontSize = getComputedStyle(table).fontSize;
    const layer = host.appendChild(document.createElement('div'));
    const preview = layer.appendChild(document.createElement('table'));
    const widths = table.querySelector(':scope > colgroup');
    if (widths) preview.appendChild(widths.cloneNode(true));
    const body = preview.createTBody();
    gap = { anchor, node, info, table, block: pos, start, end, lines, lineHeight, uniform, width,
      paneWidth: pane.clientWidth, columns: info.columns, boundaries: info.boundaries, host, layer, body };
    if (!info.merged && info.columns <= 8 && end - start >= 96 &&
        (!widths || ![...widths.children].some(col => col.style.width))) {
      layer.className = 'scroll-group';
      gap.groups = new Map();
      if (uniform) {
        gap.scratch = [];
        gap.bandSize = bandSize(bounds.height, lineHeight + rowPadding, info.columns);
      } else {
        layer.classList.add('scroll-formatted');
        gap.painted = new WeakMap();
        gap.bandSize = Math.min(6, Math.floor(24 / info.columns));
      }
      layer.remove();
    }
    wrapper.appendChild(host);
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
    get sameSection() { return gap?.sameSection; },
    destroy() {
      clear();
      cancelAnimationFrame(frame);
      editor.off('beforeTransaction', beforeTransaction);
      for (const type of events) surface.removeEventListener(type, settle, true);
    },
  };
}
