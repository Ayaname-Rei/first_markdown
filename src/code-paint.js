import { languageName } from './highlight.js';
import { syntaxNames, visitTokens } from './syntax-tokens.js';
import { syntaxService, maxSyntaxSize } from './syntax-service.js';

const clients = new WeakMap();

export function syntaxStatus(view, node) {
  return clients.get(view)?.status(node) ?? 'plain';
}

export function toggleSyntax(view, node) { clients.get(view)?.toggle(node); }
export function scrollSyntax(view) { clients.get(view)?.scroll(); }

function draw(view, blocks, cache) {
  const groups = syntaxNames.map(() => new Highlight());
  for (const { node, pos, gaps, info } of blocks) {
    const tokens = cache.get(node)?.tokens;
    if (!tokens) continue;
    let start = 0;
    // Each gap separates two text nodes. Only visit intersecting tokens.
    for (let i = 0; i <= gaps.length; i++) {
      const gap = gaps[i];
      const end = gap ? info.starts[gap[0]] : node.content.size;
      const point = view.domAtPos(pos + 1 + start, 1);
      if (point.node.nodeType === Node.TEXT_NODE) {
        const offset = point.offset - start;
        visitTokens(tokens, start, end, (from, to, group) => {
          if (offset + to > point.node.length) return;
          groups[group].add(new StaticRange({
            startContainer: point.node, startOffset: offset + from,
            endContainer: point.node, endOffset: offset + to,
          }));
        });
      }
      if (gap) start = info.starts[gap[1]];
    }
  }
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    group.priority = -1;
    if (group.size) CSS.highlights.set('code-' + syntaxNames[i], group);
  }
  return groups;
}

// One serial queue per editor. Discard obsolete replies and never attach a
// range to the replacement text of a different immutable document node.
export function codePainter(view, layout) {
  let timer;
  let paused = false;
  let active = [];
  let painted = [];
  const cache = syntaxService(() => { changed(); schedule(0); });
  const changed = () => view.dom.dispatchEvent(new Event('syntax-state'));
  const code = () => layout(view.state).blocks.filter(b => b.info.type === 'codeBlock');
  function status(node) {
    const lang = languageName(node.attrs.language);
    if (!lang || lang === 'mermaid') return 'plain';
    if (node.content.size > maxSyntaxSize) return 'limit';
    if (paused) return 'paused';
    return cache.get(node)?.state ?? 'loading';
  }
  function clear() {
    active.forEach((group, i) => {
      const name = 'code-' + syntaxNames[i];
      if (CSS.highlights.get(name) === group) CSS.highlights.delete(name);
    });
    active = [];
    painted = [];
  }
  function process() {
    timer = null;
    if (view.isDestroyed || paused || !view.dom.isConnected) return;
    const visible = code().filter(({ pos }) => {
      const el = view.nodeDOM(pos);
      if (!el?.matches?.('pre.window-text')) return false;
      const rect = el.getBoundingClientRect();
      return rect.height && rect.bottom > -480 && rect.top < innerHeight + 480;
    });
    const next = visible.find(({ node }) => status(node) === 'loading');
    if (next) cache.request(next.node, next.node.attrs.language, () => next.node.textContent);
    const ready = visible.filter(b => cache.get(b.node)?.tokens);
    if (painted.length !== ready.length || ready.some((b,i) => b !== painted[i])) {
      clear();
      active = draw(view, ready, cache);
      painted = ready;
    }
    cache.trim(new Set(visible.map(b => b.node)));
  }
  function schedule(delay) {
    clearTimeout(timer);
    if (!paused) timer = setTimeout(process, delay);
  }
  function update(view, previous) {
    if (previous && view.state.doc === previous.doc && layout(view.state) === layout(previous)
      && view.state.doc.firstChild?.type.name !== 'layoutPage') return;
    const blocks = code();
    if (!blocks.length && !previous?.doc) return;
    if (!blocks.length && !layout(previous).blocks.some(b => b.info.type === 'codeBlock')) return;
    clear();
    if (previous?.doc !== view.state.doc) {
      cache.retain(new Set(blocks.map(b => b.node)));
    }
    if (!blocks.length) { clearTimeout(timer); cache.reset(); return; }
    // Mounting a different code window needs no parsing. Paint from cache
    // at the next opportunity even if scroll events are still arriving.
    schedule(previous && previous.doc !== view.state.doc ? 150 : 0);
  }
  clients.set(view, {
    status,
    scroll() { if (!timer && code().length) schedule(85); },
    toggle(node) {
      if (status(node) === 'error') {
        cache.retry(node);
        changed();
        schedule(0);
        return;
      }
      paused = !paused;
      clear();
      cache.reset();
      changed();
      schedule(0);
    },
  });
  update(view);
  return { update, destroy() {
    clients.delete(view);
    clearTimeout(timer);
    clear();
    cache.reset();
  } };
}
