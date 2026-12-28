// Two columns merge on alternate rows. Their overlap connects the entire
// file. The third column contains long spans across many viewport heights.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const count = 4200;
const rows = Array.from({length:count}, (_, i) => {
  const station = '<td' + (i === count-1 ? '' : ' rowspan="2"') + '>站点' + i + '</td>';
  const region = i % 300 === 0 ? '<td rowspan="300" colspan="2">区域' + i + '</td>' : '';
  return '<tr>' + station + (i ? '' : '<td>起点</td>') + region + '<td>读数' + i + '</td></tr>';
});
const note = ['# 连续合并', '', '<table>', '<tr><th>甲</th><th>乙</th><th colspan="2">分区</th><th>数据</th></tr>',
  ...rows, '</table>', '', '结束', ''].join('\r\n');

// Below the source-mode threshold, direct opens mount the navigation
// and the scrolling viewport in the same commit.
function directNote() {
  const row = cell => '| ' + Array.from({ length:16 }, (_, i) => cell(i)).join(' | ') + ' |';
  return ['# 观测', '', row(i => '样地' + i), row(() => '---'),
    ...Array.from({ length:1400 }, (_, j) => row(i => i + '.' + j)), '', '结束', ''].join('\r\n');
}

async function run(root, direct = false) {
  const candidate = path.resolve(root) === path.resolve(__dirname, '..');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ink-overlap-'));
  const file = path.join(dir, '测站.md');
  const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
  let app;
  try {
    await fs.writeFile(file, direct ? directNote() : note);
    app = await electron.launch({ executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + path.join(dir, 'profile'), path.resolve(root), file] });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(45000);
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(1320,840));
    const click = name => page.getByRole('button', { name, exact:true }).first().click();
    if (direct) {
      await page.locator('.editor-content .window-table').first().waitFor();
      const progress = page.getByRole('slider', { name:'阅读进度' });
      await click('跳到末尾');
      await page.waitForFunction(el => Number(el.value) >= 99, await progress.elementHandle());
      await click('回到开头');
      await page.waitForFunction(el => el.value === '0', await progress.elementHandle());
      assert.deepEqual(errors, []);
      console.log('Passed direct rich-table open and reading progress');
      return;
    }
    await page.locator('.cm-content').waitFor();
    const start = Date.now();
    await click('编辑');
    const editor = page.locator('.editor-content');
    await editor.locator('.window-table').first().waitFor();
    const openMs = Date.now() - start;
    await page.waitForTimeout(500);
    const result = await editor.evaluate(async el => {
      const pane = el.closest('.document-content');
      const outer = el.querySelector('table');
      const box = pane.getBoundingClientRect();
      const frame = () => new Promise(requestAnimationFrame);
      let maxCells = 0, missing = 0, stable = 0, previews = 0;
      const row = () => {
        const rect = outer.getBoundingClientRect();
        return document.elementFromPoint(rect.left + rect.width * .9, box.top + box.height * .5)?.closest('tr');
      };
      for (const ratio of [.28,.81,.45]) {
        pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * ratio;
        await frame();
        for (let i=0;i<24;i++) {
          pane.scrollTop += i < 14 ? 185 : -225;
          await frame();
          const tr = row();
          const index = Number(tr?.dataset.row ?? tr?.rowIndex);
          if (!index || tr?.lastElementChild?.textContent !== '读数' + (index-1) ||
              Math.abs(tr.lastElementChild.getBoundingClientRect().right - outer.getBoundingClientRect().right) > 3) missing++;
          if (tr?.hasAttribute('data-row')) previews++;
          maxCells = Math.max(maxCells, el.querySelectorAll('td').length);
        }
        const at = row()?.lastElementChild?.textContent;
        await new Promise(resolve => setTimeout(resolve, 500));
        if (at && at === row()?.lastElementChild?.textContent && !el.querySelector('.scroll-host')) stable++;
      }
      return {maxCells, missing, stable, previews};
    });
    console.log('Overlap measurements', JSON.stringify({root,openMs,...result}));
    if (!candidate) return;
    assert.ok(result.maxCells < 650 && result.previews > 48);
    assert.equal(result.missing, 0);
    assert.equal(result.stable, 3);
    if (process.env.INKSPACE_TEST_SCREENSHOTS) await page.screenshot({
      path:path.join(process.env.INKSPACE_TEST_SCREENSHOTS,'spanning-cells.png')});
    const centerRow = await editor.evaluate(el => {
      const box = el.closest('.document-content').getBoundingClientRect();
      const table = el.querySelector('table').getBoundingClientRect();
      const physical = document.elementFromPoint(table.left + table.width * .9, box.top + box.height / 2).closest('tr');
      return String(physical.rowIndex + 1);
    });
    await click('块内定位');
    assert.equal(await page.getByLabel('表格行号').inputValue(), centerRow);
    await click('关闭块内定位');
    const carry = editor.locator('td[data-continuation="2"]').first();
    const origin = Number(await carry.getAttribute('data-owner'));
    await carry.evaluate(el => el.click());
    const current = () => editor.evaluate(el => el.editor.state.selection.$head.parent.textContent);
    assert.equal(await current(), '区域' + (origin - 1));
    await click('块内定位');
    await page.getByLabel('表格行号').fill('1201');
    const col = page.getByLabel('选择表格列');
    await col.selectOption('3');
    const text = page.getByLabel('单元格内容预览');
    assert.equal(await text.innerText(),'区域900');
    await page.getByText('合并起点 · 第 902 行 · 第 3 列', {exact:true}).waitFor();
    if (process.env.INKSPACE_TEST_SCREENSHOTS) await page.screenshot({
      path:path.join(process.env.INKSPACE_TEST_SCREENSHOTS,'merged-origin.png')});
    await col.selectOption('0');
    assert.equal(await text.innerText(),'站点1198');
    await col.selectOption('4');
    await click('前往');
    assert.equal(await current(),'读数1199');
    await page.keyboard.press('Home');
    await page.keyboard.insertText('核验');
    async function read() {
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').waitFor();
      return fs.readFile(file,'utf8');
    }
    assert.ok(await read() === note.replace('读数1199','核验读数1199'));
    await page.keyboard.press('Control+z');
    assert.ok(await read() === note);
    assert.deepEqual(errors, []);
    console.log('Passed chained merges, continuation jump, exact save and undo');
  } finally {
    await app?.close();
    await fs.rm(dir, {recursive:true,force:true,maxRetries:5});
  }
}
(async () => {
  for (const root of process.argv.length > 2 ? process.argv.slice(2) : ['.']) {
    await run(root);
    if (path.resolve(root) === path.resolve(__dirname, '..')) await run(root, true);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
