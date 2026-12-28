// Exercise the editable views, not just the row estimators.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const media = ['# 媒体记录', '', '| 编号 | 测点 | 图片 | 计算 |', '|---|---|---|---|',
  ...Array.from({ length: 2600 }, (_, i) =>
    '| ' + (i+1) + ' | 观测点 ' + (i+1) + ' | ![沿岸](./lake.png) | $x^2+' + (i+1) + '$ |'),
  '', '## 结束', ''].join('\r\n');
const merged = ['# 跨行记录', '', '<table>', '<tr><th colspan="2">编号</th><th>温度</th><th>状态</th></tr>',
  ...Array.from({ length: 1500 }, (_, i) =>
    '<tr><td rowspan="2" title="水位 > 警戒线">分组' + (i+1) + '</td><td>甲</td><td colspan="2">已复核</td></tr>\r\n' +
    '<tr><td>乙</td><td>15</td><td>确认</td></tr>'), '</table>', '', '## 结束', ''].join('\r\n');

async function run() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-complex-'));
  const folder = path.join(root, '记录');
  const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
  let app;
  try {
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, '00 索引.md'), '# 目录');
    await fs.writeFile(path.join(folder, '01 媒体.md'), media);
    await fs.writeFile(path.join(folder, '02 跨行.md'), merged);
    await require('sharp')(path.resolve(__dirname, '../src/assets/landscape.png'))
      .resize(96, 64).png().toFile(path.join(folder, 'lake.png'));
    app = await electron.launch({ executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + path.join(root, 'profile'), path.resolve(__dirname, '..')] });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(25000);
    await app.evaluate(({dialog, BrowserWindow}, folder) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1320, 840);
      dialog.showOpenDialog = async () => ({canceled:false, filePaths:[folder]});
    }, folder);
    const editor = page.locator('.editor-content');
    const click = name => page.getByRole('button', { name, exact:true }).first().click();
    const shot = name => process.env.INKSPACE_TEST_SCREENSHOTS &&
      page.screenshot({path:path.join(process.env.INKSPACE_TEST_SCREENSHOTS, name + '.png')});
    await page.locator('.open-folder').click();
    await editor.locator('h1').waitFor();
    for (const [name, original] of [['媒体', media], ['跨行', merged]]) {
      const spans = name === '跨行';
      const file = path.join(folder, spans ? '02 跨行.md' : '01 媒体.md');
      await page.locator('.file-main').filter({hasText:name}).first().click();
      await page.waitForFunction(name => document.querySelector('.cm-content') ||
        document.querySelector('.editor-content h1')?.textContent.includes(name), name);
      if (await page.locator('.cm-content').count()) await click('编辑');
      await editor.locator('h1').filter({hasText:name}).waitFor();
      await editor.locator('.window-table').first().waitFor();
      if (!spans) {
        await editor.locator('td .note-image img').first().waitFor();
        await editor.locator('td math').first().waitFor();
      }
      await page.waitForTimeout(450);
      const stats = await editor.evaluate(async (el, spans) => {
        const pane = el.closest('.document-content'), box = pane.getBoundingClientRect();
        const frame = () => new Promise(requestAnimationFrame);
        const center = () => document.elementFromPoint(box.left + box.width * .4, box.top + box.height * .5)?.closest('tr');
        let missing = 0, previews = 0, stable = 0, restored = 0, maxCells = 0;
        for (const ratio of [.23, .77, .5]) {
          pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * ratio;
          await frame();
          for (let i = 0; i < 20; i++) {
            pane.scrollTop += i < 14 ? 205 : -185;
            await frame();
            const row = center();
            if (!row?.textContent) missing++;
            const preview = el.querySelector('.scroll-host');
            if (preview?.querySelector(spans ? 'td[rowspan="2"]' : '.scroll-image') &&
              preview.querySelector(spans ? 'td[colspan="2"]' : '.scroll-atom:not(.scroll-image)') &&
              !preview.querySelector('img,math,a[href]')) previews++;
            maxCells = Math.max(maxCells, el.querySelectorAll('td').length);
          }
          const row = center();
          const id = Number(row?.dataset.row ?? row?.rowIndex);
          await new Promise(resolve => setTimeout(resolve, 480));
          await frame();
          if (center()?.rowIndex === id) stable++;
          if (center()?.isContentEditable && !el.querySelector('.scroll-host')) restored++;
        }
        return {missing, previews, stable, restored, maxCells};
      }, spans);
      console.log('Complex measurements', JSON.stringify({name, ...stats}));
      assert.ok(stats.previews > 30 && stats.maxCells < 1000);
      assert.equal(stats.missing, 0);
      assert.equal(stats.stable, 3);
      assert.equal(stats.restored, 3);
      await click('块内定位');
      const input = page.getByLabel('表格行号');
      const column = page.getByLabel('选择表格列');
      await input.fill('1201');
      await column.selectOption(spans ? '0' : '3');
      const preview = page.getByLabel('单元格内容预览');
      assert.equal(await preview.innerText(), spans ? '分组600' : 'x^2+1200');
      if (spans) {
        await page.getByText('合并 · 2 行 × 1 列').waitFor();
        assert.equal(await column.locator('option').count(), 4);
      }
      await shot(spans ? 'merged-jump' : 'media-jump');
      if (!spans) await column.selectOption('1');
      await click('前往');
      const expected = spans ? '分组600' : '观测点 1200';
      assert.equal(await editor.evaluate(el => el.editor.state.selection.$head.parent.textContent), expected);
      if (!spans) {
        await editor.locator('tr.active-row td .note-image img').waitFor();
        await editor.locator('tr.active-row math').waitFor();
      }
      await shot(spans ? 'merged-edit' : 'media-edit');
      await page.keyboard.press('Home');
      await page.keyboard.insertText('核验');
      async function save() {
        await page.keyboard.press('Control+s');
        await page.locator('.save-indicator.saved').waitFor();
        return fs.readFile(file, 'utf8');
      }
      assert.ok(await save() === original.replace(expected, '核验' + expected), 'preserve original markup and CRLF');
      await page.keyboard.press('Control+z');
      assert.ok(await save() === original, 'restore original bytes');
      if (spans) {
        await click('右对齐');
        const aligned = await save();
        assert.ok(aligned.includes('rowspan="2"') && aligned.includes('colspan="2"'));
        assert.equal(await editor.evaluate(el => el.editor.state.selection.$head.parent.textContent), expected);
        await page.keyboard.press('Control+z');
        assert.ok(await save() === original, 'exact undo of column alignment');
      }
      if (spans) {
        await page.keyboard.press('Home');
        await page.keyboard.insertText('重开');
        assert.ok(await save() === original.replace(expected, '重开' + expected));
      }
      await click('源码');
      await page.locator('.cm-content').waitFor();
      if (spans) {
        await click('编辑');
        await editor.locator('.window-table').first().waitFor();
        await click('块内定位');
        await input.fill('1201');
        await column.selectOption('0');
        await page.getByText('合并 · 2 行 × 1 列').waitFor();
        assert.equal(await preview.innerText(), '重开' + expected);
      }
    }
    assert.deepEqual(errors, []);
    console.log('Passed image, math, rowspan, colspan, logical jumps, exact save and undo.');
  } finally {
    await app?.close();
    await fs.rm(root, { recursive:true, force:true, maxRetries:5 });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
