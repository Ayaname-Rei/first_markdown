import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyNavigation, remapNavigation, visitDocument } from '../src/document-navigation.js';
import { bindingsFor, defaults, keyCombo, keyIssue } from '../src/shortcut-map.js';

const visit = (...paths) => paths.reduce((state, path) => visitDocument(state, path), emptyNavigation);

test('revisiting a page keeps forward history until a different document opens', () => {
  const end = visit('a', 'b', 'a');
  const back = visitDocument(end, 'b', 'back');
  assert.deepEqual(back, { back: ['a'], current: 'b', forward: ['a'], recent: ['b', 'a'] });
  assert.equal(visitDocument(back, 'b'), back);
  assert.deepEqual(visitDocument(back, 'a', 'forward'), end);
  assert.deepEqual(visitDocument(back, 'c'), { back: ['a', 'b'], current: 'c', forward: [], recent: ['c', 'b', 'a'] });
});

test('renames update both directions and deletion coalesces adjacent visits', () => {
  const state = visitDocument(visit('p/a', 'b', 'p/a', 'p/c'), 'p/a', 'back');
  const moved = remapNavigation(state, path => path.replace(/^p\//, 'q/'));
  assert.deepEqual(moved, { back: ['q/a', 'b'], current: 'q/a', forward: ['q/c'], recent: ['q/a', 'q/c', 'b'] });
  const deleted = remapNavigation(moved, path => path.startsWith('q/') ? null : path);
  assert.deepEqual(deleted, { back: ['b'], current: null, forward: [], recent: ['b'] });
  assert.deepEqual(remapNavigation(moved, path => path === 'b' ? null : path),
    { back: [], current: 'q/a', forward: ['q/c'], recent: ['q/a', 'q/c'] });
});

test('history is bounded and the last closed tab can be reopened without visiting an empty page', () => {
  const state = visit(...Array.from({ length: 200 }, (_, i) => i + '.md'), null);
  assert.equal(state.back.length, 80);
  assert.equal(state.recent.length, 6);
  assert.equal(state.back[0], '120.md');
  const restored = visitDocument(state, '199.md', 'back');
  assert.equal(restored.current, '199.md');
  assert.deepEqual(restored.forward, []);
});

test('navigation defaults support remapping and leave editor arrow bindings alone', () => {
  assert.equal(keyCombo({ key: 'ArrowLeft', altKey: true }), defaults.后退);
  assert.equal(keyCombo({ key: 'ArrowRight', altKey: true }), defaults.前进);
  assert.ok(keyIssue('Ctrl+←', '后退', defaults));
  assert.ok(keyIssue('Alt+→', '后退', defaults));
  assert.equal(bindingsFor({ 后退: 'F9' }).后退, 'F9');
});
