import { DOMSerializer } from '@tiptap/pm/model';

// Pipe tables cannot express row/column spans. Keep HTML source around
// unchanged cells, and use the schema's escaping rules for edited content.
export function hasSpans(node) {
  return node.type.name === 'table' && node.content.content.some(row =>
    row.content.content.some(cell => cell.attrs.colspan > 1 || cell.attrs.rowspan > 1));
}

export function tableHTML(node) {
  const dom = DOMSerializer.fromSchema(node.type.schema).serializeNode(node);
  const table = dom.matches('table') ? dom : dom.querySelector('table');
  table.querySelector(':scope > colgroup')?.remove();
  return table.outerHTML;
}

export function editHTMLTable(source, before, after) {
  if (before.childCount !== after.childCount || !before.sameMarkup(after) ||
      /<!--|<(?:script|style|table)\b/i.test(source.slice(1))) return;
  // A literal ">" inside a quoted title or data attribute is not the
  // end of the opening tag. Keep the complete attribute list verbatim.
  const tags = source.matchAll(/<(\/?)(td|th)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi);
  let offset = 0, result = '';
  for (let i = 0; i < before.childCount; i++) {
    const a = before.child(i), b = after.child(i);
    if (a.childCount !== b.childCount || !a.sameMarkup(b)) return;
    for (let j = 0; j < a.childCount; j++) {
      const cell = b.child(j);
      const tag = cell.type.name === 'tableHeader' ? 'th' : 'td';
      const start = tags.next().value, end = tags.next().value;
      if (!start || !end || start[1] || !end[1] || start[2].toLowerCase() !== tag ||
          end[2].toLowerCase() !== tag || !a.child(j).sameMarkup(cell)) return;
      if (a.child(j).eq(cell)) continue;
      const from = start.index + start[0].length;
      const inline = cell.childCount === 1 && cell.firstChild.type.name === 'paragraph' &&
        !/<p\b/i.test(source.slice(from, end.index));
      const container = document.createElement('div');
      container.appendChild(DOMSerializer.fromSchema(cell.type.schema)
        .serializeFragment(inline ? cell.firstChild.content : cell.content));
      result += source.slice(offset, from) + container.innerHTML;
      offset = end.index;
    }
  }
  if (!tags.next().done) return;
  return result + source.slice(offset);
}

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
