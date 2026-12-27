// Exercise native filesystem events, a full process restart, and disk-backed
// search. Only the OS file picker is stubbed. Everything uses a temporary profile.
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const shots = process.env.INKSPACE_TEST_SCREENSHOTS;
const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-watch-'));
  const folder = path.join(temp, '山野手记');
  const profile = path.join(temp, 'profile');
  const note = name => path.join(folder, name + '.md');
  const errors = [];
  let app, page;
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  const shot = async name => {
    if (shots) await page.screenshot({ path: path.join(shots, name + '.png') });
  };
  const press = keys => page.keyboard.press(keys);
  const file = text => page.locator('.tree-main').getByText(text, { exact: true });
  const heading = text => page.locator('.editor-content h1').getByText(text, { exact: true });
  const results = n => page.waitForFunction(n =>
    document.querySelector('.picker-label span')?.textContent.trim() === n + ' 项', n);
  async function start() {
    app = await electron.launch({ executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + profile, root] });
    page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    await page.locator('.welcome-screen').waitFor();
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(entry => entry.name.includes('/editor-runtime-')).length), 0);
    await app.evaluate(({ dialog, BrowserWindow }, dir) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1180, 760);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, folder);
    await click('打开文件夹');
    await heading('山中来信').waitFor();
    await page.locator('.live-badge.live').waitFor();
  }
  async function search() {
    await press('Control+Shift+f');
    await click('全文');
    await page.getByLabel('搜索工作区全文').fill('白鹭');
  }
  try {
    await fs.mkdir(path.join(folder, '归档'), { recursive: true });
    await fs.writeFile(note('00 随笔'), '# 山中来信\n\n沿溪而上，松林深处传来鸟鸣。');
    await fs.writeFile(note('01 溪谷'), '# 溪谷\n\n白鹭从溪边飞过。');
    await fs.writeFile(note('02 松林'), '# 松林\n\n黄鹂停在松枝上。');
    for (let i = 0; i < 150; i++) await fs.writeFile(note('记录 ' + i), '# 山野笔记\n\n第 ' + i + ' 天。');
    await start();
    await search();
    await results(1);
    await press('Escape');
    await page.locator('.home-link').click();
    await page.locator('.welcome-screen').waitFor();
    await app.close();
    app = null;

    // Simulate editing another document while the entire application is closed.
    await fs.writeFile(note('02 松林'), '# 松林\n\n白鹭停在松枝上。');
    await start();
    await search();
    await results(2);
    await page.locator('.index-hint').filter({ hasText: '索引排除' }).waitFor();
    assert.equal(await page.locator('.match-snippet mark').count(), 2);
    await shot('index');
    await fs.writeFile(note('01 溪谷'), '# 溪谷\n\n春天到了。');
    await results(1);
    await page.locator('[role=option]').filter({ hasText: '02 松林' }).waitFor();
    await press('Escape');
    await file('归档').click();
    await wait(350);
    const child = path.join(folder, '归档', '三月.md');
    await fs.writeFile(child, '# 三月\n');
    await file('三月').waitFor();
    await fs.rename(child, path.join(folder, '归档', '四月.md'));
    await file('四月').waitFor();
    await fs.unlink(path.join(folder, '归档', '四月.md'));
    await file('四月').waitFor({ state: 'detached' });

    const current = note('00 随笔');
    await fs.writeFile(current + '.tmp', '# 林间小径\n\n晨雾散去。');
    await fs.rename(current + '.tmp', current);
    await page.locator('.conflict-strip').waitFor();
    await heading('山中来信').waitFor();
    await shot('live');
    await click('载入更新');
    await heading('林间小径').waitFor();
    await click('文件监听与搜索设置');
    await page.locator('.index-summary').filter({ hasText: '152 条记录' }).waitFor();
    await shot('settings');
    await page.getByRole('switch', { name: '监听文件变化' }).click();
    await page.locator('.live-badge.off').waitFor();
    await page.getByRole('switch', { name: '持久化全文索引' }).click();
    await click('清除索引');
    await page.getByText('索引已清除', { exact: false }).waitFor();
    await press('Escape');
    await fs.writeFile(note('03 四季'), '# 四季\n');
    await wait(600);
    assert.equal(await file('03 四季').count(), 0);
    await click('刷新文件夹');
    await file('03 四季').waitFor();
    await search();
    await results(1);
    assert.equal((await page.evaluate(() => window.inkspace.indexStats())).count, 0);
    await press('Escape');
    await click('文件监听与搜索设置');
    await page.getByRole('switch', { name: '监听文件变化' }).click();
    await page.locator('.live-badge.live').waitFor();
    await press('Escape');

    await heading('林间小径').click();
    await press('End');
    await page.keyboard.insertText(' 草稿');
    await fs.writeFile(current, '# 外部版本\n');
    await page.getByRole('dialog', { name: '文件已在其他位置修改' }).waitFor();
    await click('继续编辑');
    await wait(850);
    assert.equal(await fs.readFile(current, 'utf8'), '# 外部版本\n');
    await heading('林间小径 草稿').waitFor();
    await click('查看差异');
    await click('重新载入');
    await click('确认放弃草稿');
    await heading('外部版本').waitFor();
    await page.locator('.home-link').click();
    await page.locator('.welcome-screen').waitFor();
    await fs.writeFile(current, '# 首页不应收到通知\n');
    await wait(400);
    assert.equal(await page.locator('.live-badge, .conflict-strip, .tree-row').count(), 0);
    assert.equal(page.workers().length, 0);
    assert.deepEqual(errors, []);
    console.log('Passed native watch, rename, replace, draft conflict, search on restart, invalidation, privacy controls and cleanup.');
  } catch (error) {
    if (page && !page.isClosed()) {
      console.error((await page.locator('body').innerText()).slice(-700), errors);
      await shot('live-failure');
    }
    throw error;
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
