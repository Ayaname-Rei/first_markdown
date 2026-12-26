// Keep the original delimiters, alignment row, whitespace and untouched
// cells. A structural change falls back to the normal table serializer.
function cells(line, width) {
  const result = [];
  let from = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line[i] !== '|') continue;
    if (from || line.slice(from, i).trim()) result.push([from, i]);
    from = i + 1;
  }
  if (line.slice(from).trim()) result.push([from, line.length]);
  return result.length === width ? result : null;
}

export function editTableSource(text, original, table, manager) {
  const width = original.firstChild.childCount;
  if (original.childCount !== table.childCount || table.firstChild.childCount !== width) return;
  const lines = text.split('\n');
  if (lines.length !== table.childCount + 1) return;
  for (let row = 0; row < table.childCount; row++) {
    const before = original.child(row);
    const after = table.child(row);
    if (before.eq(after)) continue;
    if (after.childCount !== width || before.childCount !== width || !before.sameMarkup(after)) return;
    const line = row ? row + 1 : 0;
    const ranges = cells(lines[line], width);
    if (!ranges) return;
    // Delegate escaping, marks, inline math and hard breaks to Tiptap.
    const content = [table.firstChild.toJSON()];
    if (row) content.push(after.toJSON());
    const small = manager.serialize({ type: 'doc', content: [{ type: 'table', content }] }).trim().split('\n');
    const formatted = small[row ? 2 : 0];
    const next = formatted && cells(formatted, width);
    if (!next) return;
    for (let col = width - 1; col >= 0; col--) {
      if (!before.child(col).sameMarkup(after.child(col))) return;
      if (before.child(col).eq(after.child(col))) continue;
      const [start, end] = ranges[col];
      const value = formatted.slice(...next[col]).trim();
      const raw = lines[line].slice(start, end);
      const left = raw.match(/^[ \t]*/)[0];
      const right = raw.trim() ? raw.match(/[ \t]*$/)[0] : '';
      lines[line] = lines[line].slice(0, start) + left + value + right + lines[line].slice(end);
    }
  }
  return lines.join('\n');
}
