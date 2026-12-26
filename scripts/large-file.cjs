// Compare builds on the same machine. Timing includes Playwright round trips.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const shotDir = process.env.INKSPACE_TEST_SCREENSHOTS;

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-large-'));
  const folder = path.join(temp, '文稿');
  const file = path.join(folder, '02 山野考察记录.md');
  const blocks = Number(process.env.INKSPACE_BLOCKS || 4200);
  const original = '# 山野考察记录\r\n\r\n' + Array.from({ length: blocks }, (_, i) =>
    (i % 20 ? '' : '## 第 ' + (i / 20 + 1) + ' 节 · 溪谷观察\r\n\r\n') +
    '沿溪向北，记录两岸植被与水位变化。**样本 ' + (i + 1) + '** 的坐标和温度已归档，' +
    '返程时沿原路检查标记点，核对相机时间和路线图。\r\n\r\n').join('') + '## 考察结论\r\n\r\n样本全部完成复核。\r\n';
  let app;
  try {
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, '01 索引.md'), '# 索引\n');
    await fs.writeFile(file, original);
    app = await electron.launch({
      executablePath: require('electron'),
      args: [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : []),
        '--user-data-dir=' + path.join(temp, 'profile'), path.resolve(__dirname, '..')],
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message); });
    page.setDefaultTimeout(90000);
    await page.waitForSelector('.welcome-screen');
    await app.evaluate(({ dialog, BrowserWindow }, folder) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1320, 840);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, folder);
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
    await click('打开文件夹');
    await page.locator('.editor-content h1').filter({ hasText: '索引' }).waitFor();
    const before = process.env.INKSPACE_BASELINE;
    if (before === 'source') {
      await click('源码');
      await page.waitForSelector('.cm-content');
    }
    const start = Date.now();
    await page.locator('.file-main').filter({ hasText: '山野考察记录' }).first().click();
    const editable = page.locator('.editor-content, .cm-content').filter({ hasText: '山野考察记录' }).first();
    await editable.waitFor();
    const opened = Date.now() - start;
    const mode = await editable.getAttribute('class');
    console.log({ bytes: Buffer.byteLength(original), mode, openedMs: opened });
    if (!before) assert.ok(mode.includes('cm-content'));
    await editable.press('Control+Home');
    await editable.press('End');
    const samples = [];
    const addition = '修订稿二次复核完成';
    for (const char of addition) {
      const time = Date.now();
      await page.keyboard.insertText(char);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
      samples.push(Date.now() - time);
    }
    const save = Date.now();
    await page.keyboard.press('Control+s');
    await page.locator('.save-indicator.saved').waitFor();
    const saveMs = Date.now() - save;
    const actual = await fs.readFile(file, 'utf8');
    const exact = actual === original.replace('山野考察记录', '山野考察记录' + addition);
    console.log({ inputMs: samples, medianMs: samples.sort((a,b) => a-b)[4], saveMs, exact });
    if (!before) {
      assert.ok(exact, 'content and CRLF must survive the edit');
      await page.getByLabel('筛选标题').fill('考察结论');
      await click('考察结论');
      await page.locator('.cm-activeLine').filter({ hasText: '考察结论' }).waitFor();
      await page.locator('.cm-line').filter({ hasText: '样本全部完成复核' }).waitFor();
      await page.getByLabel('筛选标题').fill('');
      if (shotDir) await page.screenshot({ path: path.join(shotDir, 'large-file.png') });
      await page.locator('.cm-content').press('Control+End');
      await page.keyboard.insertText('立即切换测试');
      await page.locator('.file-main').filter({ hasText: '01 索引' }).first().click();
      await page.locator('.editor-content h1').filter({ hasText: '索引' }).waitFor({ timeout: 10000 });
      assert.equal(await fs.readFile(file, 'utf8'), actual + '立即切换测试');
      assert.deepEqual(errors, []);
    }
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
