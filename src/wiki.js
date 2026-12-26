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

export function buildNetwork(paths, records) {
  const nodes = new Map();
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
  const edges = [];
  for (const node of nodes.values()) {
    const seen = new Set();
    for (const { wiki, target } of records.get(node.path) || []) {
      const candidates = wiki ? (target.includes('/') ? byPath : byName).get(stem(target).replace(/^\//, '')) : exact.get(key(target));
      if (candidates?.length !== 1) {
        node.unresolved.push({ target, wiki, ambiguous: Boolean(candidates?.length) });
        continue;
      }
      const dest = candidates[0];
      if (dest === node.path || seen.has(dest)) continue;
      seen.add(dest);
      node.outgoing.push(dest);
      nodes.get(dest).incoming.push(node.path);
      edges.push([node.path, dest]);
    }
  }
  return { nodes, edges, byName };
}
