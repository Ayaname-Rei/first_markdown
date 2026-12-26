import { pageController } from './virtual-pages.js';

// CodeMirror and the rendered document have different line heights. Measure
// only the neighbouring headings, never force layout of all off-screen blocks.
function headingAt(viewport, headings, source) {
  if (viewport.matches('.cm-scroller')) {
    return (i) => headings[i] && source?.blockTop(headings[i].offset);
  }
  const surface = viewport.querySelector('.markdown-preview, .editor-pane:not([hidden]) .editor-content') || viewport;
  const flow = pageController(surface);
  if (flow) return (i, reveal) => {
    const heading = flow.heading(i, reveal);
    if (heading) return heading.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
  };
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
  const flow = !viewport.matches('.cm-scroller') && pageController(viewport.querySelector('.editor-pane:not([hidden]) .editor-content'));
  let index = flow ? flow.currentHeading() : -1;
  let end = flow ? index : headings.length;
  while (index + 1 < end) {
    const mid = (index + end) >> 1;
    if (at(mid) <= y + 36) index = mid;
    else end = mid;
  }
  const start = at(index);
  const next = at(index + 1);
  if (start == null || (flow && next == null && index + 1 < headings.length)) {
    return { ratio: y / max, index: Math.max(0, index) };
  }
  const span = (next ?? max) - start;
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
    const start = at(index, true);
    const end = at(index + 1) ?? (index + 1 < headings.length ? undefined : max);
    viewport.scrollTop = start != null && end > start ? start + (end - start) * fraction - 36 : max * ratio;
  }
}
