// Offsets are relative to the block's content, in ProseMirror units.
const indexes = new WeakMap();
const nestedBlocks = new WeakMap();
const itemMetrics = new WeakMap();
const stride = 22;
const chunk = 1536;
const linesPerChunk = 48;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function safeBoundary(text, offset, segments) {
  if (!offset || offset >= text.length) return Math.min(offset, text.length);
  // Common BMP text, excluding combining marks and emoji sequences.
  const pair = text.slice(offset - 1, offset + 1);
  if (/^[\x20-\x7e\u4e00-\u9fff\u3000-\u3002\uff01-\uff60]{2}$/.test(pair)) return offset;
  return (segments || segmenter.segment(text)).containing(offset).index;
}

function textParts(text, from, to, starts) {
  const segments = segmenter.segment(text);
  while (from + chunk < to) {
    const target = from + chunk;
    const tail = text.slice(target - 96, target);
    const match = /[\s。！？；，,.;!?][^\s。！？；，,.;!?]*$/u.exec(tail);
    const end = safeBoundary(text, match ? target - tail.length + match.index + 1 : target, segments);
    if (end <= from) break;
    starts.push(end);
    from = end;
  }
}

// Reuse the size estimate for unchanged list items, including their
// descendants. Keep lists containing headings intact for outline navigation.
function itemMetric(node) {
  if (itemMetrics.has(node)) return itemMetrics.get(node);
  let height = 0;
  let heading = false;
  node.descendants(child => {
    if (child.type.name === 'heading') heading = true;
    if (child.isTextblock) {
      height += 1.04 + Math.max(1, Math.ceil(child.content.size / 38)) * 1.85;
      return false;
    }
    if (child.type.name.endsWith('List')) height += .72;
  });
  const value = { height: Math.max(2.2, height), heading };
  itemMetrics.set(node, value);
  return value;
}

function build(node) {
  const type = node.type.name;
  const starts = [0];
  const lengths = [];
  if (type === 'blockquote' || ['orderedList', 'bulletList', 'taskList'].includes(type)) {
    if (node.childCount < 128) return;
    const heights = [0];
    let supported = true;
    node.forEach((item, offset, i) => {
      if (i) starts.push(offset);
      if (type === 'blockquote') {
        if (item.type.name !== 'paragraph') supported = false;
        heights.push(heights[i] + Math.max(1, Math.ceil(item.content.size / 38)) * 1.85 + 1.04);
      } else {
        const metric = itemMetric(item);
        if (metric.heading) supported = false;
        heights.push(heights[i] + metric.height);
      }
    });
    if (supported) return { type, starts, heights, count: node.childCount, step: 20 };
    return;
  }
  if (type === 'table') {
    if (node.childCount < 160 && node.childCount * node.firstChild.childCount < 1800) return;
    // Only index boundaries with incoming spans. In particular, do not
    // materialize a rows × columns grid for large pipe tables.
    const columns = node.firstChild.content.content.reduce((n, cell) => n + cell.attrs.colspan, 0);
    let merged = false, boundaries, carry, until = 0, first = 0;
    let open;
    node.forEach((row, offset, i) => {
      if (i) starts.push(offset);
      if (i >= until) first = i;
      if (open?.length) {
        carry ??= new Map();
        carry.set(i, open);
      }
      let column = 0, k = 0, next;
      function advance() {
        while (open && k < open.length && open[k].column <= column) {
          const span = open[k++];
          column += span.colspan;
          if (span.end > i + 1) (next ??= []).push(span);
        }
      }
      let cellIndex = 0;
      for (const cell of row.content.content) {
        const { colspan, rowspan } = cell.attrs;
        if (colspan > 1 || rowspan > 1) merged = true;
        if (open) advance();
        if (rowspan > 1) {
          const end = Math.min(node.childCount, i + rowspan);
          until = Math.max(until, end);
          (next ??= []).push({ column, colspan, cellIndex, origin: i, end });
        }
        column += colspan;
        cellIndex++;
      }
      if (open) advance();
      open = next;
      // Small groups stay intact. A chain of staggered two-row merges
      // may span the entire file. Split those groups at the viewport.
      if (i + 1 === until && until - first <= 24) {
        boundaries ??= new Map();
        const group = [first, until];
        for (let j = first + 1; j < until; j++) boundaries.set(j, group);
      }
    });
    return { type, starts, count: starts.length, columns, merged, boundaries, carry, step: stride };
  }
  if (type !== 'paragraph' && type !== 'codeBlock') return;
  const size = node.content.size;
  if (size < (type === 'paragraph' ? 16384 : 512)) return;
  const text = node.textBetween(0, size, '', '\uFFFC');
  if (text.length !== size) return;
  const lines = [0];
  if (type === 'codeBlock') {
    let start = 0;
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
      lines.push(i + 1);
      if (i + 1 - start >= 8192 || lines.length % linesPerChunk === 1) {
        start = i + 1;
        if (start < size) starts.push(start);
      }
    }
    if (size < 16384 && lines.length < 300) return;
    // A minified file may be just one very long line.
    if (lines.some((offset, i) => (lines[i + 1] ?? size) - offset > 8192)) {
      starts.length = 1;
      textParts(text, 0, size, starts);
    } else {
      return { type, starts, lines, count: lines.length, step: 1 };
    }
  } else textParts(text, 0, size, starts);
  // Width estimates in em, used only for unmounted text.
  for (let i = 0; i < starts.length; i++) {
    const piece = text.slice(starts[i], starts[i + 1]);
    const narrow = piece.length - piece.replace(/[\x20-\x7e]/g, '').length;
    lengths.push(piece.length - narrow * .45);
  }
  return { type, starts, lengths, lines: type === 'codeBlock' ? lines : null,
    count: type === 'codeBlock' ? lines.length : size, step: 2 };
}

// Spans store coordinates only. A text edit can change the owning cell,
// its offset and every later offset without changing the merge topology.
export function resolveSpan({ node, info }, span) {
  const row = node.child(span.origin);
  let offset = info.starts[span.origin] + 1;
  for (let i = 0; i < span.cellIndex; i++) offset += row.child(i).nodeSize;
  return { ...span, offset, cell: row.child(span.cellIndex) };
}

// Prime the normal weak index cache for a content-only transaction. Never
// mutate a previous layout, since it can be restored verbatim by undo.
export function reuseTableIndex(node, previous) {
  const { node: old, info } = previous;
  if (!node || node.type !== old.type || node.childCount !== old.childCount || indexes.has(node)) return;
  const rows = node.content.content, before = old.content.content;
  let delta = 0, starts = info.starts;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], original = before[i];
    if (delta) {
      if (starts === info.starts) starts = starts.slice();
      starts[i] += delta;
    }
    if (row === original) continue;
    if (row.childCount !== original.childCount) return;
    for (let j = 0; j < row.childCount; j++) {
      const a = row.child(j).attrs, b = original.child(j).attrs;
      if (a.rowspan !== b.rowspan || a.colspan !== b.colspan) return;
    }
    delta += row.nodeSize - original.nodeSize;
  }
  indexes.set(node, starts === info.starts ? info : { ...info, starts });
}

export function blockIndex(node) {
  if (!indexes.has(node)) indexes.set(node, build(node));
  return indexes.get(node);
}

export function partAt(starts, offset) {
  let low = 0;
  let high = starts.length;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid;
  }
  return low;
}

// Relative positions allow a cached subtree to move without rebuilding
// its index. Small cells and short items cannot contain a windowed block.
export function findBlocks(doc) {
  if (nestedBlocks.has(doc)) return nestedBlocks.get(doc);
  const blocks = [];
  doc.forEach((node, pos) => {
    if (node.nodeSize < 128) return;
    const info = blockIndex(node);
    if (info) blocks.push({ node, pos, info });
    if (node.isTextblock || node.isLeaf) return;
    for (const child of findBlocks(node)) blocks.push({ ...child, pos: pos + 1 + child.pos });
  });
  if (doc.type.name !== 'doc') nestedBlocks.set(doc, blocks);
  return blocks;
}

// Keep both selection endpoints editable even if the user scrolls away.
export function hiddenParts(block, selection, center) {
  const { starts, step, type } = block.info;
  const size = starts.length;
  const edge = type === 'table' || block.info.heights ? 3 : 1;
  const windows = [[0, edge], [size - edge, size], [center - step * 2, center + step * 2 + 1]];
  for (const pos of [selection.anchor, selection.head]) {
    const offset = pos - block.pos - 1;
    if (offset < 0 || offset > block.node.content.size) continue;
    const i = partAt(starts, offset);
    windows.push([i - step, i + step + 1]);
  }
  if (block.info.boundaries) {
    for (const window of windows) {
      const left = block.info.boundaries.get(window[0]);
      const right = block.info.boundaries.get(window[1]);
      if (left) window[0] = left[0];
      if (right) window[1] = right[1];
    }
  }
  windows.sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let from = 0;
  for (const [a, b] of windows) {
    if (a > from) gaps.push([from, a]);
    from = Math.max(from, b);
  }
  return gaps;
}

// Combine the cells starting on this row with cells inherited from
// earlier rows. A continuation occupies columns but no document bytes.
export function rowSlots({ node, info }, index) {
  const row = node.child(index);
  const spans = info.carry?.get(index);
  const slots = [];
  let column = 0, k = 0, offset = info.starts[index] + 1;
  for (let i = 0; i <= row.childCount; i++) {
    while (spans && k < spans.length && spans[k].column <= column) {
      const span = spans[k++];
      slots.push({ ...resolveSpan({ node, info }, span), insert: offset });
      column += span.colspan;
    }
    if (i === row.childCount) break;
    const cell = row.child(i);
    slots.push({ cell, column, offset, origin: index, index: i });
    offset += cell.nodeSize;
    column += cell.attrs.colspan;
  }
  return slots;
}

export function tableCellAt(block, index, column) {
  const { node, info } = block;
  if (info.merged) {
    const slots = rowSlots(block, index);
    const slot = slots.find(s => column < s.column + s.cell.attrs.colspan) ?? slots.at(-1);
    if (slot) return slot;
  }
  const row = node.child(index);
  const target = Math.min(column, row.childCount - 1);
  let offset = info.starts[index] + 1;
  for (let i = 0; i < target; i++) offset += row.child(i).nodeSize;
  return { offset, cell: row.maybeChild(target), index: target };
}

export function tableColumn(block, index, cellIndex) {
  if (!block.info.merged) return cellIndex;
  return rowSlots(block, index).find(slot => slot.index === cellIndex)?.column ?? 0;
}

export function positionFor(block, number, column = 0) {
  const { node, pos, info } = block;
  const index = Math.max(0, Math.min(info.count - 1, number - 1));
  if (info.heights) return pos + info.starts[index] + (info.type === 'blockquote' ? 2 : 3);
  if (info.type === 'table') {
    return pos + 3 + tableCellAt(block, index, column).offset;
  }
  if (info.lines) return pos + 1 + info.lines[index];
  return pos + 1 + safeBoundary(node.textBetween(0, node.content.size, '', '\uFFFC'), index);
}
