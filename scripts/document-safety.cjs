// Exercise the same public editing paths as a user in a throwaway workspace.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const samples = {
  '01 写作计划': '# 春日行记\n\n带上相机，沿着溪流出发。\n\n## 准备工作\n\n检查电池和储存卡。\n\n## 路线安排\n\n先去溪谷，再去山顶。\n',
  '02 图片': '# 图片\n\n![山间的雾](./images/plot.png)\n\n图后文字\n',
  '03 文档属性': '---\r\ntitle: 例子\r\ntags:\r\n  - 写作\r\n  - 读书\r\n---\r\n\r\n# 文档属性\r\n\r\n这是列表。\r\n',
  '04 脚注': '# 脚注\n\n这是脚注[^1]。\n\n[^1]: 小注释\n',
  '05 注释': '# 注释\n\n<!-- 周一请更新链接 -->\n\n[参考资料][ref]\n\n[ref]: https://example.org/data "资料来源"\n',
  '06 提示框': '# 提示框\n\n> [!INFO] 备注\n> 内容\n\n[[01 写作计划]]\n',
  '07 语法示例': '# 语法示例\n\n行内 \x60$x$\x60 和 \x60[[A]]\x60\n\n~~~md\n> [!NOTE] 示例\n> 正文\n\n[^1]: 定义\n~~~\n\n> [!TIP] 笔记\n> 公式 $x^2$\n',
  '08 路线笔记': '# 路线笔记\n\n参阅 [[01 写作计划|春日行记]]，注释[^1]。\n\n' + '沿溪而行。\n\n'.repeat(80) + '## 尾部\n\n[^1]: 注释内容。\n',
};

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-docs-'));
  const folder = path.join(temp, '旅行笔记');
  const target = (name) => path.join(folder, name + '.md');
  const read = (name) => fs.readFile(target(name), 'utf8');
  const shotDir = process.env.INKSPACE_TEST_SCREENSHOTS;
  let app;
  try {
    await fs.mkdir(folder);
    for (const [name, text] of Object.entries(samples)) await fs.writeFile(target(name), text);
    app = await electron.launch({
      executablePath: require('electron'),
      args: [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : []),
        '--user-data-dir=' + path.join(temp, 'profile'), path.resolve(__dirname, '..')],
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(9000);
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
    const key = (keys) => page.keyboard.press(keys);
    const editor = page.locator('.editor-content');
    const preview = page.locator('.markdown-preview');
    const source = page.getByLabel('Markdown 源码');
    const saved = () => page.locator('.save-indicator.saved').waitFor();
    const open = async (name) => {
      await page.locator('.file-main').filter({ hasText: name }).first().click();
      await page.locator('.document-crumb button').filter({ hasText: name }).waitFor();
    };
    const shot = async (name) => {
      if (!shotDir) return;
      await page.waitForTimeout(270);
      await page.screenshot({ path: path.join(shotDir, name + '.png') });
    };
    await page.waitForSelector('.welcome-screen');
    await app.evaluate(({ dialog, BrowserWindow }, folder) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1320, 840);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, folder);
    await click('打开文件夹');
    await editor.locator('h1').filter({ hasText: '春日行记' }).waitFor();
    await click('折叠 春日行记');
    assert.equal(await page.locator('.outline-entry').count(), 1);
    await page.getByLabel('筛选标题').fill('准备');
    await page.locator('.outline-entry').filter({ hasText: '准备工作' }).waitFor();
    await click('清空标题筛选');
    await click('展开 春日行记');

    for (const [name, text] of Object.entries(samples).slice(1, 6)) {
      await open(name);
      await editor.evaluate((node) => node.editor.state.doc.check());
      await editor.locator('h1').click();
      await key('End');
      await page.keyboard.insertText('改');
      await saved();
      assert.equal(await read(name), text.replace(/# [^\r\n]+/, '$&改'), name);
      await key('Control+z');
      await saved();
      assert.equal(await read(name), text, name + ' undo');
    }
    await open('07 语法示例');
    await click('预览');
    await preview.locator('pre').waitFor();
    assert.deepEqual(await preview.locator('p code').allTextContents(), ['$x$', '[[A]]']);
    assert.equal(await preview.locator('pre code').textContent(), '> [!NOTE] 示例\n> 正文\n\n[^1]: 定义\n');
    assert.equal(await preview.locator('.callout-tip math').count(), 1);
    await open('08 路线笔记');
    await preview.locator('.footnote-ref a').click();
    const scrollY = () => page.locator('.document-content').evaluate((el) => el.scrollTop);
    assert.ok(await scrollY() > 500);
    await preview.locator('.markdown-footnotes a').click();
    assert.ok(await scrollY() < 200);
    await click('尾部');
    await click('编辑');
    await page.waitForFunction(() => document.querySelector('.document-content').scrollTop > 500);
    await click('预览');
    await page.waitForFunction(() => document.querySelector('.document-content').scrollTop > 500);
    await key('Control+f');
    await page.getByLabel('查找内容').fill('注释');
    await click('分栏');
    await source.waitFor();
    assert.equal(await page.getByLabel('查找内容').inputValue(), '注释');
    await key('Escape');
    await preview.locator('.wiki-link').click();
    await preview.locator('h1').filter({ hasText: '春日行记' }).waitFor();
    await click('固定标签 01 写作计划.md');
    for (const name of Object.keys(samples).slice(1, 6)) await click('关闭标签 ' + name + '.md');
    await click('编辑');
    await editor.locator('p').first().click();
    await key('Home');
    await key('Shift+End');
    await page.locator('.selection-tools').waitFor();
    await shot('selection');
    await click('选区加粗');
    await editor.locator('strong').waitFor();
    await saved();
    await click('版本');
    await page.locator('.revision-dialog').waitFor();
    await shot('history');
    await click('返回');
    await click('新建文档');
    await page.getByLabel('文档名称').fill('旅行分享会');
    await click('会议纪要');
    await shot('template');
    await click('创建');
    await editor.locator('h2').filter({ hasText: '会议结论' }).waitFor();
    await editor.locator('h2').first().click();
    await key('End');
    await key('Enter');
    await page.getByLabel('选择图片').setInputFiles(path.resolve(__dirname, '../build/icon.png'));
    await editor.locator('.note-image img').waitFor();
    assert.ok(await editor.locator('.note-image img').first().evaluate(img => img.src.startsWith('data:image/png;base64,')));
    await saved();
    assert.ok((await read('旅行分享会')).includes('![icon](.inkspace-images/'));
    await click('预览');
    await preview.locator('.note-image img').waitFor();
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, path.join(temp, 'output.html'));
    await click('导出文档');
    await click('HTML (.html)');
    await page.locator('.export-menu').waitFor({ state: 'detached' });
    assert.match(await fs.readFile(path.join(temp, 'output.html'), 'utf8'), /<img src="data:image\/png;base64,/);
    await click('切换至深色');
    await click('分栏');
    await preview.locator('.note-image img').waitFor();
    await page.locator('.toast').waitFor({ state: 'detached' });
    await shot('image-dark');
    await click('切换至浅色');
    await click('编辑');
    await editor.locator('.note-image img').waitFor();
    const testImage = await fs.readFile(path.resolve(__dirname, '../build/icon.png'), 'base64');
    for (const [index, eventType] of ['paste', 'drop'].entries()) {
      await editor.press('Control+End');
      await editor.evaluate((el, { image, type }) => {
        const data = new DataTransfer();
        const bytes = Uint8Array.from(atob(image), (ch) => ch.charCodeAt(0));
        data.items.add(new File([bytes], type + '.png', { type: 'image/png' }));
        const options = { bubbles: true, cancelable: true };
        const event = type === 'paste' ? new ClipboardEvent('paste', { ...options, clipboardData: data })
          : new DragEvent('drop', { ...options, dataTransfer: data, clientX: 540, clientY: 380 });
        el.dispatchEvent(event);
      }, { image: testImage, type: eventType });
      await editor.locator('.note-image img').nth(index + 1).waitFor();
      await saved();
      assert.ok((await read('旅行分享会')).includes('![' + eventType + '](.inkspace-images/'));
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 680));
    await click('关闭标签 旅行分享会.md');
    await page.locator('.doc-tab[aria-current]').filter({ hasText: '08 路线笔记' }).waitFor();
    await key('Control+Tab');
    await page.locator('.doc-tab[aria-current]').filter({ hasText: '01 写作计划' }).waitFor();
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await shot('small');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1320, 840));
    await fs.mkdir(path.join(folder, '第二卷'));
    await fs.writeFile(path.join(folder, '第二卷', '01 写作计划.md'), '# 同名文章\n');
    await click('刷新文件夹');
    await page.locator('.folder-row,.folder-main,.tree-main').filter({ hasText: '第二卷' }).first().waitFor();
    await open('08 路线笔记');
    await click('预览');
    await preview.locator('.wiki-link').click();
    await page.getByRole('dialog', { name: '选择同名页面' }).waitFor();
    await page.getByRole('option').filter({ hasText: '第二卷' }).click();
    await preview.locator('h1').filter({ hasText: '同名文章' }).waitFor();
    await key('Control+Shift+f');
    await click('全文');
    await page.getByLabel('搜索工作区全文').fill('溪');
    await page.getByRole('option').filter({ hasText: '路线笔记' }).waitFor();
    await shot('fulltext');
    await page.getByRole('option').filter({ hasText: '路线笔记' }).click();
    await source.waitFor();
    await page.locator('.cm-content .find-current').waitFor();
    await key('Escape');
    await click('分栏');

    const name = '08 路线笔记';
    const disk = samples[name].replace('沿溪而行。', '沿溪而行，傍晚返回山庄。');
    await fs.writeFile(target(name), disk);
    await source.press('Control+Home');
    await key('End');
    await page.keyboard.insertText(' · 初稿');
    await page.getByRole('dialog', { name: '文件已在其他位置修改' }).waitFor();
    assert.equal(await read(name), disk);
    await shot('conflict');
    await click('继续编辑');
    await page.locator('.conflict-strip').waitFor();
    const destination = await page.getByRole('button', { name: '后退', exact: true }).getAttribute('title');
    await key('Alt+ArrowLeft');
    await page.getByRole('dialog', { name: '文件已在其他位置修改' }).waitFor();
    await click('继续编辑');
    assert.equal(await page.getByRole('button', { name: '后退', exact: true }).getAttribute('title'), destination);
    assert.match(await page.locator('.document-crumb > button').textContent(), /08 路线笔记/);
    assert.equal(await read(name), disk);
    await click('查看差异');
    await click('重新载入');
    await click('确认放弃草稿');
    await page.locator('.revision-dialog').waitFor({ state: 'detached' });
    await preview.getByText('沿溪而行，傍晚返回山庄。').waitFor();
    await fs.appendFile(target(name), '\n来自另一台设备\n');
    await source.press('Control+Home');
    await key('End');
    await page.keyboard.insertText(' · 副本');
    await page.locator('.revision-dialog').waitFor();
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, target(name));
    await click('另存副本');
    await page.locator('.revision-dialog [role="alert"]').filter({ hasText: '副本不能覆盖已有文件' }).waitFor();
    assert.equal(await read(name), disk + '\n来自另一台设备\n');
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, target('恢复'));
    await click('另存副本');
    await page.locator('.document-crumb button').filter({ hasText: '恢复.md' }).waitFor();
    assert.equal(await read('恢复'), disk.replace('# 路线笔记', '# 路线笔记 · 副本'));
    assert.equal(await read(name), disk + '\n来自另一台设备\n');
    await page.locator('.home-link').click();
    await page.locator('.welcome-screen').waitFor();
    const encoded = '\uFEFF<!-- inkspace:view {"textSize":"large"} -->\r\n# 归档\r\n\r\n复核\r\n';
    await fs.writeFile(target('编码'), encoded);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, target('编码'));
    await click('打开文件');
    // The previous document was in split mode, retained for ordinary notes.
    await click('编辑');
    const heading = editor.locator('h1').filter({ hasText: '归档' });
    await heading.click();
    await key('End');
    await page.keyboard.insertText('完成');
    await key('Control+s');
    await saved();
    const updated = encoded.replace('归档', '归档完成');
    assert.equal(await read('编码'), updated);
    await fs.rename(target('编码'), target('移走的文件'));
    await key('End');
    await page.keyboard.insertText('！');
    await key('Control+s');
    await page.getByRole('dialog', { name: '无法读取原文件' }).waitFor();
    assert.ok(await page.getByRole('button', { name: '重新载入' }).isDisabled());
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, target('新副本'));
    await click('另存副本');
    await page.locator('.revision-dialog').waitFor({ state: 'detached' });
    assert.equal(await read('新副本'), updated.replace('完成', '完成！'));
    assert.equal(await read('移走的文件'), updated);
    await assert.rejects(fs.stat(target('编码')), {code:'ENOENT'});
    assert.deepEqual(errors, []);
    console.log('Passed document fidelity, preview, navigation, tabs, workspace search, recovery and conflict checks.');
  } catch (error) {
    if (shotDir && app?.windows()[0]) await app.windows()[0].screenshot({ path: path.join(shotDir, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    // A failed assertion during a conflict must not hang in the normal close guard.
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}
run().catch((err) => { console.error(err); process.exitCode = 1; });
