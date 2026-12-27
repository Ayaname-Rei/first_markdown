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
  const blocks = Number(process.env.INKSPACE_BLOCKS || 12000);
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
    page.setDefaultTimeout(20000);
    await page.locator('.welcome-screen').first().waitFor();
    await app.evaluate(({ dialog, BrowserWindow }, folder) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1320, 840);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, folder);
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
    await click('打开文件夹');
    await page.locator('.editor-content h1').filter({ hasText: '索引' }).waitFor();
    await page.locator('.file-main').filter({ hasText: '山野考察记录' }).first().click();
    await page.locator('.cm-content').first().waitFor();
    await page.getByLabel('筛选标题').waitFor();
    await page.waitForTimeout(700);
    const shot = async (name) => {
      if (shotDir) {
        await fs.mkdir(shotDir, { recursive: true });
        await page.screenshot({ path: path.join(shotDir, name + '.png') });
      }
    };
    const timing = { blocks, bytes: Buffer.byteLength(original) };
    const client = await page.context().newCDPSession(page);
    async function memory() {
      await client.send('HeapProfiler.collectGarbage');
      const { usedSize } = await client.send('Runtime.getHeapUsage');
      return {
        nodes: await page.locator('.editor-content *').count(),
        heapMiB: Math.round(usedSize / 104857.6) / 10,
      };
    }
    timing.small = await memory();
    const start = Date.now();
    await click('编辑');
    await page.locator('.editor-content h1').first().waitFor();
    timing.open = Date.now() - start;
    const editor = page.locator('.editor-content');
    await editor.press('Control+Home');
    await editor.press('End');
    await page.keyboard.insertText('初稿');
    await page.keyboard.press('Control+s');
    await page.locator('.save-indicator.saved').first().waitFor();
    const draft = original.replace('山野考察记录', '山野考察记录初稿');
    assert.ok(await fs.readFile(file, 'utf8') === draft);
    await page.waitForTimeout(600);
    timing.before = await memory();
    console.log('Ready', timing);
    const scroll = await page.evaluate(async () => {
      const root = document.querySelector('.document-content');
      const editor = root.querySelector('.editor-content');
      const paged = editor.querySelector('.page-panel') !== null;
      const times = [];
      const next = () => new Promise(requestAnimationFrame);
      const rect = root.getBoundingClientRect();
      const y = rect.top + rect.height / 2;
      let blank = 0;
      for (const base of [0, .47, .89]) {
        const start = Math.round((root.scrollHeight - root.clientHeight) * base);
        root.scrollTop = start;
        await next(); await next(); await next();
        let last = performance.now();
        for (let i = 1; i <= 60; i++) {
          root.scrollTop = start + i * 320;
          await next();
          const now = performance.now();
          times.push(Math.round(now - last));
          last = now;
          const hit = document.elementFromPoint(rect.left + rect.width / 2, y);
          // Spacers ignore pointer events, so a miss may hit the editor itself.
          if (!editor.contains(hit) || (paged && !hit.closest('.page-panel'))) blank++;
        }
      }
      times.sort((a,b) => a - b);
      return { frames: times.length, median: times[90], p95: times[170], slow: times.filter(n => n > 50).length, blank };
    });
    timing.scroll = scroll;
    timing.after = await memory();
    console.log(JSON.stringify(timing));
    if (!timingOnly) {
      page.setDefaultTimeout(7000);
      assert.equal(scroll.blank, 0);
      assert.ok(timing.before.nodes < blocks && timing.after.nodes < blocks, 'DOM is windowed');
      await shot('virtual-scroll');
      const jump = async (number, capture = false) => {
        await click('定位段落');
        const field = page.getByLabel('正文段落序号');
        await field.fill(String(number));
        if (capture) await shot('paragraph-jump');
        await field.press('Enter');
        await page.waitForFunction((n) => {
          const el = document.querySelector('.editor-content');
          const node = el.editor.state.selection.$from.parent;
          const pane = document.querySelector('.document-content').getBoundingClientRect();
          const p = el.editor.view.domAtPos(el.editor.state.selection.from).node;
          const rect = (p.parentElement.closest('p') || p).getBoundingClientRect();
          return node.textContent.includes('样本 ' + n + ' 的') && rect.top >= pane.top - 1 && rect.top <= pane.bottom;
        }, number);
      };
      const mid = Math.floor(blocks / 2);
      await jump(mid, true);
      await page.keyboard.insertText('中段标记');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').first().waitFor();
      const sample = '沿溪向北，记录两岸植被与水位变化。**样本 ' + mid + '**';
      const expected = draft.replace(sample, '中段标记' + sample);
      assert.ok(await fs.readFile(file, 'utf8') === expected, 'exact middle edit');
      await click('返回跳转前的段落');
      await page.waitForFunction(() => Number(document.querySelector('.reading-seek input').value) > 85);
      await page.keyboard.press('Control+f');
      await page.getByLabel('查找内容').fill('中段标记');
      await page.locator('.find-bar output').filter({ hasText: '1 / 1' }).waitFor();
      await page.waitForFunction(() => {
        const current = [...CSS.highlights.get('find-current')][0];
        const rect = current?.getBoundingClientRect();
        const pane = document.querySelector('.document-content').getBoundingClientRect();
        return rect && rect.top > pane.top && rect.bottom < pane.bottom;
      });
      await click('关闭查找');
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').first().waitFor();
      assert.ok(await fs.readFile(file, 'utf8') === draft, 'undo middle edit after navigation');
      console.log('Passed paragraph jumps, find across hidden pages and exact save.');
      // Resolve the boundary from the real first page, since its size may
      // differ from that of an interior page.
      const boundary = await editor.evaluate(el => {
        const first = el.editor.state.doc.firstChild;
        return first.content.content.filter(n => n.type.name === 'paragraph').length + 1;
      });
      await jump(boundary);
      await page.keyboard.press('Backspace');
      await page.waitForFunction(n => {
        const text = document.querySelector('.editor-content').editor.state.selection.$from.parent.textContent;
        return text.includes('样本 ' + (n - 1) + ' 的') && text.includes('样本 ' + n + ' 的');
      }, boundary);
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').first().waitFor();
      assert.ok(await fs.readFile(file, 'utf8') === draft, 'undo at a page boundary');
      await page.keyboard.press('Control+Home');
      await page.keyboard.press('Control+Shift+End');
      const copied = await editor.evaluate((element) => {
        const { view, state } = element.editor;
        const { slice, text } = view.serializeForClipboard(state.selection.content());
        return [slice.content.firstChild.type.name, text.startsWith('山野考察记录初稿'),
          text.includes('样本 501 的'), text.endsWith('样本全部完成复核。')];
      });
      assert.deepEqual(copied, ['heading', true, true, true]);
      await page.keyboard.press('Control+Home');
      await page.getByLabel('筛选标题').fill('第 45 节');
      await click('第 45 节 · 溪谷观察');
      await page.locator('.editor-content h2').filter({ hasText: '第 45 节' }).waitFor();
      await page.getByLabel('筛选标题').fill('');
      await page.waitForFunction(() => document.querySelector('.reading-title').textContent.includes('第 45 节'));
      await shot('virtual-heading');
      await jump(mid);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 680));
      await page.waitForTimeout(350);
      const visible = () => editor.evaluate((el) => {
        const root = el.closest('.document-content').getBoundingClientRect();
        const selected = el.editor.view.domAtPos(el.editor.state.selection.from).node;
        const r = (selected.parentElement.closest('p') || selected).getBoundingClientRect();
        return r.bottom >= root.top && r.top <= root.bottom;
      });
      assert.ok(await visible(), 'resizing keeps the selected paragraph visible');
      await click('切换至深色');
      await click('定位段落');
      await shot('virtual-dark');
      await page.keyboard.press('Escape');
      await editor.evaluate((el) => {
        const ed = el.editor;
        const content = Array.from({length: 100}, (_, i) =>
          ({type: 'paragraph',content: [{type:'text',text:'粘贴的段落' + i}]}));
        ed.chain().focus().insertContent(content).run();
      });
      const paste = await editor.evaluate((el) => {
        const doc = el.editor.state.doc;
        doc.check();
        return [doc.textContent.includes('粘贴的段落99'), Math.max(...doc.content.content.map(p => p.childCount))];
      });
      assert.ok(paste[0] && paste[1] <= 64);
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').first().waitFor();
      assert.ok(await fs.readFile(file, 'utf8') === draft, 'undo large paste including repartition');
      const replaced = await editor.evaluate((el) => {
        const ed = el.editor;
        const content = Array.from({ length: 180 }, (_, i) =>
          ({ type: 'paragraph', content: [{ type: 'text', text: '替换段落' + i }] }));
        ed.chain().selectAll().insertContent(content).run();
        const doc = ed.state.doc;
        doc.check();
        return [doc.firstChild.type.name, doc.textContent.endsWith('替换段落179'), doc.childCount];
      });
      assert.deepEqual(replaced, ['layoutPage', true, 6]);
      await editor.press('Control+z');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').first().waitFor();
      assert.ok(await fs.readFile(file, 'utf8') === draft, 'undo full replacement with repagination');
      const cycles = [];
      // Separate the initial edited session from repeated read-only visits.
      for (let i = 0; i < 5; i++) {
        if (i) {
          await page.locator('.file-main').filter({ hasText: '山野考察记录' }).first().click();
          await page.locator('.cm-content').waitFor();
          await click('编辑');
          await page.locator('.editor-content h1').filter({ hasText: '山野考察记录' }).waitFor();
          await editor.press('Control+End');
          await page.waitForTimeout(500);
        }
        await page.locator('.file-main').filter({ hasText: '01 索引' }).first().click();
        await page.locator('.editor-content h1').filter({ hasText: '索引' }).waitFor();
        await page.waitForTimeout(650);
        cycles.push(await memory());
      }
      console.log('Switched back to small note', JSON.stringify(cycles));
      assert.ok(cycles.at(-1).heapMiB < cycles[1].heapMiB + 5, 'inactive document data is released');
      console.log('Passed cross-page backspace, undo, full-range clipboard serialization and outline jumps.');
    }
    assert.deepEqual(errors, []);
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
