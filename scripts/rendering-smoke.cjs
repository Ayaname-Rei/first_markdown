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
  const timingOnly = Boolean(process.env.INKSPACE_BASELINE || process.env.INKSPACE_TIMINGS_ONLY);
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
    const fieldGuide = '# 溪谷手册\n\n详见现场记录[^实测]，采样面积为 $a^2$。\n\n'
      + '~~~mermaid\nflowchart LR\n A[定位] --> B[采样] --> C[记录]\n~~~\n\n'
      + '| 样地 | 水温 |\n| --- | --- |\n| 石滩 | 18 ℃ |\n| 栈道 | 16 ℃ |\n\n'
      + '- [x] 核验水温\n- [ ] 上传记录\n\n'
      + '观察水位，拍照记录。\n\n'.repeat(2100)
      + '## 地貌图\n\n![溪谷|320](山水.png)\n\n[^实测]: 六月野外实测记录。\n';
    if (!timingOnly) {
      await fs.writeFile(path.join(folder, '03 溪谷手册.md'), fieldGuide);
      await fs.copyFile(path.resolve(__dirname, '../src/assets/landscape.png'), path.join(folder, '山水.png'));
    }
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
    await page.locator('.file-main').filter({ hasText: '山野考察记录' }).first().click();
    await page.waitForSelector('.cm-content');
    await page.getByLabel('筛选标题').waitFor();
    await page.waitForTimeout(700);
    const shot = async (name) => {
      if (shotDir) {
        await fs.mkdir(shotDir, { recursive: true });
        await page.screenshot({ path: path.join(shotDir, name + '.png') });
      }
    };
    const timing = { blocks, bytes: Buffer.byteLength(original) };
    async function show(mode, selector) {
      const start = Date.now();
      await click(mode);
      await page.waitForSelector(selector + ' h1');
      const first = Date.now() - start;
      await page.waitForFunction(({ selector, blocks }) => {
        const article = document.querySelector(selector);
        if (article?.editor) return article.editor.state.doc.lastChild?.textContent.endsWith('样本全部完成复核。');
        return article && article.getAttribute('aria-busy') !== 'true' &&
          article.querySelectorAll('p').length >= blocks + 1;
      }, { selector, blocks });
      const all = Date.now() - start;
      const bold = await page.locator(selector).evaluate((article) => {
        if (!article.editor) return article.querySelectorAll('strong').length;
        let count = 0;
        article.editor.state.doc.descendants((node) => {
          if (node.isText && node.marks.some((mark) => mark.type.name === 'bold')) count++;
        });
        return count;
      });
      assert.equal(bold, blocks);
      const lastHeading = await page.locator(selector).evaluate((article) => {
        if (!article.editor) return Array.from(article.querySelectorAll('h2')).at(-1)?.textContent;
        let title;
        article.editor.state.doc.descendants((node) => {
          if (node.type.name === 'heading' && node.attrs.level === 2) title = node.textContent;
        });
        return title;
      });
      assert.equal(lastHeading, '考察结论');
      console.log(mode, { first, all });
      return { first, all };
    }
    async function scroll() {
      return page.evaluate(async () => {
        const pane = document.querySelector('.document-content');
        const times = [];
        let then = performance.now();
        for (let i = 0; i <= 24; i++) {
          pane.scrollTop = i * 320;
          await new Promise(requestAnimationFrame);
          const now = performance.now();
          times.push(Math.round(now - then));
          then = now;
        }
        pane.scrollTop = 0;
        times.sort((a,b) => a-b);
        return { median: times[12], p95: times[23] };
      });
    }
    timing.rich = await show('编辑', '.editor-content');
    const editable = page.locator('.editor-content');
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
    timing.input = { samples, median: [...samples].sort((a,b) => a-b)[4], saveMs, exact };
    console.log(timing.input);
    assert.ok(exact, 'content and CRLF must survive editing');
    await page.waitForTimeout(700);
    await page.keyboard.insertText('撤销测试');
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => !document.querySelector('.editor-content h1').textContent.includes('撤销测试'));
    timing.rich.scroll = await scroll();
    await page.waitForTimeout(400);
    if (!timingOnly) await shot('long-edit');
    timing.preview = await show('预览', '.markdown-preview');
    timing.preview.scroll = await scroll();
    console.log(JSON.stringify(timing));
    await page.getByLabel('筛选标题').fill('考察结论');
    await click('考察结论');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.markdown-preview p')).at(-1).getBoundingClientRect().top < innerHeight);
    await page.getByLabel('筛选标题').fill('');
    await page.keyboard.press('Control+f');
    await page.getByLabel('查找内容').fill('样本全部完成复核');
    await page.locator('.find-bar output').filter({ hasText: '1 / 1' }).waitFor();
    await shot('reading-end');
    await click('关闭查找');
    assert.ok(await fs.readFile(file, 'utf8') === actual, 'undo should preserve the exact saved note');
    if (!timingOnly) {
      const current = page.locator('.outline-entry [aria-current]');
      const progress = page.getByLabel('阅读进度', { exact: true });
      const nearEnd = () => page.waitForFunction(() => {
        const pane = document.querySelector('.document-content');
        return pane.scrollHeight - pane.clientHeight - pane.scrollTop < 20;
      }, null, { timeout: 5000 });
      await click('回到开头');
      await click('下一标题');
      await page.locator('.reading-title').filter({ hasText: '第 1 节' }).waitFor({ timeout: 5000 });
      await progress.press('Home');
      await page.keyboard.press('Control+f');
      await page.getByLabel('查找内容').fill('样本');
      const resultCount = page.locator('.find-bar output');
      await resultCount.filter({ hasText: '1 / ' + (blocks + 1) }).waitFor({ timeout: 5000 });
      await click('上一处');
      await resultCount.filter({ hasText: (blocks + 1) + ' / ' + (blocks + 1) }).waitFor();
      await page.waitForFunction(() => {
        const pane = document.querySelector('.document-content').getBoundingClientRect();
        const result = [...document.querySelectorAll('.markdown-preview p')].at(-1).getBoundingClientRect();
        return result.top >= pane.top && result.bottom <= pane.bottom;
      }, null, { timeout: 5000 });
      await click('关闭查找');
      await click('跳到末尾');
      await nearEnd();
      await current.filter({ hasText: '考察结论' }).waitFor({ timeout: 5000 });
      await shot('long-preview');
      await click('编辑');
      await editable.waitFor();
      await nearEnd();
      await editable.press('Control+Home');
      await page.keyboard.press('Control+Shift+z');
      await page.locator('.editor-content h1').filter({ hasText: '撤销测试' }).waitFor({ timeout: 5000 });
      await page.keyboard.press('Control+z');
      await editable.press('Control+End');
      await page.keyboard.insertText('刚输入的末段');
      await page.locator('.file-main').filter({ hasText: '01 索引' }).first().click();
      await page.locator('.editor-content h1').filter({ hasText: '索引' }).waitFor({ timeout: 10000 });
      assert.ok(await fs.readFile(file, 'utf8') === actual.trimEnd() + '刚输入的末段' + '\r\n',
        'the last rich-text transaction must be saved before navigation');
      console.log('Passed long-document navigation, search, cross-preview undo, and immediate switch.');
      await page.locator('.file-main').filter({ hasText: '03 溪谷手册' }).first().click();
      await page.waitForSelector('.cm-content');
      await click('预览');
      const preview = page.locator('.markdown-preview');
      await preview.locator('.preview-batch .diagram-output img').waitFor({ timeout: 12000 });
      await preview.locator('math').waitFor();
      assert.equal(await preview.locator('tbody tr').count(), 2);
      assert.equal(await preview.locator('input[type="checkbox"]').count(), 2);
      assert.equal(await preview.locator('.note-image img').count(), 0);
      await click('切换至深色');
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 680));
      assert.ok(await page.locator('.reading-bar').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await shot('guide-dark');
      await preview.locator('.footnote-ref a').click();
      await preview.locator('.note-image img').waitFor({ timeout: 10000 });
      await preview.locator('.markdown-footnotes a').click();
      await page.waitForFunction(() => document.querySelector('.document-content').scrollTop < 200);
      await click('编辑');
      await page.locator('.editor-content .diagram-output img').waitFor({ timeout: 10000 });
      await click('跳到末尾');
      await page.locator('.editor-content .note-image img').waitFor({ timeout: 10000 });
      await editable.press('Control+Home');
      await page.keyboard.press('End');
      await page.keyboard.insertText('校订');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').waitFor();
      const guide = await fs.readFile(path.join(folder, '03 溪谷手册.md'), 'utf8');
      assert.ok(guide === fieldGuide.replace('溪谷手册', '溪谷手册校订'), 'mixed Markdown must remain unchanged outside the title');
      console.log('Passed mixed Markdown, offscreen media, footnotes, and small dark window checks.');
    }
    assert.deepEqual(errors, []);
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
