import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Text } from '@codemirror/state';
import { sourceSnapshot } from '../src/source-text.js';
import { backupStore, retention } from '../electron/backups.cjs';
import { isLargeNote, countWords } from '../src/markdown-meta.js';
import { pageCandidates } from '../src/ui-utils.js';
import { wikiToken, markdownTarget, buildNetwork } from '../src/wiki.js';
import { extractLinks } from '../src/link-reader.js';
import { contrast, paletteStyle, paletteIssue, colorsFor, presets } from '../src/palette.js';

test('large document mode accounts for UTF-8 bytes, long lines and many short paragraphs', () => {
  assert.equal(isLargeNote('a', 512 * 1024), true);
  assert.equal(isLargeNote('墨'.repeat(200000)), true);
  assert.equal(isLargeNote('\n'.repeat(3999)), true);
  assert.equal(isLargeNote('# 标题\n\n短文'), false);
  assert.equal(countWords('稿件Markdown12以及19行字 test42'), 9);
});

test('links come from text and Markdown links, excluding examples, escaped brackets, images and metadata', () => {
  const source = '---\ntitle: [[隐藏]]\n---\n# 样本\n[[路线|安排]] [[路线]] [说明](../说明.md#开头)\n'
    + '\n`[[忽略]]` \\[[隐藏]] ![图片](海报.md)\n\n~~~md\n[[忽略]]\n~~~\n\n<!-- [[模板]] -->';
  assert.deepEqual(extractLinks('游记/一.md', source), [
    { wiki: true, target: '路线' }, { wiki: false, target: '说明.md' },
  ]);
  assert.equal(wikiToken('[[景点|今天的路线]]').label, '今天的路线');
});

test('relative links never escape the visible root or follow remote locations', () => {
  assert.equal(markdownTarget('x/a.md', './%E6%A0%91.md'), 'x/树.md');
  assert.equal(markdownTarget('x/a.md', '../y.md'), 'y.md');
  for (const href of ['https://example.org/a.md', '../../b.md', 'file:///a.md', 'C:/a.md', '//host/a.md', 'bad%ZZ.md']) {
    assert.equal(markdownTarget('x/a.md', href), null);
  }
});

test('graph disambiguates root and nested duplicates, counts each edge once and preserves isolated notes', () => {
  const paths = ['随笔.md', '风景.md', '旅行/风景.md', '独立.md'];
  const links = new Map([['随笔.md', extractLinks('随笔.md', '[[随笔]] [[风景]] [[旅行/风景]] [[/风景]] [另一种写法](风景.md) [[日落]]')]]);
  const { nodes, edges } = buildNetwork(paths, links);
  assert.equal(nodes.size, 4);
  assert.equal(edges.length, 2);
  assert.deepEqual(nodes.get('风景.md').incoming, ['随笔.md']);
  assert.deepEqual(nodes.get('独立.md').incoming, []);
  assert.deepEqual(nodes.get('随笔.md').unresolved.map((r) => r.ambiguous), [true, false]);
  const tree = { children: paths.map((relativePath) => ({ kind: 'file', name: path.basename(relativePath), relativePath })) };
  assert.deepEqual(pageCandidates(tree, '/风景').map((f) => f.relativePath), ['风景.md']);
});

test('all five built-in palettes keep readable editor, sidebar, selection and code colors in both modes', () => {
  assert.deepEqual(presets.map(p => p.name), ['素纸', '青竹', '秋笺', '远山', '星夜']);
  for (const preset of presets) {
    for (const mode of ['light', 'dark']) {
      const { theme, vars } = paletteStyle(colorsFor(preset, mode));
      assert.equal(theme, mode);
      assert.equal(vars['--paper'], preset[mode].paper);
      assert.equal(vars['--ink'], preset[mode].ink);
      for (const key of ['--ink', '--muted', '--subtle', '--accent']) {
        for (const surface of ['--paper', '--panel']) {
          assert.ok(contrast(vars[key], vars[surface]) >= 4.5, [preset.name, mode, key, surface].join(' '));
        }
      }
      assert.ok(contrast(vars['--accent'], vars['--accent-soft']) >= 4.5);
      for (const token of ['key', 'name', 'string', 'number', 'comment']) {
        for (const surface of ['--paper', '--code']) {
          assert.ok(contrast(vars['--syntax-' + token], vars[surface]) >= 4.5);
        }
      }
    }
  }
});

test('changing brightness preserves original custom colors and matches saved copies of presets', () => {
  for (const preset of presets) {
    const original = preset.original || 'light';
    const { paper, ink, accent } = preset[original];
    const saved = Object.freeze({ name: '旧主题', paper, ink, accent });
    const other = original === 'dark' ? 'light' : 'dark';
    assert.deepEqual(colorsFor(saved, other), preset[other]);
    assert.equal(colorsFor(saved, original), saved);
  }
  for (const accent of ['#ffffff', '#000000', '#164da2']) {
    const saved = Object.freeze({ name: '晨雾', paper: '#fcfdfc', ink: '#102012', accent });
    const dark = colorsFor(saved, 'dark');
    assert.equal(paletteStyle(dark).theme, 'dark');
    assert.equal(paletteIssue({ ...dark, name: saved.name }), '');
    assert.equal(colorsFor(saved, 'light'), saved);
  }
});

test('theme editor enforces readable body text and derives contrasting accents and buttons', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21);
  const light = { name: '暖色', paper: '#fffdf7', ink: '#252221', accent: '#fffbd4' };
  assert.ok(paletteIssue({ ...light, ink: '#fffdf7' }));
  assert.ok(paletteIssue({ ...light, name: '' }));
  for (const item of [light, { name: '夜晚', paper: '#151928', ink: '#fafcff', accent: '#15152a' }]) {
    assert.equal(paletteIssue(item), '');
    const { vars } = paletteStyle(item);
    assert.ok(contrast(vars['--button'], '#ffffff') >= 4.5);
    assert.ok(contrast(vars['--accent'], vars['--accent-soft']) >= 4.5);
  }
});

test('custom code colors stay readable against source and code backgrounds', () => {
  for (const paper of ['#d0d0d0', '#fff7e8', '#626262', '#181f33']) {
    const dark = ['#626262', '#181f33'].includes(paper);
    const item = { name: '校样', paper, ink: dark ? '#ffffff' : '#000000', accent: dark ? '#ffffff' : '#15152a' };
    assert.equal(paletteIssue(item), '');
    const { vars } = paletteStyle(item);
    for (const key of ['key', 'name', 'string', 'number', 'comment']) {
      const color = vars['--syntax-' + key];
      assert.ok(contrast(color, paper) >= 4.5);
      assert.ok(contrast(color, vars['--code']) >= 4.5);
    }
  }
});

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-backup-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('backups keep independently readable Markdown and prune only managed copies for the same document', async (t) => {
  const root = await fixture(t);
  const store = backupStore(root, { backupKeep: 3 });
  const file = path.join(root, 'a', '同名.md');
  const other = path.join(root, 'b', '同名.md');
  assert.deepEqual(await store.list(file), []);
  assert.deepEqual(await fs.readdir(root), []);
  const dir = await store.directory(file);
  await fs.writeFile(path.join(dir, '手动副本.md'), '原文');
  await store.save(file, 'first');
  const first = (await store.list(file))[0];
  await store.save(other, 'second');
  await assert.rejects(store.read(other, first.id));
  for (const content of ['二', '三', '四\r\n']) await store.save(file, content);
  const latest = await store.list(file);
  assert.equal(latest.length, 3);
  assert.equal(await store.read(file, latest[0].id), '四\r\n');
  assert.equal(await fs.readFile(path.join(dir, '手动副本.md'), 'utf8'), '原文');
  assert.equal((await store.list(other)).length, 1);
  await assert.rejects(store.read(file, first.id));
  await assert.rejects(store.read(file, '../手动副本.md'));
  assert.equal(retention(-1), 5);
});

test('an unavailable destination is never recreated or silently replaced by a different location', async (t) => {
  const root = await fixture(t);
  const store = backupStore(root, { backupParent: path.join(root, 'removed') });
  await assert.rejects(store.save(path.join(root, 'a.md'), 'data'), { code: 'ENOENT' });
  assert.deepEqual(await fs.readdir(root), []);
});

test('backup directories refuse redirected paths and recursive backup of a backup', async (t) => {
  const root = await fixture(t);
  const store = backupStore(root, {});
  await fs.mkdir(path.join(root, 'outside'));
  await fs.symlink(path.join(root, 'outside'), store.root, 'junction');
  await assert.rejects(store.save(path.join(root, 'a.md'), 'data'));
  assert.deepEqual(await fs.readdir(path.join(root, 'outside')), []);
  const custom = backupStore(root, { backupParent: root });
  await assert.rejects(custom.save(path.join(custom.root, 'copy.md'), 'data'));
});

test('large snapshots keep the exact revision, including line separators, across later input', () => {
  const doc = Text.of(['甲', '乙', '']);
  const first = sourceSnapshot(doc, '\r\n');
  const second = sourceSnapshot(doc.append(Text.of(['最后'])), '\r\n');
  assert.equal(String(second), '甲\r\n乙\r\n最后');
  assert.equal(String(first), '甲\r\n乙\r\n');
  assert.equal(String(first), '甲\r\n乙\r\n');
});
