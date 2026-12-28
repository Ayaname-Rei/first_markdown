// Same headless interaction script for both the release and baseline builds.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { typeSample, undoSample } = require('./typing-sample.cjs');

const cases = [
  ['paragraph', '长段落', '沿着溪谷向北行走，记录两侧的水位与气温变化。'.repeat(5000)
    + '中段标记' + '返程时逐一核对沿途的采样点，检查照片和标记。'.repeat(5000)],
  ['table', '考察表', '| 编号 | 样地 | 记录 | 状态 |\n| --- | --- | --- | --- |\n' +
    Array.from({ length: 4200 }, (_, i) => '| ' + (i + 1) + ' | 溪谷 ' + (i + 1)
      + ' | ' + (i === 2099 ? '中段标记' : '水温正常') + ' | 已核验 |').join('\n')],
  ['codeBlock', '代码块', '~~~js\n' + Array.from({ length: 6000 }, (_, i) =>
    'const sample' + (i + 1) + ' = ' + (i + 1) + '; // ' + (i === 2999 ? '中段标记' : '溪谷记录')).join('\n') + '\n~~~'],
];

async function run() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-layout-'));
  const dir = path.join(root, '溪谷笔记');
  let app;
  try {
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, '01 索引.md'), '# 溪谷笔记\n');
    const samples = cases.map(([type, label, text], i) => ({
      type, label, file: path.join(dir, '0' + (i+2) + ' ' + label + '.md'),
      original: ('# ' + label + '\n\n' + text + '\n\n## 结束\n\n完整记录。\n').replaceAll('\n', '\r\n'),
    }));
    for (const { file, original } of samples) await fs.writeFile(file, original);
    const mixed = path.join(dir, '05 综合样本.md');
    if (!process.env.INKSPACE_TIMINGS_ONLY) {
      const row = (value) => '| ' + Array.from({ length: 16 }, (_, i) => value(i + 1)).join(' | ') + ' |';
      const sections = '沿途的溪谷记录。\n\n'.repeat(165);
      await fs.writeFile(mixed, '# 综合样本\n\n' + sections + '## 测量\n\n' +
        '山路两侧是松林，沿途记下温度变化。'.repeat(2000) + '**林地**' + '这里有枫树。'.repeat(3000) +
        '\n\n' + sections + [row(i => '测点 ' + i), row(() => '---'),
          ...Array.from({ length: 320 }, (_, j) => row(i => '读数 ' + (j + 1) + '-' + i))].join('\n') +
        '\n\n' + sections + '~~~txt\n' + 'valley'.repeat(26000) + '\n~~~\n\n结束。\n');
    }
    if (process.env.INKSPACE_DEMO) await fs.cp(dir, process.env.INKSPACE_DEMO, { recursive: true });
    app = await electron.launch({ executablePath: require('electron'),
      args: [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : []),
        '--user-data-dir=' + path.join(root, 'profile'), path.resolve(__dirname, '..')] });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message); });
    page.setDefaultTimeout(45000);
    await page.locator('.welcome-screen').waitFor();
    await app.evaluate(({ dialog, BrowserWindow }, folder) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1320, 840);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, dir);
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
    await click('打开文件夹');
    const editor = page.locator('.editor-content');
    await editor.locator('h1').filter({ hasText: '溪谷笔记' }).waitFor();
    const shot = async (name) => {
      const dir = process.env.INKSPACE_TEST_SCREENSHOTS;
      if (!dir) return;
      await fs.mkdir(dir, { recursive: true });
      await page.screenshot({ path: path.join(dir, name + '.png') });
    };
    for (const { type, label, file, original } of samples) {
      if (process.env.INKSPACE_CASE && process.env.INKSPACE_CASE !== type) continue;
      await page.locator('.file-main').filter({ hasText: label }).first().click();
      await page.locator('.cm-content').waitFor();
      await page.waitForTimeout(650);
      const timing = { type, bytes: Buffer.byteLength(original) };
      const start = Date.now();
      await click('编辑');
      await editor.locator('h1').filter({ hasText: label }).waitFor();
      timing.open = Date.now() - start;
      timing.nodes = await editor.locator('*').count();
      console.log('Opened', type, timing.open, timing.nodes);
      await page.waitForTimeout(450);
      timing.scroll = await editor.evaluate(async (el) => {
        const pane = el.closest('.document-content');
        const next = () => new Promise(requestAnimationFrame);
        const times = [];
        let missed = 0;
        const box = pane.getBoundingClientRect();
        for (const ratio of [0, .46, .84]) {
          const base = Math.round((pane.scrollHeight - pane.clientHeight) * ratio);
          pane.scrollTop = base;
          await next(); await next(); await next();
          let then = performance.now();
          for (let i = 1; i <= 30; i++) {
            pane.scrollTop = base + i * 180;
            await next();
            const now = performance.now();
            times.push(Math.round(now - then));
            then = now;
            const hit = document.elementFromPoint(box.left + box.width * .5, box.top + box.height * .5);
            const gap = [...el.querySelectorAll('.block-gap')].some((element) => {
              const r = element.getBoundingClientRect();
              return r.top <= box.top + box.height / 2 && r.bottom >= box.top + box.height / 2;
            });
            // The isolated scroll table lives inside the folded row. Check
            // the actual hit and its source row, not just the spacer's box.
            const row = hit?.closest('.scroll-host .scroll-row');
            if (row) {
              const index = Number(row.dataset.row);
              if (!el.contains(row) || !hit.closest('td')?.textContent.trim() ||
                  !Number.isInteger(index) || index < 1 || index > 4200 ||
                  row.cells[0]?.textContent !== String(index) ||
                  row.cells[1]?.textContent !== '溪谷 ' + index ||
                  row.cells[2]?.textContent !== (index === 2100 ? '中段标记' : '水温正常') ||
                  row.cells[3]?.textContent !== '已核验') missed++;
            } else if (gap || !el.contains(hit) || !hit.closest('p,pre,td,th') || hit.closest('.block-gap,.row-gap,.page-spacer')) missed++;
          }
        }
        times.sort((a,b) => a-b);
        return { median: times[45], p95: times[85], slow: times.filter(ms => ms > 50).length, missed };
      });
      await page.keyboard.press('Control+f');
      await page.getByLabel('查找内容').fill('中段标记');
      await page.locator('.find-bar output').filter({ hasText: '1 / 1' }).waitFor();
      await page.waitForFunction(() => {
        const range = [...CSS.highlights.get('find-current')][0]?.getBoundingClientRect();
        const box = document.querySelector('.document-content').getBoundingClientRect();
        return range && range.width > 0 && range.top > box.top && range.bottom < box.bottom;
      }, null, { timeout: 7000 });
      await click('关闭查找');
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(350);
      Object.assign(timing, await typeSample(page, editor));
      const save = Date.now();
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').waitFor();
      timing.save = Date.now() - save;
      const saved = await fs.readFile(file, 'utf8');
      assert.ok(saved.includes('校订后的样本中段标记'), 'middle edit missing');
      timing.exact = saved === original.replace('中段标记', '校订后的样本中段标记');
      console.log(JSON.stringify(timing));
      if (process.env.INKSPACE_TIMINGS_ONLY) continue;
      assert.equal(timing.scroll.missed, 0, 'viewport center must contain real content');
      assert.ok(timing.exact, 'unchanged bytes including CRLF and table alignment');
      if (type === 'table') assert.ok(await editor.locator('td').count() < 1000);
      if (type === 'codeBlock') {
        await page.waitForFunction(() => CSS.highlights.get('code-key')?.size > 0, null, { timeout: 5000 });
      }
      await shot(type + '-edit');
      await undoSample(page, editor, timing.gaps);
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').waitFor();
      assert.ok(await fs.readFile(file, 'utf8') === original, 'exact undo');
      await click('块内定位');
      const field = page.getByLabel(type === 'table' ? '表格行号' : type === 'paragraph' ? '段内字符位置' : '代码行号');
      await field.fill('0');
      assert.ok(await page.getByRole('button', { name: '前往', exact: true }).isDisabled());
      if (type === 'table') await page.getByLabel('选择表格列').selectOption('1');
      await field.fill(type === 'table' ? '4101' : type === 'codeBlock' ? '5010' : '200001');
      await shot(type + '-jump');
      await field.press('Enter');
      await page.waitForTimeout(450);
      const cursor = await editor.evaluate(el => {
        const { view, state } = el.editor;
        const { $head } = state.selection;
        const pane = el.closest('.document-content').getBoundingClientRect();
        const caret = view.coordsAtPos($head.pos);
        return { visible: caret.top >= pane.top && caret.bottom <= pane.bottom,
          text: $head.parent.textContent.slice($head.parentOffset, $head.parentOffset + 30), offset: $head.parentOffset };
      });
      console.log(type, cursor);
      assert.ok(cursor.visible, 'jump targets a mounted, visible position');
      if (type === 'paragraph') assert.equal(cursor.offset, 200000);
      if (type === 'table') assert.equal(cursor.text, '溪谷 4100');
      if (type === 'codeBlock') assert.ok(cursor.text.startsWith('const sample5010'));
      await page.keyboard.insertText('复核');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').waitFor();
      assert.ok((await fs.readFile(file, 'utf8')).includes('复核' + cursor.text.slice(0, 8)));
      await editor.press('Control+Home');
      await editor.press('Control+Shift+End');
      const clipboard = await editor.evaluate(el => {
        const { view, state } = el.editor;
        const { text } = view.serializeForClipboard(state.selection.content());
        return { selection: [state.selection.from, state.selection.to, state.doc.content.size],
          full: text.includes('复核') && text.includes('中段标记') && text.includes('完整记录。') };
      });
      console.log('Clipboard', clipboard);
      assert.ok(clipboard.full, 'clipboard includes hidden text and edits');
      console.log('Passed', type, 'undo, navigation, resave and clipboard');

    }
    if (!process.env.INKSPACE_TIMINGS_ONLY && (!process.env.INKSPACE_CASE || process.env.INKSPACE_CASE === 'mixed')) {
      await page.locator('.file-main').filter({ hasText: '综合样本' }).first().click();
      await page.locator('.cm-content').waitFor();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 680));
      await click('切换至深色');
      await click('编辑');
      await editor.locator('.page-panel').first().waitFor();
      await click('块内定位');
      await page.getByLabel('选择内容块').selectOption('1');
      await page.getByLabel('选择表格列').selectOption('15');
      await page.getByLabel('表格行号').fill('273');
      await click('前往');
      await page.waitForTimeout(500);
      await editor.locator('td.active-cell').filter({ hasText: '读数 272-16' }).waitFor({ timeout: 5000 });
      await shot('wide-table');
      const selected = await editor.evaluate(el => {
        const { view, state } = el.editor;
        const scroll = el.closest('.document-content').getBoundingClientRect();
        const cursor = view.coordsAtPos(state.selection.head);
        return [state.selection.$head.parent.textContent, cursor.top > scroll.top && cursor.bottom < scroll.bottom,
          cursor.left >= scroll.left && cursor.right < scroll.right];
      });
      console.log('Wide table in narrow window', selected);
      assert.deepEqual(selected, ['读数 272-16', true, true]);
      await click('块内定位');
      await page.getByLabel('选择内容块').selectOption('2');
      await shot('mixed-jump');
      await page.getByLabel('代码行号').fill('1');
      await click('前往');
      await page.waitForFunction(() => document.querySelector('pre.wrap-code'));
      await page.keyboard.insertText('起点');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').waitFor();
      assert.ok((await fs.readFile(mixed, 'utf8')).includes('起点' + 'valley'.repeat(26000)));
      console.log('Passed mixed page and block windows, single-line code and narrow layout');
    }
    assert.deepEqual(errors, []);
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
