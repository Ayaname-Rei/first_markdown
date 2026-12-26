// Test real saves and a full restart, using one disposable profile.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-features-'));
  const folder = path.join(temp, '项目笔记');
  const file = path.join(folder, '发布流程.md');
  const read = () => fs.readFile(file, 'utf8');
  const initial = '# 发布流程\n\n~~~js\n// 检查发布状态\nconst status = "ready";\nif (status === "ready") publish(3);\n~~~\n\n'
    + '~~~mermaid\nflowchart LR\n  A[初稿] --> B{审核通过？}\n  B -->|是| C[发布]\n  B -->|否| D[修订]\n~~~\n\n'
    + '![山水](./山水.png "封面")\n\n## 团队协作\n\n记录每次审核的结果。\n';
  const shotDir = process.env.INKSPACE_TEST_SCREENSHOTS;
  const errors = [];
  let app, page;
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const key = (keys) => page.keyboard.press(keys);
  const wait = (selector) => page.locator(selector).first().waitFor();
  const saved = () => wait('.save-indicator.saved');
  const shot = async (name) => {
    if (!shotDir) return;
    await page.waitForTimeout(280);
    await page.screenshot({ path: path.join(shotDir, name + '.png') });
  };
  async function open() {
    app = await electron.launch({
      executablePath: require('electron'),
      args: [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : []),
        '--user-data-dir=' + path.join(temp, 'profile'), path.resolve(__dirname, '..')],
    });
    page = await app.firstWindow();
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(12000);
    await wait('.welcome-screen');
    await app.evaluate(({ dialog, BrowserWindow }, folder) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1320, 840);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, folder);
    await click('打开文件夹');
    await wait('.editor-content h1');
  }
  const saveTo = async (file) => app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, file);
  try {
    await fs.mkdir(folder);
    await fs.writeFile(file, initial);
    await fs.copyFile(path.resolve(__dirname, '../src/assets/landscape.png'), path.join(folder, '山水.png'));
    await open();
    await wait('.editor-content pre .hljs-keyword');
    await wait('.diagram-widget img');
    assert.equal(await read(), initial);
    await click('编辑图表');
    await wait('.diagram-stage img');
    await shot('diagram');
    const input = page.getByLabel('Mermaid 源码');
    await input.fill('flowchart LR\n A[');
    await wait('.diagram-stage .diagram-error');
    assert.ok(await page.getByRole('button', { name: '更新图表' }).isDisabled());
    await input.fill('flowchart LR\n  A[撰写] --> B{审核通过？}\n  B -->|是| C[发布]\n  B -->|否| D[修订]');
    await wait('.diagram-stage img');
    await click('更新图表');
    await saved();
    const edited = await read();
    assert.equal(edited, initial.replace('A[初稿]', 'A[撰写]'));
    await page.locator('.editor-content .note-image img').click();
    await page.getByLabel('图片宽度').fill('480');
    await shot('image-size');
    await click('应用尺寸');
    await saved();
    assert.equal(await read(), edited.replace('![山水]', '![山水|480]'));
    await wait('.editor-content .note-image img[width="480"]');
    await page.locator('.editor-content .note-image img').click();
    await click('恢复原图');
    await click('应用尺寸');
    await saved();
    assert.equal(await read(), edited);
    await key('Control+z');
    await saved();
    assert.equal(await read(), edited.replace('![山水]', '![山水|480]'));
    await click('分栏');
    await wait('.cm-content .hljs-keyword');
    await wait('.markdown-preview .hljs-keyword');
    await wait('.markdown-preview .note-image img[width="480"]');
    await wait('.markdown-preview .diagram-output img');
    await page.locator('.cm-content').press('Control+Home');
    await page.locator('.markdown-preview').evaluate((el) => { el.scrollTop = 0; });
    await shot('split-view');
    await page.locator('.markdown-preview .diagram-output img').click();
    await wait('.media-viewer');
    await click('原始大小');
    await click('放大');
    await page.locator('.media-viewer footer span').getByText('125%').waitFor();
    await shot('diagram-zoom');
    await key('Escape');
    await wait('.markdown-preview .diagram-output img');
    await click('切换至深色');
    await shot('split-dark');
    const color = (selector) => page.locator(selector).first().evaluate((el) => {
      while (el.firstElementChild) el = el.firstElementChild;
      return getComputedStyle(el).color;
    });
    assert.notEqual(await color('.cm-content .hljs-keyword'), await color('.cm-content .hljs-string'));
    await click('切换至浅色');
    for (const ext of ['html', 'pdf']) {
      const target = path.join(temp, 'output.' + ext);
      await saveTo(target);
      await click('导出文档');
      await click(ext.toUpperCase() + ' (.' + ext + ')');
      await page.locator('.toast').filter({ hasText: '已导出 ' + ext.toUpperCase() }).waitFor();
      const bytes = await fs.readFile(target);
      if (ext === 'html') {
        const html = bytes.toString();
        assert.ok(html.includes('class="hljs-keyword"') && html.includes('data:image/svg+xml') && html.includes('width="480"'));
      } else {
        assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
        assert.ok(bytes.includes(Buffer.from('/Subtype /Image')), 'missing embedded image in PDF');
        if (shotDir) await fs.copyFile(target, path.join(shotDir, 'example.pdf'));
      }
    }
    await click('编辑');
    await page.locator('.editor-content').press('Control+End');
    await key('Enter');
    await key('Control+Alt+m');
    for (const example of ['状态图', '思维导图', '时序图']) {
      await click(example);
      await wait('.diagram-stage img');
    }
    await wait('.diagram-stage img');
    await page.locator('.diagram-dialog .primary').click();
    await saved();
    assert.ok((await read()).includes('sequenceDiagram'));
    await key('Control+,');
    await click('快捷键');
    await click('修改快捷键 专注写作');
    await key('Control+s');
    await page.locator('.binding-message').filter({ hasText: '已用于「保存」' }).waitFor();
    await shot('shortcut-conflict');
    await key('F9');
    await page.getByLabel('修改快捷键 专注写作').getByText('F9').waitFor();
    await shot('shortcuts');
    await click('关闭设置');
    await key('F8');
    assert.equal(await page.locator('.focus-mode').count(), 0);
    await key('F9');
    await wait('.focus-mode');
    await key('Escape');
    const latest = await read();
    await app.close();
    await open();
    await key('F9');
    await wait('.focus-mode');
    await key('Escape');
    await wait('.note-image img[width="480"]');
    await key('Control+Alt+h');
    await wait('.history-layout .compare-grid');
    const versions = page.locator('.history-layout nav button');
    assert.ok(await versions.count() >= 3);
    await versions.last().click();
    await page.locator('.compare-grid section + section pre').filter({ hasText: '初稿' }).waitFor();
    await shot('versions');
    const recovered = path.join(folder, '早期版本.md');
    await saveTo(recovered);
    await click('恢复为副本');
    await page.locator('.history-dialog').waitFor({ state: 'detached' });
    assert.equal(await fs.readFile(recovered, 'utf8'), initial);
    assert.equal(await read(), latest);
    await click('版本');
    await click('清除记录');
    await click('确认清除');
    await wait('.history-empty');
    await click('返回');
    await key('Control+,');
    await click('本地文件');
    await page.getByLabel('自动保留历史版本').uncheck();
    await click('关闭设置');
    await page.locator('.editor-content h1').click();
    await key('End');
    await page.keyboard.insertText('清单');
    await saved();
    await click('版本');
    await page.locator('.history-empty').filter({ hasText: '暂无历史版本' }).waitFor();
    await click('返回');
    await key('Control+,');
    await click('快捷键');
    await page.getByLabel('搜索快捷键').fill('专注');
    await click('重置快捷键 专注写作');
    await page.getByLabel('修改快捷键 专注写作').getByText('F8').waitFor();
    await click('关闭设置');
    await key('F8');
    await wait('.focus-mode');
    await key('Escape');

    // A nested Markdown example must survive a structural edit in rich mode.
    const example = '````md\n```js\nconst a = 1;\n```\n````';
    const fixture = '# 语法示例\n\n' + example + '\n\n~~~mermaid\nflowchart LR\nA[\n~~~\n\n结尾\n';
    await fs.writeFile(path.join(folder, '代码示例.md'), fixture);
    await click('刷新文件夹');
    await page.locator('.file-main').filter({ hasText: '代码示例' }).first().click();
    await wait('.editor-content .diagram-error');
    await page.locator('.editor-content').press('Control+End');
    await key('Enter');
    await page.keyboard.insertText('补充');
    await saved();
    const actual = await fs.readFile(path.join(folder, '代码示例.md'), 'utf8');
    assert.ok(actual.includes(example) && actual.includes('补充'), actual);
    await click('预览');
    await wait('.markdown-preview .diagram-error');
    await wait('.markdown-preview code.language-mermaid');
    assert.deepEqual(errors, []);
    console.log('Passed diagram, highlighting, image sizing, HTML/PDF, shortcuts and persistent history checks.');
  } catch (error) {
    console.error(errors, await page?.locator('.diagram-error, .toast').allTextContents().catch(() => []));
    await shot('feature-failure').catch(() => {});
    throw error;
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
