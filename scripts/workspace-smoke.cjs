// Use synthetic notes only. The native picker is stubbed, all other IPC is real.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-folders-'));
  const folder = path.join(temp, '溪谷手记');
  const local = (...parts) => path.join(folder, ...parts);
  const invalid = Buffer.from('\uFEFF# 旧笔记', 'utf16le');
  const shots = process.env.INKSPACE_TEST_SCREENSHOTS;
  let app;
  try {
    await fs.mkdir(local('旅行', '沿途'), { recursive: true });
    await fs.mkdir(local('归档'));
    await fs.mkdir(local('02 索引'));
    await fs.writeFile(local('00 旧笔记.md'), invalid);
    await fs.writeFile(local('01 观察.md'), '# 观察\n\n[[林间]]\n');
    await fs.writeFile(local('02 索引.md'), '# 索引\n');
    await fs.writeFile(local('02 索引','溪流.md'), '# 溪流\n');
    await fs.writeFile(local('旅行', '沿途', '林间.md'), '# 林间\n\n水杉的倒影\n\n[[01 观察]]');
    const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
    app = await electron.launch({ executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + path.join(temp, 'profile'), path.resolve(__dirname, '..')] });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(15000);
    const button = name => page.getByRole('button', { name, exact: true });
    const click = name => button(name).first().click();
    const file = label => page.locator('.tree-main').getByText(label, { exact: true });
    const heading = text => page.locator('.editor-content h1').getByText(text, { exact: true });
    const press = value => page.keyboard.press(value);
    const shot = async name => {
      if (shots) await page.screenshot({ path: path.join(shots, name + '.png') });
    };
    await page.locator('.welcome-screen').waitFor();
    await app.evaluate(({dialog, BrowserWindow}, dir) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1180, 760);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, folder);
    await click('打开文件夹');
    const alert = page.locator('.read-notice');
    await alert.waitFor();
    assert.match(await alert.innerText(), /00 旧笔记.md.+UTF-8/s);
    assert.doesNotMatch(await alert.innerText(), /remote method|vault:/);
    assert.equal(await page.locator('.tree-warning').count(), 1);
    await shot('read-issue');
    // Hold one real read until a replacement directory snapshot is visible.
    // A refresh must not cancel navigation in the same workspace.
    await app.evaluate(() => {
      const io = process.getBuiltinModule('fs/promises');
      const original = io.open;
      let notify;
      globalThis.readStarted = new Promise(resolve => { notify = resolve; });
      const gate = new Promise(resolve => { globalThis.releaseRead = resolve; });
      io.open = async function(file, ...args) {
        if (String(file).endsWith('01 观察.md') && args[0] === 'r') {
          io.open = original;
          notify();
          await gate;
        }
        return original.call(this, file, ...args);
      };
    });
    await file('01 观察').click();
    await app.evaluate(() => Promise.race([
      globalThis.readStarted,
      new Promise((_, reject) => setTimeout(() => reject(new Error('No document read')), 10000)),
    ]));
    await fs.mkdir(local('新增目录'));
    await click('刷新文件夹');
    await file('新增目录').waitFor();
    await app.evaluate(() => globalThis.releaseRead());
    await heading('观察').waitFor();
    assert.deepEqual(await fs.readFile(local('00 旧笔记.md')), invalid);

    // This document did not exist at launch. Expanding the branch must see it.
    await fs.writeFile(local('归档','日记.md'), '# 日记\n');
    await file('归档').click();
    await file('日记').waitFor();
    await file('日记').click();
    await heading('日记').waitFor();
    await click('折叠全部目录');
    assert.equal(await file('日记').count(), 0);
    await click('定位当前文档');
    await page.locator('.tree-row.active').getByText('日记').waitFor();
    await file('02 索引').click();
    await heading('索引').waitFor();
    await page.locator('.subpage-card').getByText('溪流').waitFor();
    await click('展开子页面 02 索引.md');
    await file('溪流').waitFor();
    await file('01 观察').click();
    await heading('观察').waitFor();
    await click('折叠全部目录');
    await click('加载双向链接');
    const panel = page.locator('.link-panel');
    await panel.locator('.related').first().getByText('旅行/沿途/林间').waitFor();
    await panel.getByText('有 1 篇未能索引').waitFor();
    await click('知识图谱');
    await page.locator('.graph-point.selected').waitFor();
    await press('Escape');
    await press('Control+Shift+f');
    await click('全文');
    const query = page.getByLabel('搜索工作区全文');
    await query.fill('水杉');
    await page.getByRole('option').filter({ hasText: '林间' }).waitFor();
    await query.fill('水杉的倒影');
    await page.getByRole('option').filter({ hasText: '林间' }).click();
    await page.locator('.cm-content .find-current').waitFor();
    await press('Escape');
    await page.locator('.file-row.active').getByText('林间').waitFor();
    await click('编辑');
    await heading('林间').waitFor();

    // Opening a broken note from the tree keeps the working editor in place.
    await file('00 旧笔记').click();
    await page.locator('.toast').filter({ hasText: 'UTF-8' }).waitFor();
    await heading('林间').waitFor();
    assert.deepEqual(await fs.readFile(local('00 旧笔记.md')), invalid);
    await click('返回首页');
    await page.locator('.recent-open').click();
    await alert.waitFor();
    await fs.writeFile(local('00 旧笔记.md'), '# 已修复\n');
    await click('重新读取');
    await heading('已修复').waitFor();
    await click('返回首页');

    // A folder with an empty first branch still offers a direct way to
    // locate a note elsewhere without scanning all branches on initial open.
    const nested = path.join(temp, '分卷笔记');
    await fs.mkdir(path.join(nested, '01'), { recursive: true });
    await fs.mkdir(path.join(nested, '02'));
    await fs.writeFile(path.join(nested, '02', '远行.md'), '# 远行');
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, nested);
    await click('打开文件夹');
    await button('查找其他页面').waitFor();
    await shot('workspace-browse');
    await click('查找其他页面');
    await page.getByRole('option').filter({ hasText: '远行' }).click();
    await heading('远行').waitFor();
    await click('返回首页');

    // A large flat folder must not mount thousands of rows or auto-index its bodies.
    const flat = path.join(temp, '工作日志');
    await fs.mkdir(flat);
    for (let i = 0; i < 1500; i += 30) await Promise.all(Array.from({ length: 30 }, (_, j) => {
      const title = '考察记录 ' + String(i+j).padStart(4, '0');
      return fs.writeFile(path.join(flat, title + '.md'), '# ' + title + '\n\n林间观察与行程安排。\n');
    }));
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, flat);
    await click('打开文件夹');
    await heading('考察记录 0000').waitFor();
    const rows = page.locator('.tree-row');
    assert.ok(await rows.count() < 60);
    await rows.first().locator('.tree-main').focus();
    await press('End');
    await page.locator('.tree-main:focus').getByText('考察记录 1499').waitFor();
    await press('Enter');
    await heading('考察记录 1499').waitFor();
    await shot('large-tree');
    await page.getByLabel('筛选页面').fill('0743');
    await file('考察记录 0743').click();
    await heading('考察记录 0743').waitFor();
    await click('定位当前文档');
    await page.locator('.tree-row.active').getByText('考察记录 0743').waitFor();
    const active = page.locator('.tree-row.active');
    await active.locator('.tree-more').click();
    await page.locator('.node-menu').getByText('重命名').waitFor();
    await press('Escape');
    assert.ok(await rows.count() < 60);
    await click('返回首页');
    await page.locator('.welcome-screen').waitFor();
    assert.equal(await rows.count(), 0);
    // Recent opens must see both a new first file and changes to its body.
    const fresh = path.join(flat, '00 新增.md');
    await fs.writeFile(fresh, '# 新增记录');
    await page.locator('.recent-open').filter({ hasText: '工作日志' }).click();
    await heading('新增记录').waitFor();
    await click('返回首页');
    await fs.writeFile(fresh, '# 返回后更新');
    await page.locator('.recent-open').filter({ hasText: '工作日志' }).click();
    await heading('返回后更新').waitFor();
    await click('返回首页');
    await page.locator('.welcome-screen').waitFor();
    assert.deepEqual(errors, []);
    console.log('Passed bad first note, lazy folders, subpages, nested links, search, retry and 1,500-row navigation.');
  } catch (error) {
    const page = app?.windows()[0];
    if (shots && page) await page.screenshot({ path: path.join(shots, 'workspace-failure.png') }).catch(() => {});
    console.error((await page?.locator('body').innerText().catch(() => ''))?.slice(0, 650));
    throw error;
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 4 });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
