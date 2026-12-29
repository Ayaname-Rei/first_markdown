// npm run build && node scripts/benchmark.cjs [app-directory] [benchmark.json]
// node scripts/benchmark.cjs --compare previous . before.json after.json
// Compare medians on the same machine. Fresh profiles, warm OS cache, no forced GC.
// Latencies include Playwright. The file picker is stubbed to select a temporary note.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const runs = Number(process.env.INKSPACE_BENCH_RUNS || 7);
const sections = Number(process.env.INKSPACE_BENCH_SECTIONS || 48);
assert.ok(Number.isSafeInteger(sections) && sections > 0 && sections <= 500, 'Use 1–500 sections for rich editing');
const idleMs = 1000;
const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
const title = '溪谷观察笔记';
const note = '# ' + title + '\n\n' + Array.from({ length: sections }, (_, i) =>
  '## 第 ' + (i + 1) + ' 天 · 样本记录\n\n' +
  '沿溪向北，记录两岸植被与水位变化。**样本 ' + (i + 1) + '** 的坐标和温度已归档，返程时沿原路检查标记点。\n\n' +
  '- [x] 整理当天的照片\n- [ ] 核对相机时间和路线图\n\n').join('');

const round = n => Math.round(n * 10) / 10;

async function privateKiB({ pid, memory }) {
  // Electron reports privateBytes (in KiB) on Windows. Never substitute RSS.
  if (process.platform !== 'linux') return memory.privateBytes ?? null;
  const rollup = await fs.readFile('/proc/' + pid + '/smaps_rollup', 'utf8');
  const fields = [...rollup.matchAll(/^Private_(?:Clean|Dirty|Hugetlb):\s+(\d+) kB/gm)];
  assert.ok(fields.length >= 2, 'Missing private memory data');
  return fields.reduce((total, match) => total + Number(match[1]), 0);
}

async function memorySample(app) {
  const { metrics, renderer } = await app.evaluate(({ app, BrowserWindow }) => ({
    metrics: app.getAppMetrics(),
    renderer: BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
  }));
  const sizes = await Promise.all(metrics.map(privateKiB));
  const index = metrics.findIndex(m => m.pid === renderer);
  assert.ok(index >= 0, 'Main renderer missing');
  return {
    privateMiB: sizes.includes(null) ? null : round(sizes.reduce((sum, n) => sum + n, 0) / 1024),
    rendererPrivateMiB: sizes[index] == null ? null : round(sizes[index] / 1024),
    processes: metrics.map(({ type, name, memory }, i) => ({
      type: name || type, privateKiB: sizes[i], rssKiB: memory.workingSetSize,
    })),
  };
}

async function measure(app, page, start, editing) {
  const stamp = await page.waitForFunction(({ editing, title }) => {
    const target = editing
      ? document.querySelector('.editor-content[contenteditable="true"] h1')
      : [...document.querySelectorAll('.welcome-actions button:enabled')].find(b => b.textContent.trim().startsWith('打开文件') && !b.textContent.includes('文件夹'));
    if (document.hidden || !target || !target.checkVisibility() || (editing && target.textContent !== title)) return false;
    const rect = target.getBoundingClientRect();
    if (!target.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) return false;
    // Capture the successful poll itself. A second round trip would also
    // measure any work that started after the editor became interactive.
    const runtime = performance.getEntriesByName('inkspace-editor-ready').at(-1);
    return { runtimeMs: runtime?.startTime, renderMs: runtime && performance.now() - runtime.startTime };
  }, { editing, title });
  const readyMs = round(performance.now() - start);
  const phases = await stamp.jsonValue();
  await stamp.dispose();
  await sleep(idleMs);
  return { readyMs, ...phases, ...await memorySample(app) };
}

async function launch(root, profile, file, direct) {
  const args = [...flags, '--user-data-dir=' + profile, root];
  if (direct) args.push(file);
  const start = performance.now();
  const app = await electron.launch({ executablePath: require('electron'), args });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const first = await measure(app, page, start, direct).catch(async error => {
      // Diagnose missing files, hidden windows and failed renderer loads
      // separately. Keep original timeouts and exclude document contents.
      const state = await page.evaluate(() => ({
        entry: location.pathname.split('/').pop(), hidden: document.hidden,
        ready: document.readyState, editorReady: performance.getEntriesByName('inkspace-editor-ready').length,
        home: !!document.querySelector('.welcome-screen'), launch: !!document.querySelector('.launch-note'),
        editor: !!document.querySelector('.editor-content'), heading: !!document.querySelector('.editor-content h1'),
        error: !!document.querySelector('.toast'),
      })).catch(() => null);
      console.error('Startup failed', path.basename(profile), state, errors);
      throw error;
    });
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
    if (direct) {
      assert.deepEqual(errors, []);
      return { direct: first };
    }
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, file);
    const openStart = performance.now();
    await page.getByRole('button', { name: '打开文件', exact: true }).click();
    const open = await measure(app, page, openStart, true);
    const homeStart = performance.now();
    await page.locator('.home-link').click();
    const back = await measure(app, page, homeStart, false);
    assert.deepEqual(errors, []);
    return { home: first, open, back };
  } finally {
    await app.close();
  }
}

function medians(samples) {
  return Object.fromEntries(Object.keys(samples[0]).map(stage => {
    const summary = {};
    const keys = ['readyMs', 'privateMiB', 'rendererPrivateMiB'];
    if (stage === 'direct' && samples.every(s => Number.isFinite(s.direct.runtimeMs))) keys.push('runtimeMs', 'renderMs');
    for (const key of keys) {
      const values = samples.map(s => s[stage][key]).sort((a, b) => a - b);
      const mid = Math.floor(values.length / 2);
      summary[key] = values.includes(null) ? null : round((values[mid] + values[values.length - 1 - mid]) / 2);
    }
    return [stage, summary];
  }));
}

async function run() {
  assert.ok(Number.isSafeInteger(runs) && runs > 0, 'INKSPACE_BENCH_RUNS must be a positive integer');
  const paired = process.argv[2] === '--compare';
  if (paired) assert.equal(process.argv.length, 7, 'Expected two app directories and two report paths');
  const groups = paired ? [
    { name: 'before', root: path.resolve(process.argv[3]), output: process.argv[5], samples: [] },
    { name: 'after', root: path.resolve(process.argv[4]), output: process.argv[6], samples: [] },
  ] : [{ name: 'app', root: path.resolve(process.argv[2] || path.join(__dirname, '..')), output: process.argv[3], samples: [] }];
  for (const group of groups) group.html = await fs.readFile(path.join(group.root, 'dist/index.html'), 'utf8');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-benchmark-'));
  try {
    const file = path.join(temp, title + '.md');
    await fs.writeFile(file, note);
    // Alternate AB/BA on the same runner so changes in host load don't
    // systematically favor the first build. All launches use fresh profiles.
    for (let i = 0; i <= runs; i++) {
      for (const group of i % 2 ? groups : [...groups].reverse()) {
        const id = group.name + '-' + i;
        const result = {
          ...await launch(group.root, path.join(temp, 'home-' + id), file, false),
          ...await launch(group.root, path.join(temp, 'direct-' + id), file, true),
        };
        assert.equal(await fs.readFile(file, 'utf8'), note);
        if (i) group.samples.push(result);
        console.error(group.name, i ? 'Sample ' + i + '/' + runs : 'Warm-up', JSON.stringify(medians([result])));
      }
    }
    for (const { samples, html, output } of groups) {
      const report = JSON.stringify({
        platform: process.platform, arch: process.arch, electron: require('electron/package.json').version,
        entry: html.match(/src="([^"]+\.js)"/)?.[1], flags, sections, noteBytes: Buffer.byteLength(note),
        idleMs, runs, warmUps: 1, median: medians(samples), samples,
      }, null, 2);
      // Electron may download its binary on first use and log to stdout.
      // Keep machine-readable reports independent of installer output.
      if (output) await fs.writeFile(output, report + '\n');
      else console.log(report);
    }
  } finally {
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

module.exports = { memorySample };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
