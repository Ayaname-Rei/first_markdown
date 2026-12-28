import { fileStem } from './ui-utils.js';

export const width = 760;
export const height = 500;
export const maxShown = 72;
export const degree = (node) => node.incoming.length + node.outgoing.length;

// A deterministic small force layout. Only simulate the visible subset, and
// keep positions stable while highlighting nodes or panning.
export function createLayout() {
  // Network snapshots share unchanged nodes. If the same pages (and their
  // edges) are visible, out-of-view indexing cannot affect the simulation.
  let last, center, drawing;
  return (nodes, current) => {
    if (center !== current || last?.length !== nodes.length || nodes.some((node, i) => node !== last[i])) {
      drawing = layout(nodes, current);
      last = nodes;
      center = current;
    }
    return drawing;
  };
}

function layout(nodes, current) {
  const points = nodes.map((node, i) => {
    const angle = i * 2.399963;
    const radius = i === 0 && node.path === current ? 0 : 80 + 110 * Math.sqrt(i / nodes.length);
    return { ...node, x: 380 + Math.cos(angle) * radius * 1.45, y: 250 + Math.sin(angle) * radius,
      r: node.path === current ? 16 : Math.min(14, 6 + Math.sqrt(degree(node)) * 2.5) };
  });
  const byPath = new Map(points.map((p) => [p.path, p]));
  const lines = [];
  for (const source of points) {
    for (const target of source.outgoing) {
      if (byPath.has(target)) lines.push([source, byPath.get(target)]);
    }
  }
  // Closely connected pages collapse into a knot in a spring simulation.
  // Give them predictable positions and avoid iterating every link per step.
  if (lines.length > 3 * points.length) {
    const count = points.length - 1;
    const rings = Math.ceil(Math.sqrt(count / 12));
    const weight = rings * (rings + 1) / 2;
    let i = 1;
    points[0].x = width / 2;
    points[0].y = height / 2;
    for (let ring = 1; ring <= rings; ring++) {
      const end = 1 + Math.round(count * ring * (ring + 1) / (2 * weight));
      const n = end - i;
      for (let j = 0; j < n; j++, i++) {
        const angle = 2 * Math.PI * (j + (ring % 2) / 2) / n;
        points[i].x = width / 2 + Math.cos(angle) * 316 * ring / rings;
        points[i].y = height / 2 + Math.sin(angle) * 195 * ring / rings;
        points[i].r = Math.min(10, points[i].r);
      }
    }
    return { points, lines, dense: true };
  }

  function move(a, b, linked) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
    const force = linked ? (d - (points.length < 18 ? 152 : 98)) * .08 : -60000 / (d * d + 100);
    const delta = force / d;
    a.dx += delta * dx; a.dy += delta * dy;
    b.dx -= delta * dx; b.dy -= delta * dy;
  }
  const steps = points.length > 36 ? 64 : 110;
  for (let t = 0; t < steps; t++) {
    const step = (1 - t / (steps + 5)) * .8;
    for (const p of points) {
      p.dx = (380 - p.x) * .022;
      p.dy = (250 - p.y) * .045;
    }
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) move(points[i], points[j], false);
    }
    for (const [a, b] of lines) move(a, b, true);
    for (const p of points) {
      if (p.path === current) continue;
      p.x = Math.min(692, Math.max(68, p.x + step * Math.max(-14, Math.min(14, p.dx))));
      p.y = Math.min(450, Math.max(42, p.y + step * Math.max(-14, Math.min(14, p.dy))));
    }
  }
  return { points, lines, dense: false };
}

// Reserve space in SVG coordinates, without measuring text in the DOM.
// Selected and adjacent pages get first choice. Zoom reveals more labels.
export function placeLabels(points, selected, zoom) {
  const current = points.find(p => p.path === selected);
  const near = new Set([...(current?.incoming || []), ...(current?.outgoing || [])]);
  const priority = p => p === current ? 2 : Number(near.has(p.path));
  const labels = new Map();
  const boxes = points.map(({ x, y, r }) => ({ x, y, w: r + 4, h: r + 4 }));
  for (const p of [...points].sort((a, b) => priority(b) - priority(a))) {
    const chars = Array.from(fileStem(p.path));
    if (chars.length > 10) chars.splice(9, chars.length, '…');
    const size = (p === current ? 16 : 14) / Math.sqrt(Math.max(1, zoom));
    const w = 4 + chars.reduce((sum, c) => sum + (/[a-z0-9 ]/.test(c) ? .66 : 1), 0) * size / 2;
    const h = size * .65 + 2;
    const x = Math.max(w + 3, Math.min(width - w - 3, p.x));
    const offsets = [p.r + 6 + h, -p.r - 6 - h];
    if (p === current) offsets.push(p.r + 2 * h + 8, -p.r - 2 * h - 8);
    for (const offset of offsets) {
      const y = p.y + offset;
      if (y - h < 0 || y + h > height ||
          boxes.some(b => Math.abs(b.x - x) < b.w + w && Math.abs(b.y - y) < b.h + h)) continue;
      labels.set(p.path, { x: x - p.x, y: offset, size, text: chars.join('') });
      boxes.push({ x, y, w, h });
      break;
    }
  }
  return labels;
}

// Dense overviews use a single path for background links. Two opposite
// arrows share a visible stroke when both pages link to one another.
export function edgeLayers(lines, selected, dense, focused) {
  const arrows = [];
  const context = [];
  const reciprocal = new Map();
  const drawn = new Map();
  for (const pair of lines) {
    const [a, b] = pair;
    if (a.path === selected || b.path === selected) {
      if (!dense) arrows.push(pair);
      else {
        const other = a.path === selected ? b : a;
        if (reciprocal.has(other)) reciprocal.get(other).push(true);
        else reciprocal.set(other, [a, b]);
      }
    } else if (!focused) {
      if (!dense) arrows.push(pair);
      else {
        // Background segments have no arrowhead. Paint reciprocal pairs
        // once but keep all directed edges for selection and navigation.
        if (drawn.get(b)?.has(a)) continue;
        if (!drawn.has(a)) drawn.set(a, new Set());
        drawn.get(a).add(b);
        context.push('M' + Math.round(a.x) + ',' + Math.round(a.y) + 'L' + Math.round(b.x) + ',' + Math.round(b.y));
      }
    }
  }
  return { arrows: arrows.concat([...reciprocal.values()]), background: context.join('') };
}
