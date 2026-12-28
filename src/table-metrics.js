// Each cell has two 7px paddings plus one collapsed border. Line height
// follows the actual table font and zoom, so keep the two terms separate.
export const rowPadding = 15;

// Estimate wrapping in ems. Use one small prefix array per active table,
// not a second copy of the text. A resize invalidates only the width key.
function estimatedLines(cell, width) {
  let lines = 0;
  for (let i = 0; i < cell.childCount; i++) {
    const block = cell.child(i);
    let units = 0, minimum = 1;
    for (let j = 0; j < block.childCount; j++) {
      const part = block.child(j);
      if (part.type.name === 'hardBreak') {
        lines += Math.max(minimum, Math.ceil(units / width));
        units = 0;
        minimum = 1;
      } else if (part.isText) {
        const text = part.text;
        for (let k = 0; k < text.length; k++) units += text.charCodeAt(k) < 128 ? .55 : 1;
      } else if (part.type.name === 'imageReference') {
        minimum = 3;
        units += Math.min(width, (part.attrs.width || 96) / 14);
      } else if (part.type.name === 'inlineMath') {
        units += Math.min(width, 1 + part.attrs.formula.length * .55);
      } else {
        units += 1;
      }
    }
    lines += Math.max(minimum, Math.ceil(units / width));
  }
  return lines;
}

// New transactions share immutable row nodes. Preserve heights for
// unchanged rows, including a shifted suffix after row insertion/deletion.
// The caller invalidates the previous layout when column widths change.
export function tableLines(table, columns, count = table.firstChild.childCount, previous) {
  const width = Math.max(6.5, columns / .9 / count - 1.35);
  const prefix = new Uint32Array(table.childCount + 1);
  const old = previous?.node.content.content;
  const rows = table.content.content;
  let start = 0, end = rows.length;
  if (old) {
    while (start < end && rows[start] === old[start]) start++;
    while (end > start && rows[end - 1] === old[old.length - rows.length + end - 1]) end--;
    prefix.set(previous.lines.subarray(0, start + 1));
  }
  for (let i = start; i < end; i++) {
    const row = rows[i];
    if (old?.[i] === row) {
      prefix[i + 1] = prefix[i] + previous.lines[i + 1] - previous.lines[i];
      continue;
    }
    let height = 1;
    for (let j = 0; j < row.childCount; j++) {
      const cell = row.child(j);
      const p = cell.firstChild;
      if (cell.childCount === 1 && p.childCount === 1 && p.firstChild.isText && p.content.size <= width) continue;
      height = Math.max(height, Math.ceil(estimatedLines(cell, width * cell.attrs.colspan) / cell.attrs.rowspan));
    }
    prefix[i + 1] = prefix[i] + height;
  }
  if (end < rows.length) {
    const offset = old.length - rows.length;
    const delta = prefix[end] - previous.lines[end + offset];
    if (!delta) prefix.set(previous.lines.subarray(end + offset + 1), end + 1);
    else for (let i = end + 1; i <= rows.length; i++) prefix[i] = previous.lines[i + offset] + delta;
  }
  return prefix;
}

export function rowDistance(lines, start, end, lineHeight) {
  return (end - start) * rowPadding + (lines[end] - lines[start]) * lineHeight;
}

// Map a pixel offset back to a row. Clamp offsets in the overscan region.
export function rowAtHeight(lines, start, end, lineHeight, offset) {
  let low = start, high = end;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (rowDistance(lines, start, mid, lineHeight) <= offset) low = mid;
    else high = mid;
  }
  return low;
}

export function lineHeightForGap(lines, start, end, height) {
  return (height - rowPadding * (end - start)) / (lines[end] - lines[start]);
}
