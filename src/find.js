// Return UTF-16 offsets, the unit used by ProseMirror, CodeMirror and DOM ranges.
export function findInText(text, query, sensitive = false, start = 0) {
  if (!query || !text) return [];
  const pattern = new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), sensitive ? 'gu' : 'giu');
  return Array.from(text.matchAll(pattern), ({ index, 0: word }) => ({
    from: start + index, to: start + index + word.length,
  }));
}

// Text separated by a mark (bold, link, etc.) is still contiguous. A paragraph
// boundary, hard break or math atom must never be swallowed by a replacement.
export function findInDocument(doc, query, sensitive) {
  if (!query) return [];
  const matches = [];
  let start = 0;
  let run = '';
  function flush() {
    for (const match of findInText(run, query, sensitive, start)) matches.push(match);
    run = '';
  }
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    if (pos !== start + run.length) flush();
    if (!run) start = pos;
    run += node.text;
  });
  flush();
  return matches;
}

export function replaceInDocument(transaction, matches, text) {
  // Apply from right to left so all positions refer to the original document.
  for (let i = matches.length - 1; i >= 0; i--) {
    const { from, to } = matches[i];
    transaction.insertText(text, from, to);
  }
  return transaction;
}

export function findInPreview(root, query, sensitive) {
  if (!root || !query) return [];
  const results = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let group;
  let text = '';
  let nodes = [];
  function flush() {
    let i = 0;
    for (const { from, to } of findInText(text, query, sensitive)) {
      while (nodes[i].end <= from) i++;
      const first = nodes[i];
      while (nodes[i].end < to) i++;
      const last = nodes[i];
      results.push({
        get range() {
          const range = new Range();
          range.setStart(first.node, from - first.start);
          range.setEnd(last.node, to - last.start);
          return range;
        },
      });
    }
    nodes = [];
    text = '';
  }
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent.closest('math, .katex, [aria-hidden="true"]')) {
      flush();
      continue;
    }
    const block = parent.closest('p,li,pre,td,th,h1,h2,h3,h4,h5,h6,div,aside,section');
    if (block !== group || node.previousSibling?.nodeName === 'BR') flush();
    group = block;
    nodes.push({ node, start: text.length, end: text.length + node.length });
    text += node.data;
  }
  flush();
  return results;
}
