// CodeMirror and the rendered document have different line heights. Measure
// only the neighbouring headings, never force layout of all off-screen blocks.
function headingAt(viewport, headings, source) {
  if (viewport.matches('.cm-scroller')) {
    return (i) => headings[i] && source?.blockTop(headings[i].offset);
  }
  const surface = viewport.querySelector('.markdown-preview') || viewport;
  const elements = surface.querySelectorAll('h1,h2,h3,h4,h5,h6');
  if (elements.length !== headings.length) return () => undefined;
  const top = viewport.getBoundingClientRect().top;
  return (i) => elements[i] && elements[i].getBoundingClientRect().top - top + viewport.scrollTop;
}

export function readPosition(root, headings, source) {
  const viewport = root.querySelector('.cm-scroller') || root;
  const y = viewport.scrollTop;
  const max = viewport.scrollHeight - viewport.clientHeight;
  if (max <= 0 || y <= 1) return { ratio: 0, index: 0 };
  if (max - y <= 2) return { ratio: 1, index: Math.max(0, headings.length - 1) };
  const at = headingAt(viewport, headings, source);
  let index = -1;
  let end = headings.length;
  while (index + 1 < end) {
    const mid = (index + end) >> 1;
    if (at(mid) <= y + 36) index = mid;
    else end = mid;
  }
  const start = at(index);
  if (start == null) return { ratio: y / max, index: 0 };
  const span = (at(index + 1) ?? max) - start;
  return { ratio: y / max, index, fraction: span > 0 ? (y + 36 - start) / span : 0 };
}

export function restorePosition(root, anchor, headings, source) {
  const panes = root.querySelectorAll('.cm-scroller,.mode-split .markdown-preview');
  for (const viewport of panes.length ? panes : [root]) {
    const { index, fraction, ratio } = anchor;
    if (ratio === 0) { viewport.scrollTop = 0; continue; }
    const max = viewport.scrollHeight - viewport.clientHeight;
    if (fraction == null) { viewport.scrollTop = max * ratio; continue; }
    const at = headingAt(viewport, headings, source);
    const start = at(index);
    const end = at(index + 1) ?? max;
    viewport.scrollTop = start != null && end > start ? start + (end - start) * fraction - 36 : max * ratio;
  }
}
