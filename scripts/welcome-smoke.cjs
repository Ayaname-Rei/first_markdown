// Run after npm run build. All documents and picker results use a temporary workspace.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function run() {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-home-')));
  const profile = path.join(temp, 'profile');
  const folders = ['旅行', '阅读'].map(name => path.join(temp, name, '笔记'));
  const files = folders.map(folder => path.join(folder, '清单.md'));
  const notes = ['# 行李清单', '# 书单'];
  let app;
  try {
    for (const [i, folder] of folders.entries()) {
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(files[i], notes[i]);
    }
    const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
    app = await electron.launch({
      executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + profile, path.resolve(__dirname, '..')],
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const press = key => page.keyboard.press(key);
    const home = page.locator('.welcome-screen');
    const cannotReopen = file => assert.rejects(
      page.evaluate(value => window.inkspace.openRecentFile(value), file), /请重新选择此文件/,
    );
    const focus = () => page.locator('.recent-open:focus').getAttribute('title');
    const back = async title => {
      await page.locator('.editor-content').getByText(title, { exact: true }).waitFor();
      await page.locator('.home-link').click();
      await home.waitFor();
    };

    await home.waitFor();
    assert.equal(await page.locator('.recent-vaults').count(), 0);
    await app.evaluate(({ dialog, BrowserWindow }, paths) => {
      BrowserWindow.getAllWindows()[0].setContentSize(980, 680);
      dialog.showOpenDialog = async () => paths.length
        ? { canceled: false, filePaths: [paths.shift()] }
        : { canceled: true, filePaths: [] };
    }, [folders[0], ...files]);

    await button('打开文件夹').click();
    await back('行李清单');
    await button('打开文件').click();
    await back('行李清单');
    await button('打开文件').click();
    await page.locator('.editor-content').getByText('书单', { exact: true }).waitFor();
    await button('收起侧栏').click();
    await button('返回首页').click();
    await home.waitFor();
    const entries = page.locator('.recent-open');
    assert.deepEqual(await entries.locator('strong').allTextContents(), ['清单.md', '清单.md']);
    assert.deepEqual(await entries.locator('small').allTextContents(), folders.map(p => p + path.sep).reverse());
    assert.ok(await home.evaluate(n => n.scrollWidth <= n.clientWidth && n.scrollHeight <= n.clientHeight));

    // Reopening a shortcut must read the latest content without showing the picker.
    await fs.writeFile(files[0], '# 新的行李清单');
    await entries.first().focus();
    await press('End');
    assert.equal(await focus(), files[0]);
    await press('ArrowDown');
    assert.equal(await focus(), files[1]);
    await press('ArrowUp');
    assert.equal(await focus(), files[0]);
    await press('Enter');
    await page.locator('.editor-content h1').filter({ hasText: '新的行李清单' }).waitFor();
    await button('展开侧栏').click();
    await press('Control+F4');
    await home.waitFor();
    assert.equal(await entries.first().getAttribute('title'), files[0]);

    // Recent paths are picker grants. A general preference write cannot inject new ones.
    const unknown = path.join(temp, '未选择.md');
    await fs.writeFile(unknown, '# 未选择');
    const saved = await page.evaluate(([file, root]) => window.inkspace.savePreferences({
      recentFiles: [file], recentVaults: [root],
    }), [unknown, temp]);
    assert.deepEqual(saved.recentFiles, [files[0], files[1]]);
    assert.deepEqual(saved.recentVaults, [folders[0]]);
    await cannotReopen(unknown);
    await assert.rejects(page.evaluate(file => window.inkspace.rememberDocument(file), unknown), /请先选择此文件/);

    await page.reload();
    await home.waitFor();
    assert.deepEqual(await entries.evaluateAll(items => items.map(item => item.title)), files);
    const moved = path.join(temp, '移走的清单.md');
    await fs.rename(files[1], moved);
    await entries.last().click();
    await page.locator('.toast').filter({ hasText: '找不到此文档' }).waitFor();
    assert.deepEqual(await entries.evaluateAll(items => items.map(item => item.title)), files);
    await fs.rename(moved, files[1]);

    await button('文件夹').click();
    await press('ArrowDown');
    assert.equal(await focus(), folders[0]);
    await press('Enter');
    await back('新的行李清单');
    await button('文件夹').click();
    await button('从最近记录移除 ' + folders[0]).click();
    await button('文件夹').waitFor({ state: 'detached' });

    await entries.last().focus();
    await press('Home');
    await press('Tab');
    await press('Enter');
    await button('从最近记录移除 ' + files[0]).waitFor({ state: 'detached' });
    assert.equal(await focus(), files[1]);
    await cannotReopen(files[0]);
    await button('从最近记录移除 ' + files[1]).click();
    await page.locator('.recent-vaults').waitFor({ state: 'detached' });
    assert.equal(await button('打开文件').evaluate(n => document.activeElement === n), true);
    const preferences = await page.evaluate(() => window.inkspace.getPreferences());
    assert.deepEqual(preferences.recentFiles, []);
    assert.deepEqual(preferences.recentVaults, []);
    await cannotReopen(files[1]);
    assert.equal(await fs.readFile(files[0], 'utf8'), '# 新的行李清单');
    assert.equal(await fs.readFile(files[1], 'utf8'), notes[1]);
    assert.deepEqual(errors, []);
    console.log('Passed home screen, recent files and folders, keyboard and removal checks.');
  } finally {
    await app?.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
