// Represent a viewport by its progress between two headings. The article and
// CodeMirror have different heights even for identical Markdown.
function metrics(viewport, headings, source) {
  const height = viewport.scrollHeight;
  const max = height - viewport.clientHeight;
  const top = viewport.getBoundingClientRect().top;
  if (headings.length > 400) return { max, offsets: [] };
  const offsets = viewport.matches('.cm-scroller')
    ? headings.map(({ offset }) => source?.blockTop(offset) ?? 0)
    : Array.from(viewport.querySelectorAll('h1,h2,h3,h4,h5,h6'),
        (el) => el.getBoundingClientRect().top - top + viewport.scrollTop);
  return { max, offsets };
}

export function readPosition(root, headings, source) {
  const viewport = root.querySelector('.cm-scroller') || root;
  const { offsets, max } = metrics(viewport, headings, source);
  const y = viewport.scrollTop;
  if (max <= 0 || y <= 1) return { ratio: 0, index: 0 };
  if (max - y <= 2) return { ratio: 1, index: Math.max(0, headings.length - 1) };
  const index = offsets.findLastIndex((offset) => offset <= y + 36);
  const start = offsets[index] ?? 0;
  const span = (offsets[index + 1] ?? max) - start;
  return { ratio: y / max, index, fraction: span > 0 ? (y + 36 - start) / span : 0 };
}

export function restorePosition(root, anchor, headings, source) {
  const panes = root.querySelectorAll('.cm-scroller,.mode-split .markdown-preview');
  for (const viewport of panes.length ? panes : [root]) {
    const { max, offsets } = metrics(viewport, headings, source);
    const { index, fraction, ratio } = anchor;
    const start = offsets[index] ?? 0;
    const end = offsets[index + 1] ?? max;
    viewport.scrollTop = fraction != null && offsets.length === headings.length && end > start
      ? start + (end - start) * fraction - 36 : max * ratio;
  }
}
