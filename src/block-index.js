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
    node.forEach((_, offset, i) => { if (i) starts.push(offset); });
    return { type, starts, count: starts.length, step: stride };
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
  windows.sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let from = 0;
  for (const [a, b] of windows) {
    if (a > from) gaps.push([from, a]);
    from = Math.max(from, b);
  }
  return gaps;
}

export function positionFor(block, number, column = 0) {
  const { node, pos, info } = block;
  const index = Math.max(0, Math.min(info.count - 1, number - 1));
  if (info.heights) return pos + info.starts[index] + (info.type === 'blockquote' ? 2 : 3);
  if (info.type === 'table') {
    const row = node.child(index);
    let start = pos + 1 + info.starts[index] + 3;
    for (let i = 0; i < Math.min(column, row.childCount - 1); i++) start += row.child(i).nodeSize;
    return start;
  }
  if (info.lines) return pos + 1 + info.lines[index];
  return pos + 1 + safeBoundary(node.textBetween(0, node.content.size, '', '\uFFFC'), index);
}
