// Production Electron, real Markdown files. Only the OS picker is replaced.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { setTimeout: wait } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
const count = Number(process.env.INKSPACE_GRAPH_NOTES || 1200);
const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
const shots = process.env.INKSPACE_TEST_SCREENSHOTS;
const name = i => '溪谷 ' + String(i).padStart(5, '0');

async function run() {
  assert.ok(Number.isInteger(count) && count >= 1000 && count <= 10000);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-graph-'));
  const folder = path.join(temp, '观察记录');
  const errors = [];
  let app, page;
  const click = label => page.getByRole('button', { name: label, exact: true }).first().click();
  const shot = async label => {
    if (shots) await page.screenshot({ path: path.join(shots, label + '.png') });
  };
  const escape = () => page.keyboard.press('Escape');
  async function launch(fast) {
    app = await electron.launch({ executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + path.join(temp, 'profile'), root] });
    page = await app.firstWindow();
    page.setDefaultTimeout(30000);
    page.on('pageerror', e => errors.push(e.message));
    await page.locator('.welcome-screen').waitFor();
    await page.waitForFunction(() => !document.hidden);
    const ready = () => performance.getEntriesByName('inkspace-editor-ready', 'mark').length;
    if (fast) await page.waitForFunction(ready, null, { timeout: 10000 });
    else await wait(1500);
    assert.equal(await page.evaluate(ready), fast ? 1 : 0, 'only fast-open may load the runtime on home');
    assert.equal(page.workers().length, 0);
    assert.equal(await page.locator('.editor-content, .cm-content').count(), 0);
    await app.evaluate(({ dialog, BrowserWindow }, dir) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1280, 800);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, folder);
    await click('打开文件夹');
    await page.locator('.editor-content h1').getByText(name(0), { exact: true }).waitFor();
    assert.equal(await page.evaluate(ready), 1, 'the picker and idle load share one import');
  }
  try {
    await fs.mkdir(folder);
    for (let start = 0; start < count; start += 32) {
      await Promise.all(Array.from({ length: Math.min(count - start, 32) }, (_, j) => {
        const i = start + j;
        return fs.writeFile(path.join(folder, name(i) + '.md'), '# ' + name(i) + '\n\n' +
          (i ? '[[' + name(i - 1) + ']]' : '起点') + (i === count - 1 ? '\n\n远方的白鹭' : ''));
      }));
    }
    await launch(true);
    await page.locator('.load-links').waitFor();
    await click('知识图谱');
    const graph = page.locator('.graph-dialog');
    const progress = graph.locator('progress');
    await progress.waitFor();
    await graph.getByRole('button', { name: '暂停索引' }).click();
    await graph.getByText('已暂停', { exact: false }).waitFor();
    await wait(350);
    const done = await progress.evaluate(node => node.value);
    assert.ok(done < count);
    await shot('paused-graph');
    await escape();
    await page.locator('.link-panel').getByRole('button', { name: '继续索引' }).waitFor();
    await page.keyboard.press('Control+Shift+f');
    await click('全文');
    await page.getByLabel('搜索工作区全文').fill('远方的白鹭');
    await page.locator('.match-snippet mark').waitFor({ timeout: 120000 });
    await escape();
    await wait(300);
    assert.equal(await page.locator('.link-panel progress').evaluate(node => node.value), done);
    await shot('paused-links');
    await click('继续索引');
    await click('知识图谱');
    await graph.locator('footer').filter({ hasText: count + ' 个页面 · ' + (count - 1) + ' 条连接' })
      .waitFor({ timeout: 120000 });
    await progress.waitFor({ state: 'detached' });
    await shot('complete-graph');
    assert.equal(await graph.locator('.graph-point').count(), 72);
    const clearLabels = await graph.evaluate(node => {
      const labels = Array.from(node.querySelectorAll('.graph-point text'), el => el.getBoundingClientRect());
      const bar = node.querySelector('.graph-bar');
      return !bar.textContent.includes('\\n') && bar.scrollWidth <= bar.clientWidth && labels.length > 1 &&
        labels.every((a, i) => labels.slice(i + 1).every(b =>
          a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom));
    });
    assert.ok(clearLabels, 'dense graph labels and controls must fit');
    await escape();
    await page.locator('.link-panel .related').first().getByText(name(1)).waitFor();
    await click('文件监听与搜索设置');
    const toggle = page.getByRole('switch', { name: '快速打开文档' });
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-checked'), 'false');
    await shot('fast-open-off');
    await escape();
    await page.locator('.home-link').click();
    await page.locator('.welcome-screen').waitFor();
    await wait(400);
    assert.equal(page.workers().length, 0);
    await app.close();
    app = null;
    await launch(false);
    await click('加载双向链接');
    await page.locator('.link-panel progress').waitFor();
    await page.locator('.home-link').click();
    await page.locator('.welcome-screen').waitFor();
    await wait(700);
    assert.equal(page.workers().length, 0);
    assert.equal(await page.locator('.tree-row, .editor-content, .link-progress').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Passed fast-open on/off across restarts, pause, search, resume, ' + count +
      ' pages, ' + (count - 1) + ' edges and cancellation on home.');
  } finally {
    if (app) await app.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
