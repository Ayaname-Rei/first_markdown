import { Fragment, Slice } from '@tiptap/pm/model';

export const pageSize = 32;
export const pageType = 'layoutPage';

export const pageThreshold = 4 * pageSize;

// Reject short inputs before installing pagination. The actual number of
// top-level blocks is checked after parsing (a big table can be one block).
export function mayNeedPages(source) {
  let end = -1;
  for (let i = 1; i < pageThreshold; i++) {
    end = source.indexOf('\n', end + 1);
    if (end < 0) return false;
  }
  return true;
}

// Only group whole top-level blocks. Lists, tables, code and atoms stay intact.
export function packBlocks(content) {
  const pages = [];
  // The opening view includes two leading pages and the final page for
  // keyboard navigation. Keep these small even when the note is very long.
  // Interior pages still amortize scroll updates across full-sized groups.
  // The end is initially only an anchor for Ctrl+End. After a jump the
  // selection and viewport bring the preceding pages into the live set.
  const edge = 6, tail = 2;
  const size = content.length < 2 * pageThreshold ? pageSize / 2 : pageSize;
  for (let i = 0; i < content.length;) {
    const remaining = content.length - i;
    const count = i < 2 * edge ? edge : remaining <= tail ? remaining : Math.min(size, remaining - tail);
    pages.push({ type: pageType, content: content.slice(i, i + count) });
    i += count;
  }
  return pages;
}

export function isPaged(doc) {
  return doc.firstChild?.type.name === pageType;
}

// The extra levels are local to the view. Source mapping, Markdown exports
// and clipboard slices always use the original sequence of blocks.
export function flatBlocks(doc) {
  if (!isPaged(doc)) return doc.content;
  const children = [];
  doc.forEach((page) => page.forEach((block) => children.push(block)));
  return Fragment.fromArray(children);
}

export function unwrapSlice(slice) {
  if (!isPaged(slice.content)) return slice;
  return new Slice(flatBlocks(slice.content), Math.max(0, slice.openStart - 1), Math.max(0, slice.openEnd - 1));
}

const summaries = new WeakMap();

// ProseMirror shares unchanged nodes between transactions. Keep derived
// geometry on those exact nodes, without retaining deleted pages or views.
export function pageSummary(node) {
  if (summaries.has(node)) return summaries.get(node);
  const headings = [];
  let paragraphs = 0;
  const widths = [];
  let fixed = 0;
  node.forEach((block, _, index) => {
    const type = block.type.name;
    if (type === 'paragraph') {
      paragraphs++;
      widths.push(block.textContent.length);
    } else if (type === 'heading') {
      fixed += 4.8;
    } else if (type === 'codeBlock' || type === 'markdownBlock') {
      fixed += Math.min(100, block.textContent.split('\n').length) * 1.6 + 3;
    } else {
      fixed += 3 + Math.max(1, block.childCount) * 2;
    }
    if (type === 'heading') headings.push(index);
    else if (!block.isTextblock) block.descendants((child) => {
      if (child.type.name === 'heading') headings.push(index);
      return !child.isTextblock;
    });
  });
  const summary = { headings, paragraphs, fixed, widths };
  summaries.set(node, summary);
  return summary;
}

export function estimatedHeight(node, columns, line) {
  const { widths, fixed } = pageSummary(node);
  let em = fixed;
  for (const length of widths) em += 1.04 + Math.max(1, Math.ceil(length / columns)) * line;
  return Math.max(1, em);
}

export function pageIndex(doc) {
  const pages = [];
  const headings = [];
  let paragraphCount = 0;
  if (isPaged(doc)) doc.forEach((node, pos, index) => {
    const stats = pageSummary(node);
    pages.push({ node, pos, heading: headings.length, paragraph: paragraphCount });
    stats.headings.forEach((block, local) => headings.push({ index, local, block }));
    paragraphCount += stats.paragraphs;
  });
  return { pages, headings, paragraphCount };
}

// Include both endpoints of a native selection and their neighbours. A huge
// selection is still a single model range, independent of the DOM window.
export function livePages(count, center, selection) {
  const result = new Set();
  function add(index, radius) {
    for (let i = Math.max(0, index - radius); i <= Math.min(count - 1, index + radius); i++) result.add(i);
  }
  // The opening view has no preceding page. Mount the next page and
  // expand the window as soon as the reader approaches it.
  add(center, center === 0 ? 1 : 2);
  add(selection.$anchor.index(0), 1);
  add(selection.$head.index(0), 1);
  add(0, 0);
  add(count - 1, 0);
  return result;
}
