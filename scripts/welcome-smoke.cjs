// Run after npm run build. All documents and picker results use a temporary workspace.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

// A direct launch must not build the welcome screen behind the note.
// A failed path should fall back to an actionable home with a visible error.
async function checkLaunch(temp, flags, file, missing) {
  const profile = path.join(temp, missing ? 'missing' : 'direct');
  await fs.mkdir(profile);
  await fs.writeFile(path.join(profile, 'preferences.json'), JSON.stringify({ theme: 'dark', fastOpen: false }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [...flags, '--user-data-dir=' + profile, path.resolve(__dirname, '..'), file],
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    if (missing) {
      await page.locator('.toast').filter({ hasText: path.basename(file) }).waitFor();
      await page.locator('.welcome-screen').waitFor();
      assert.equal(await page.evaluate(() => performance.getEntriesByName('inkspace-editor-ready').length), 0);
      if (process.env.INKSPACE_TEST_SCREENSHOTS) await page.screenshot({
        path: path.join(process.env.INKSPACE_TEST_SCREENSHOTS, 'launch-error.png') });
    } else {
      await page.locator('.editor-content h1').filter({ hasText: '行李清单' }).waitFor();
      assert.ok(page.url().endsWith('/document.html'));
      assert.equal(await page.locator('link[rel=modulepreload][href*="editor-runtime"]').count(), 1);
      const resources = await page.evaluate(() => performance.getEntriesByType('resource').map(item => item.name));
      assert.ok(!resources.some(url => url.includes('/landscape-')), 'direct launch loaded the welcome artwork');
      // The prefetched bytes are one-shot. A subsequent read must still
      // go through the main process and see new content on disk.
      const original = await fs.readFile(file, 'utf8');
      try {
        await fs.writeFile(file, original + '\n\n外部更新');
        const fresh = await page.evaluate(([root, name]) => window.inkspace.readDocument(root, name),
          [path.dirname(file), path.basename(file)]);
        assert.equal(fresh.content, original + '\n\n外部更新');
      } finally {
        await fs.writeFile(file, original);
      }
      await page.keyboard.press('Control+F4');
      await page.locator('.welcome-screen').waitFor();
    }
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    assert.equal(await page.locator('.launch-note').count(), 0);
    const prefs = await page.evaluate(() => window.inkspace.getPreferences());
    assert.deepEqual(prefs.recentFiles, missing ? [] : [await fs.realpath(file)]);
  } finally {
    await app.close();
  }
}

async function run() {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-home-')));
  const profile = path.join(temp, 'profile');
  const folders = ['旅行', '阅读'].map(name => path.join(temp, '沿途记录'.repeat(9), name, '笔记'));
  const files = folders.map(folder => path.join(folder, '清单.md'));
  const notes = ['# 行李清单', '# 书单'];
  let app;
  try {
    for (const [i, folder] of folders.entries()) {
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(files[i], notes[i]);
    }
    const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
    await checkLaunch(temp, flags, files[0], false);
    await checkLaunch(temp, flags, path.join(temp, '已移动的文档.md'), true);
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
      await button('返回首页').click();
      await home.waitFor();
    };

    await home.waitFor();
    // Fast-open mode can add a preload link dynamically when idle. Only
    // the static entry determines whether a fresh home is forced to fetch it.
    assert.ok(page.url().endsWith('/index.html'));
    const entry = await fs.readFile(path.join(__dirname, '..', 'dist', 'index.html'), 'utf8');
    assert.ok(!entry.includes('editor-runtime'));
    const fonts = await page.evaluate(async () => {
      const faces = await document.fonts.load('650 24px "Inkspace Wordmark"', 'Inkspace');
      return { wordmark: faces.some(face => face.status === 'loaded'),
        failed: [...document.fonts].filter(face => face.status === 'error').map(face => face.family) };
    });
    assert.deepEqual(fonts, { wordmark: true, failed: [] });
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

    const shotDir = process.env.INKSPACE_TEST_SCREENSHOTS;
    const shot = async name => {
      if (shotDir) await page.screenshot({ path: path.join(shotDir, name + '.png') });
    };
    await shot('home-recents');
    const query = page.getByLabel('搜索最近记录', { exact: true });
    await press('Control+Shift+f');
    assert.ok(await query.evaluate(n => n === document.activeElement));
    await query.fill('不存在的记录');
    await page.locator('.recent-empty').waitFor();
    await press('ArrowDown');
    await press('Enter');
    await query.fill('旅行/笔记');
    assert.equal(await entries.count(), 2);
    assert.deepEqual(await entries.first().locator('small mark').allTextContents(), ['旅行' + path.sep + '笔记']);
    assert.deepEqual(await entries.last().locator('small mark').allTextContents(), ['旅行' + path.sep]);
    assert.deepEqual(await entries.last().locator('strong mark').allTextContents(), ['笔记']);
    await shot('home-filter');
    await press('ArrowUp');
    assert.equal(await focus(), folders[0]);
    await press('Escape');
    assert.equal(await query.inputValue(), '');
    assert.equal(await entries.locator('mark').count(), 0);
    await query.fill('inkspace-home-');
    assert.ok(await entries.first().locator('small mark').evaluate(mark => {
      const row = mark.closest('small').getBoundingClientRect();
      const rect = mark.getBoundingClientRect();
      return rect.width > 0 && rect.left >= row.left - 1 && rect.right <= row.right + 1;
    }), 'a matching ancestor should stay visible on long paths');
    await query.fill('阅读 清单.MD');
    assert.equal(await entries.count(), 1);
    assert.deepEqual(await entries.locator('small mark').allTextContents(), ['阅读']);
    assert.deepEqual(await entries.locator('strong mark').allTextContents(), ['清单.md']);
    await press('Enter');
    await back('书单');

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
    // A medium document should open directly in a windowed rich view.
    const medium = path.join(temp, '阶段记录.md');
    const text = '# 阶段记录\r\n\r\n' + Array.from({ length: 72 }, (_, i) =>
      '## 章节 ' + i + '\r\n\r\n第 ' + i + ' 份报告。\r\n\r\n- [ ] 复核报告\r\n\r\n').join('') + '结束。\r\n';
    await fs.writeFile(medium, text);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, medium);
    await button('打开文件').click();
    const editor = page.locator('.editor-content');
    await editor.locator('.page-spacer').first().waitFor({ state: 'attached' });
    assert.ok(await editor.locator('h2').count() < 36);
    const task = editor.getByRole('checkbox', { name: '复核报告', exact: true }).first();
    await task.waitFor();
    assert.equal(await task.isChecked(), false);
    const middle = editor.locator('h2').filter({ hasText: '章节 42' });
    assert.equal(await middle.count(), 0);
    await button('章节 42').click();
    await middle.click();
    await press('End');
    await page.keyboard.insertText(' 修订');
    await press('Control+s');
    await page.locator('.save-indicator.saved').waitFor();
    assert.ok(await fs.readFile(medium, 'utf8') === text.replace('章节 42', '章节 42 修订'));
    await press('Control+End');
    await editor.getByText('结束。', { exact: true }).waitFor();
    await press('Control+z');
    await press('Control+F4');
    await home.waitFor();
    assert.ok(await fs.readFile(medium, 'utf8') === text);

    // A portrait viewport can span several pages of short paragraphs.
    // Check the entire visible area, not just the line at its centre.
    const short = '# 速记\n\n' + Array.from({ length: 150 }, (_, i) => '第 ' + i + ' 段').join('\n\n');
    await fs.writeFile(medium, short);
    await button('打开文件').click();
    await editor.locator('h1').filter({ hasText: '速记' }).waitFor();
    const blank = await page.evaluate(async () => {
      const viewport = document.querySelector('.document-content');
      // Use CSS so this also covers runners with a small virtual screen.
      viewport.style.flex = 'none';
      viewport.style.height = '1800px';
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      await document.fonts.ready;
      const gaps = [];
      for (const step of [0, .4, .8, 1.2, 1.6, 2, 2.4, 0]) {
        viewport.scrollTop = step * viewport.clientHeight;
        await frame(); await frame(); await frame();
        const bounds = viewport.getBoundingClientRect();
        for (const spacer of viewport.querySelectorAll('.page-spacer')) {
          const box = spacer.getBoundingClientRect();
          if (box.bottom > bounds.top + 2 && box.top < bounds.bottom - 2) gaps.push(step);
        }
      }
      return gaps;
    });
    assert.deepEqual(blank, [], 'unrendered pages in a tall viewport');
    await press('Control+F4');
    await home.waitFor();
    assert.ok(await fs.readFile(medium, 'utf8') === short);
    assert.deepEqual(errors, []);
    console.log('Passed home screen, recent search, keyboard, removal, paged editing and undo checks.');
  } finally {
    await app?.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
