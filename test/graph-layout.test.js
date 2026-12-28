import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLayout, edgeLayers, height, maxShown, placeLabels, width } from '../src/graph-layout.js';

function complete(count) {
  const paths = Array.from({ length: count }, (_, i) => '日志 ' + i + '.md');
  return paths.map(path => {
    const adjacent = paths.filter(other => other !== path);
    return { path, incoming: adjacent, outgoing: adjacent };
  });
}

test('dense layout keeps all directed edges and focus retains both directions without changing the graph', () => {
  const nodes = complete(maxShown);
  const draw = createLayout();
  const view = draw(nodes, nodes[0].path);
  assert.equal(view.dense, true);
  assert.equal(view.lines.length, 72 * 71);
  assert.equal(draw(nodes.slice(), nodes[0].path), view);
  const selected = nodes[9].path;
  const focused = edgeLayers(view.lines, selected, true, true);
  assert.equal(focused.background, '');
  assert.equal(focused.arrows.length, 71);
  assert.ok(focused.arrows.every(pair => pair[2] === true));
  assert.ok(focused.arrows.every(([a,b]) => a.path === selected || b.path === selected));
  const all = edgeLayers(view.lines, selected, true, false);
  assert.equal(all.arrows.length, 71);
  assert.equal((all.background.match(/M/g) || []).length, (5112 - 142) / 2);
  assert.equal(view.lines.length, 5112);
  assert.equal(view.points[0].x, width / 2);
  assert.equal(view.points[0].y, height / 2);
  assert.ok(placeLabels(view.points, selected, 1).has(selected));
  for (const node of view.points) {
    assert.ok(node.x > node.r && node.x < width - node.r && node.y > node.r && node.y < height - node.r);
    for (const other of view.points) {
      if (other !== node) assert.ok(Math.hypot(node.x - other.x, node.y - other.y) > node.r + other.r);
    }
  }
});

test('sparse view preserves arrows, skips invisible neighbors and invalidates cached geometry only when needed', () => {
  const nodes = complete(4);
  nodes[0].outgoing.push('external.md');
  const draw = createLayout();
  const first = draw(nodes, nodes[0].path);
  assert.equal(first.dense, false);
  assert.equal(first.lines.length, 12);
  const all = edgeLayers(first.lines, nodes[0].path, false, false);
  assert.equal(all.arrows.length, 12);
  assert.equal(all.background, '');
  assert.equal(edgeLayers(first.lines, nodes[0].path, false, true).arrows.length, 6);
  assert.notEqual(draw(nodes, nodes[1].path), first);
  const next = [{ ...nodes[0], outgoing: [] }, ...nodes.slice(1)];
  assert.equal(draw(next, nodes[1].path).lines.length, 9);
  assert.equal(draw([], undefined).points.length, 0);
});
