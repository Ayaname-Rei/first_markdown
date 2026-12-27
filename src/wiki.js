// A shared lexer rule keeps navigation and backlink extraction in sync.
export function wikiToken(src) {
  const match = /^\[\[([^\]|#\n]+)(?:\|([^\]\n]+))?\]\]/.exec(src);
  if (match?.[1].trim()) return { type: 'pageLink', raw: match[0],
    page: match[1].trim(), label: (match[2] || match[1]).trim() };
}

export function markdownTarget(from, href) {
  let value;
  try { value = decodeURIComponent(href.split(/[?#]/)[0]); } catch { return null; }
  if (!/\.(md|markdown)$/i.test(value) || /[:\\\0]/.test(value) || value.startsWith('//')) return null;
  const parts = value.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of value.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

const key = (value) => value.normalize('NFC').toLowerCase();
const stem = (value) => key(value).replace(/\.(md|markdown)$/i, '');

// Paths stay fixed for the lifetime of a catalog snapshot. Resolve only
// changed sources, copying affected nodes so old React snapshots stay valid.
export function networkBuilder(paths) {
  let nodes = new Map();
  const byName = new Map();
  const byPath = new Map();
  const exact = new Map();
  const add = (map, id, path) => {
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(path);
  };
  for (const path of paths) {
    nodes.set(path, { path, incoming: [], outgoing: [], unresolved: [] });
    add(byName, stem(path.split('/').pop()), path);
    add(byPath, stem(path), path);
    add(exact, key(path), path);
  }
  let edges = [];
  return function apply(changes) {
    if (!changes.size) return { nodes, edges, byName };
    const next = new Map(nodes);
    const incoming = new Map();
    const additions = [];
    let removals = false;
    function affected(dest) {
      if (!incoming.has(dest)) incoming.set(dest, []);
      return incoming.get(dest);
    }
    for (const [path, links] of changes) {
      const previous = nodes.get(path);
      if (!previous) continue;
      if (previous.outgoing.length) removals = true;
      for (const dest of previous.outgoing) affected(dest);
      const seen = new Set();
      const unresolved = [];
      for (const { wiki, target } of links) {
        const candidates = wiki ? (target.includes('/') ? byPath : byName).get(stem(target).replace(/^\//, '')) : exact.get(key(target));
        if (candidates?.length !== 1) {
          unresolved.push({ target, wiki, ambiguous: Boolean(candidates?.length) });
          continue;
        }
        const dest = candidates[0];
        if (dest === path || seen.has(dest)) continue;
        seen.add(dest);
        affected(dest).push(path);
        additions.push([path, dest]);
      }
      next.set(path, { ...previous, outgoing: [...seen], unresolved });
    }
    for (const [dest, added] of incoming) {
      const node = next.get(dest);
      const keep = removals ? node.incoming.filter(path => !changes.has(path)) : node.incoming;
      next.set(dest, { ...node, incoming: keep.concat(added) });
    }
    edges = (removals ? edges.filter(([from]) => !changes.has(from)) : edges).concat(additions);
    nodes = next;
    return { nodes, edges, byName };
  };
}

export function buildNetwork(paths, records) {
  return networkBuilder(paths)(records);
}
