// Compare initial and post-restart full text search with independent profiles.
// The original and the new build both use this Electron and the same note set.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function measure(root, folder, profile, expected) {
  const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
  const app = await electron.launch({ executablePath: require('electron'),
    args: [...flags, '--user-data-dir=' + profile, root] });
  try {
    const errors = [];
    const page = await app.firstWindow();
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(60000);
    await page.locator('.welcome-screen').waitFor();
    const version = await app.evaluate(({ app, dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
      return app.getVersion();
    }, folder);
    await page.locator('.open-folder').click();
    await page.locator('.editor-content h1').waitFor();
    await page.keyboard.press('Control+Shift+f');
    await page.getByRole('button', { name: '全文', exact: true }).click();
    const input = page.getByLabel('搜索工作区全文');
    const start = performance.now();
    await input.fill('山雀');
    await page.waitForFunction(n => document.querySelector('.picker-label span')?.innerText.trim() === n + ' 项', expected);
    const ms = Math.round(performance.now() - start);
    const hint = await page.evaluate(() => document.querySelector('.index-hint')?.innerText || '');
    await page.keyboard.press('Escape');
    await page.locator('.home-link').click();
    await page.locator('.welcome-screen').waitFor();
    assert.deepEqual(errors, []);
    return { version, ms, expected, excluded: Number(hint.match(/索引排除 (\d+)/)?.[1] || 0) };
  } finally { await app.close(); }
}

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-restart-'));
  try {
    const folder = path.join(temp, '山林日志');
    await fs.mkdir(folder);
    const note = i => path.join(folder, String(i).padStart(4, '0') + '.md');
    const common = '# 林间手记\n\n穿过溪谷。';
    for (let i = 0; i < 1500; i += 30) {
      await Promise.all(Array.from({ length: 30 }, (_, j) => fs.writeFile(note(i + j),
        common + ((i + j) % 100 === 1 ? '山雀' : '画眉'))));
    }
    for (const [n, arg] of process.argv.slice(2).entries()) {
      const root = path.resolve(arg);
      const profile = path.join(temp, 'profile' + n);
      await fs.writeFile(note(2), common + '画眉');
      const first = await measure(root, folder, profile, 15);
      // Keep byte length equal. A persisted negative must not hide this new match.
      await fs.writeFile(note(2), common + '山雀');
      const restart = [];
      for (let i = 0; i < 3; i++) restart.push(await measure(root, folder, profile, 16));
      const medianMs = restart.map(x => x.ms).sort((a, b) => a - b)[1];
      console.log('Search measurements ' + JSON.stringify({ platform: process.platform, first, restart, medianMs }));
    }
  } finally { await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 }); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
