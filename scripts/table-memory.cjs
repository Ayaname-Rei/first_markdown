// Measure actual memory after a large, editable document closes. No forced GC.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { memorySample } = require('./benchmark.cjs');

async function measure(root) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-memory-'));
  const file = path.join(tmp, '数据.md');
  const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
  let app;
  try {
    const note = '# 记录\n\n| 编号 | 位置 | 检查 | 状态 |\n|---|---|---|---|\n' +
      Array.from({ length: 24000 }, (_, i) => '| ' + i + ' | 溪谷 | 水温正常 | 复核 |').join('\n');
    await fs.writeFile(file, note);
    app = await electron.launch({ executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + path.join(tmp, 'profile'), path.resolve(root)] });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const cdp = await page.context().newCDPSession(page);
    const samples = [];
    async function read(stage) {
      const { privateMiB, rendererPrivateMiB } = await memorySample(app);
      const { nodes } = await cdp.send('Memory.getDOMCounters');
      const { usedSize } = await cdp.send('Runtime.getHeapUsage');
      samples.push({stage, privateMiB, rendererPrivateMiB, heapMiB: Math.round(usedSize / 104857.6) / 10, nodes});
    }
    await page.locator('.welcome-screen').waitFor();
    await sleep(1200);
    await read('home');
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, file);
    await page.getByRole('button', {name:'打开文件', exact:true}).click();
    await page.locator('.cm-content').waitFor();
    await page.getByRole('button', {name:'编辑', exact:true}).first().click();
    await page.locator('.window-table').first().waitFor({timeout:90000});
    await sleep(700);
    await read('open');
    await page.keyboard.press('Control+F4');
    await page.locator('.welcome-screen').waitFor();
    const start = performance.now();
    for (const delay of [1000, 4000, 10000, 16000]) {
      await sleep(start + delay - performance.now());
      await read('back' + delay);
      assert.equal(page.workers().length, 0);
      assert.equal(await page.locator('.editor-content,.cm-content').count(), 0);
    }
    assert.deepEqual(errors, []);
    assert.ok(await fs.readFile(file, 'utf8') === note);
    console.log('Table memory measurements', JSON.stringify({root, samples}));
  } finally {
    await app?.close();
    await fs.rm(tmp, { recursive:true, force:true, maxRetries:5 });
  }
}
(async () => {
  for (const root of process.argv.length > 2 ? process.argv.slice(2) : ['.']) await measure(root);
})().catch(error => { console.error(error); process.exitCode = 1; });
