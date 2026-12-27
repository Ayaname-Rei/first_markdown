// node scripts/workspace-benchmark.cjs previous . outputs one JSON line per version.
// Use the same notes in fresh profiles. The first open uses the folder picker.
// INKSPACE_WORKSPACE_LARGE=1 exercises 10,000 files with 11 recent opens.
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { memorySample } = require('./benchmark.cjs');

// Optional stress run includes an indexed search before every return to home.
const stress = process.env.INKSPACE_WORKSPACE_SEARCH === '1';
const large = process.env.INKSPACE_WORKSPACE_LARGE === '1';
assert.ok(!stress || !large, 'Run large-folder and search benchmarks separately');
const files = large ? 10000 : 1500;
const rounds = large ? 12 : stress ? 20 : 4;

async function measure(root, profile, folder) {
  const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
  const app = await electron.launch({ executablePath: require('electron'),
    args: [...flags, '--user-data-dir=' + profile, root] });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const home = page.locator('.welcome-screen');
    await home.waitFor();
    const version = await app.evaluate(({ app, dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      return app.getVersion();
    }, folder);
    const cdp = await page.context().newCDPSession(page);
    const report = { version, platform: process.platform, files, samples: [] };
    async function sample(stage, readyMs) {
      const { privateMiB, rendererPrivateMiB } = await memorySample(app);
      const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
      const rows = await page.locator('.tree-row').count();
      const workers = page.workers().length;
      report.samples.push({ stage, readyMs, rows, privateMiB, rendererPrivateMiB, nodes, jsEventListeners, workers });
    }
    await wait(1000);
    await sample('home');
    for (let i = 0; i < rounds; i++) {
      const readyMs = await page.evaluate(async index => {
        const button = document.querySelector(index ? '.recent-open' : '.open-folder');
        const start = performance.now();
        button.click();
        while (performance.now() - start < 20000) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const heading = document.querySelector('.editor-content[contenteditable="true"] h1');
          if (heading?.textContent !== 'Workspace' || !heading.checkVisibility()) continue;
          const rect = heading.getBoundingClientRect();
          if (heading.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) {
            return Math.round(performance.now() - start);
          }
        }
        throw new Error('Workspace not editable');
      }, i);
      if (stress) {
        await page.locator('.live-badge.live').waitFor();
        await page.keyboard.press('Control+Shift+f');
        await page.getByRole('button', { name: '全文', exact: true }).click();
        await page.getByLabel('搜索工作区全文').fill('野花');
        await page.waitForFunction(() => document.querySelector('.picker-label span')?.innerText.trim() === '15 项');
        await page.keyboard.press('Escape');
        await wait(250);
      } else await wait(1200);
      await sample('open' + i, readyMs);
      await page.locator('.home-link').click();
      await home.waitFor();
      await wait(500);
      await sample('back' + i);
    }
    for (const seconds of [5, 10, 15, 20]) {
      await wait(5000);
      await sample('idle' + seconds);
    }
    assert.deepEqual(errors, []);
    assert.ok(report.samples.filter(s => /^(back|idle)/.test(s.stage)).every(s => !s.rows && !s.workers));
    assert.ok(report.samples.filter(s => s.stage.startsWith('open')).every(s => s.rows > 0 && s.rows < 100));
    const label = large ? 'Large workspace' : stress ? 'Stress' : 'Workspace';
    console.log(label + ' measurements', JSON.stringify(report));
  } finally { await app.close(); }
}

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-workspace-'));
  try {
    const folder = path.join(temp, 'notes');
    await fs.mkdir(folder);
    for (let i = 0; i < files; i += 30) {
      await Promise.all(Array.from({ length: Math.min(30, files - i) }, (_, j) =>
        fs.writeFile(path.join(folder, (large ? '考察记录 ' : '') + String(i + j).padStart(4, '0') + '.md'), '# Workspace\n\n项目记录\n' +
          (stress ? ((i + j) % 100 === 2 ? '野花' : '云海') : ''))));
    }
    const roots = process.argv.length > 2 ? process.argv.slice(2) : ['.'];
    for (const [i, root] of roots.entries()) await measure(path.resolve(root), path.join(temp, 'profile' + i), folder);
  } finally { await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 }); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
