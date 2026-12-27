// Run with npm run test:ui. All native file operations target this test's temporary workspace.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-ui-'));
  const folder = path.join(temp, '笔记');
  const file = path.join(folder, '文稿.md');
  const original = '# 阅读计划\r\n\r\n**春风**和[春风](https://example.com) 🌿\r\n';
  let app;
  try {
    await fs.mkdir(folder);
    await fs.writeFile(file, original);
    const longText = '# 开头\n\n' + '山间有雾。\n\n'.repeat(180) + '## 文稿末尾\n\n最后一行。';
    await fs.writeFile(path.join(folder, '长文.md'), longText);
    const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
    app = await electron.launch({
      executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + path.join(temp, 'profile'), path.resolve(__dirname, '..')],
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(15000);
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
    const key = (keys) => page.keyboard.press(keys);
    const editor = page.locator('.editor-content');
    const query = page.getByLabel('查找内容');
    const source = page.getByLabel('Markdown 源码');
    const saved = () => page.locator('.save-indicator.saved').waitFor();
    await page.waitForSelector('.welcome-screen');
    await app.evaluate(({ dialog, BrowserWindow }, testFolder) => {
      BrowserWindow.getAllWindows()[0].setContentSize(980, 680);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [testFolder] });
    }, folder);
    await click('打开文件夹');
    // Opening a folder automatically selects its first file, which depends on locale.
    await editor.locator('h1').waitFor();
    if (await editor.locator('h1').textContent() !== '阅读计划') {
      await page.locator('.file-main').filter({ hasText: '文稿' }).click();
    }
    await editor.locator('strong').waitFor();
    await editor.locator('h1').click();
    const style = page.getByLabel('段落样式');
    await style.selectOption('2');
    await editor.locator('h2').filter({ hasText: '阅读计划' }).waitFor();
    await style.selectOption('1');
    await editor.locator('h1').waitFor();
    await click('更多格式');
    const more = page.locator('.format-extras');
    await more.waitFor();
    const menu = await more.boundingBox();
    const toolbar = await page.locator('.editor-toolbar').boundingBox();
    assert.ok(menu.y > toolbar.y && menu.x >= 0 && menu.x + menu.width <= 980);
    await key('Escape');
    await more.waitFor({ state: 'hidden' });
    await saved();

    await key('Control+h');
    await query.fill('春风');
    await page.getByLabel('替换内容').fill('春风里');
    await click('替换');
    await key('Escape');
    await key('Control+z');
    assert.equal(await editor.locator('strong').innerText(), '春风');

    await key('Control+h');
    await query.fill('春风');
    await page.getByLabel('替换内容').fill('晨光');
    await click('全部替换');
    await click('确认替换 2 处');
    await key('Escape');
    await saved();
    assert.equal(await editor.locator('strong').innerText(), '晨光');
    assert.equal(await editor.locator('a').getAttribute('href'), 'https://example.com');
    assert.equal(await fs.readFile(file, 'utf8'), original.replaceAll('春风', '晨光'));
    await key('Control+z');
    await saved();
    assert.equal(await fs.readFile(file, 'utf8'), original);

    await key('F8');
    await page.locator('.focus-mode').waitFor();
    assert.equal(await page.locator('.vault-panel').isVisible(), false);
    await key('Escape');
    await editor.press('Control+End');
    await key('Enter');
    await click('插入表格');
    await page.getByLabel('行数').fill('4');
    await click('插入');
    await editor.locator('th').first().waitFor();
    // TipTap returns focus to the editor on the frame after the dialog closes.
    await page.locator('.editor-content:focus').waitFor();
    assert.equal(await editor.locator('table .live-math-node').count(), 0);
    await page.keyboard.insertText('书目');
    await key('Tab');
    await page.keyboard.insertText('页码');
    await click('右对齐');
    await click('加列');
    await click('加行');
    assert.equal(await editor.locator('th').count(), 4);
    assert.equal(await editor.locator('tr').count(), 5);
    await click('预览');
    await page.locator('.markdown-preview th').filter({ hasText: '书目' }).waitFor();
    await key('Control+f');
    await query.fill('页码');
    await page.locator('.find-bar output').getByText('1 / 1').waitFor();
    await key('Escape');
    await saved();

    await click('分栏');
    await source.waitFor();
    await key('Control+h');
    await query.fill('书目');
    await page.getByLabel('替换内容').fill('书名');
    await click('替换');
    await key('Escape');
    await page.locator('.markdown-preview th').filter({ hasText: '书名' }).waitFor();
    await click('源码');
    await source.press('Control+z');
    await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent.includes('书目'));
    await saved();
    assert.ok((await fs.readFile(file, 'utf8')).includes('书目'));

    await click('分栏');
    await page.locator('.file-main').filter({ hasText: '长文' }).click();
    await page.locator('.markdown-preview h2').getByText('文稿末尾').waitFor();
    const panes = ['.cm-scroller', '.mode-split .markdown-preview'];
    await page.locator(panes[1]).evaluate((node) => { node.scrollTop = 2000; });
    await page.waitForFunction((selector) => document.querySelector(selector).scrollTop > 500, panes[0]);
    await click('同步滚动');
    await page.locator(panes[0]).evaluate((node) => { node.scrollTop = 0; });
    await page.waitForFunction((selector) => document.querySelector(selector).scrollTop === 0, panes[0]);
    assert.ok(await page.locator(panes[1]).evaluate((node) => node.scrollTop > 500));
    await click('文稿末尾');
    await page.waitForFunction((selectors) => selectors.every((selector) => {
      const node = document.querySelector(selector);
      return node.scrollHeight - node.scrollTop - node.clientHeight < 60;
    }), panes);
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    // More results than fit in the picker. Keyboard wrap, scrolling, and
    // filtering must target the actual file rather than the mounted row.
    const extra = Array.from({ length: 125 }, (_, i) => '样本' + String(i).padStart(3, '0'));
    await Promise.all(extra.map(name => fs.writeFile(path.join(folder, name + '.md'), '# ' + name)));
    await click('刷新文件夹');
    await page.waitForFunction(() => document.querySelector('.tree-scroll').scrollHeight > 125 * 38);
    const tree = page.locator('.tree-scroll');
    await tree.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.locator('.file-main').filter({ hasText: '样本124' }).waitFor();
    assert.ok(await tree.locator('.tree-row').count() < 60);
    await key('Control+Shift+f');
    const picker = page.getByRole('combobox', { name: '搜索文件名或路径' });
    await picker.fill('样本');
    const listbox = page.getByRole('listbox', { name: '搜索文件' });
    await listbox.locator('[aria-setsize="125"]').first().waitFor();
    assert.ok(await listbox.getByRole('option').count() <= 20);
    await key('ArrowUp');
    await listbox.locator('[aria-selected="true"][aria-posinset="125"]').waitFor();
    await key('ArrowDown');
    await listbox.locator('[aria-selected="true"][aria-posinset="1"]').waitFor();
    await listbox.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await listbox.getByText('样本124', { exact: true }).waitFor();
    await picker.fill('样本073');
    await key('Enter');
    await page.locator('.document-crumb > button').filter({ hasText: '样本073.md' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Passed Electron editing, search, undo, focus mode, table, preview and split navigation checks.');
  } finally {
    await app?.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
