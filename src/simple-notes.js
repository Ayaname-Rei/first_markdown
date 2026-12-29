// A restricted grammar for long, blank-line-separated notes. Only accept
// complete documents. A single ambiguous block hands the *whole* source to
// MarkdownManager, so references, list continuations and escapes stay intact.
const literal = /^[\p{L}\p{M}\p{N} ，。！？、；：“”‘’（）《》·,!?;]+$/u;
const strong = /^[\p{L}\p{N}](?:[\p{L}\p{N} ]*[\p{L}\p{N}])?$/u;

function inline(label) {
  if (!label || label.startsWith(' ') || label.endsWith(' ')) return;
  if (literal.test(label)) return [{ type: 'text', text: label }];
  // Accept paired **word** spans with unambiguous delimiter runs only.
  const parts = label.split('**');
  if (parts.length === 1 || parts.length % 2 === 0) return;
  const content = [];
  for (let i = 0; i < parts.length; i++) {
    const text = parts[i];
    if (i % 2) {
      if (!strong.test(text)) return;
      content.push({ type: 'text', text, marks: [{ type: 'bold' }] });
    } else if (text) {
      if (!literal.test(text)) return;
      content.push({ type: 'text', text });
    } else if (i && i < parts.length - 1) return;
  }
  return content;
}

export function simpleNote(source) {
  if (source.length < 4096 || source.length > 200000) return;
  source = source.replace(/\r\n?/g, '\n');
  const content = [], slices = [];
  let offset = 0;
  const trailing = source.endsWith('\n\n');
  const body = trailing ? source.slice(0, -2) : source.endsWith('\n') ? source.slice(0, -1) : source;
  for (const block of body.split('\n\n')) {
    slices.push({ from: offset, to: offset + block.length });
    offset += block.length + 2;
    if (block.startsWith('- [')) {
      const items = [];
      for (const line of block.split('\n')) {
        const match = /^- \[([ xX])\] (.+)$/.exec(line);
        if (!match) return;
        const parts = inline(match[2]);
        if (!parts) return;
        items.push({ type: 'taskItem', attrs: { checked: match[1] !== ' ' },
          content: [{ type: 'paragraph', content: parts }] });
      }
      content.push({ type: 'taskList', content: items });
    } else {
      const heading = /^(#{1,6}) /.exec(block);
      const parts = inline(heading ? block.slice(heading[0].length) : block);
      if (!parts) return;
      content.push(heading ? { type: 'heading', attrs: { level: heading[1].length }, content: parts }
        : { type: 'paragraph', content: parts });
    }
  }
  if (trailing) {
    slices.push({ from: offset, to: offset });
    content.push({ type: 'paragraph', content: [] });
  }
  return { doc: { type: 'doc', content }, mapping: { normalized: source, slices } };
}
