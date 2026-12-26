// npm run build && node scripts/home-idle.cjs [app-directory] [report.json]
// INKSPACE_IDLE_INTERVAL_MS controls the gap between the five settled samples.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { memorySample } = require('./benchmark.cjs');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const intervalMs = Number(process.env.INKSPACE_IDLE_INTERVAL_MS || 5000);
const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
const round = value => Math.round(value * 100) / 100;
const note = '# 观察记录\n\n' + Array.from({ length: 32 }, (_, i) =>
  '~~~mermaid\nflowchart LR\n A[样本 ' + i + '] --> B[记录] --> C[复核]\n~~~\n\n').join('');

async function measureHome(app, page, cdp) {
  await page.locator('.welcome-screen').waitFor();
  const start = performance.now();
  const started = [];
  const record = worker => started.push(path.basename(worker.url()));
  page.on('worker', record);
  const samples = [];
  // Use CDP counters instead of injecting timers or forcing GC in the renderer.
  for (let i = 0; i < 5; i++) {
    await sleep(start + 1000 + i * intervalMs - performance.now());
    const { privateMiB, rendererPrivateMiB } = await memorySample(app);
    const { documents, nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const values = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
    samples.push({
      timeMs: Math.round(performance.now() - start), privateMiB, rendererPrivateMiB,
      heapMiB: round(values.JSHeapUsedSize / 1024 ** 2), documents, nodes, jsEventListeners,
      scriptMs: round(values.ScriptDuration * 1000), layouts: values.LayoutCount,
      workers: page.workers().map(worker => path.basename(worker.url())),
    });
  }
  page.off('worker', record);
  assert.ok(await page.locator('.welcome-screen').isVisible(), 'the app left the home screen');
  assert.equal(await page.locator('.editor-content, .cm-content, .markdown-preview').count(), 0);
  const delta = {};
  for (const key of ['privateMiB', 'rendererPrivateMiB', 'heapMiB', 'documents', 'nodes', 'jsEventListeners', 'scriptMs', 'layouts']) {
    delta[key] = samples.some(s => s[key] == null) ? null : round(samples.at(-1)[key] - samples[0][key]);
  }
  return { delta, started, samples };
}

async function run() {
  assert.ok(Number.isSafeInteger(intervalMs) && intervalMs > 0, 'Invalid INKSPACE_IDLE_INTERVAL_MS');
  await fs.access(path.join(root, 'dist/index.html'));
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-idle-'));
  const file = path.join(temp, '观察记录.md');
  const profile = path.join(temp, 'profile');
  let app;
  try {
    await fs.writeFile(file, note);
    app = await electron.launch({ executablePath: require('electron'), args: [...flags, '--user-data-dir=' + profile, root] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const { version, userData } = await app.evaluate(({ app }) => ({
      version: app.getVersion(), userData: app.getPath('userData'),
    }));
    assert.equal(userData, profile);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const home = await measureHome(app, page, cdp);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, file);
    // Leave while the diagram worker is active, with more work queued.
    await Promise.all([
      page.waitForEvent('worker', worker => worker.url().includes('diagram-worker')),
      page.getByRole('button', { name: '打开文件', exact: true }).click(),
    ]);
    await page.locator('.home-link').click();
    const back = await measureHome(app, page, cdp);
    const report = JSON.stringify({
      platform: process.platform, arch: process.arch, electron: require('electron/package.json').version,
      version, flags, intervalMs, home, back, errors,
    }, null, 2) + '\n';
    if (process.argv[3]) await fs.writeFile(process.argv[3], report);
    else process.stdout.write(report);
    assert.equal(await fs.readFile(file, 'utf8'), note);
    assert.deepEqual(errors, []);
    // Chromium may reclaim memory at different times. Check resource lifetime
    // and sustained DOM growth, without imposing a machine-specific MiB limit.
    for (const [name, { samples, started }] of Object.entries({ home, back })) {
      assert.deepEqual(started, [], name + ': worker started while idle');
      assert.deepEqual(samples.flatMap(s => s.workers), [], name + ': worker remained active');
      const growing = key => samples.every((s, i) => !i || s[key] > samples[i - 1][key]);
      for (const key of ['documents', 'nodes', 'jsEventListeners']) {
        assert.ok(!growing(key), name + ': steady increase in ' + key);
      }
      assert.ok(!(growing('heapMiB') && growing('scriptMs')), name + ': continuous script activity and heap growth');
    }
  } finally {
    await app?.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
