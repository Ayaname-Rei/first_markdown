// Compare identical scroll bursts on the same machine. Only the candidate
// has transient rows, so exercise click-through and quick jumps separately.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const rich = process.env.INKSPACE_TABLE_RICH === '1';
const count = Number(process.env.INKSPACE_TABLE_ROWS || 4200);
const original = ['# 溪谷记录', '', '| 编号 | 样地 | 记录 | 状态 |', '| --- | --- | --- | --- |',
  ...Array.from({ length: count }, (_, i) =>
    '| ' + (i + 1) + ' | 溪谷 ' + (i + 1) +
      (rich ? ' | **水温** `18°C`<br>复测 *合格*' + (i % 3 ? '' : '<br>补充说明：连续降雨后需要重新核验水位变化') +
        ' | [报告](https://example.org) ~~待办~~ |' : ' | 水温正常 | 已核验 |')), '', '## 结束', ''].join('\r\n');

async function measure(el) {
  const pane = el.closest('.document-content');
  const box = pane.getBoundingClientRect();
  const center = () => document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  const frame = () => new Promise(requestAnimationFrame);
  const intervals = [];
  let transactions = 0, missed = 0, previews = 0, edits = 0, settles = 0, stable = 0;
  const record = ({ transaction }) => {
    transactions++;
    if (transaction.docChanged) edits++;
  };
  el.editor.on('transaction', record);
  for (const ratio of [0, .46, .84]) {
    const base = Math.round((pane.scrollHeight - pane.clientHeight) * ratio);
    pane.scrollTop = base;
    await frame(); await frame(); await frame();
    let then = performance.now();
    for (let i = 1; i <= 30; i++) {
      pane.scrollTop = base + i * 180;
      await frame();
      const now = performance.now();
      intervals.push(Math.round(now - then));
      then = now;
      const hit = center()?.closest('td');
      if (!hit || !hit.textContent || !el.contains(hit)) missed++;
      if (hit?.closest('.scroll-row')) previews++;
    }
    const atRest = center()?.closest('tr')?.cells[0]?.textContent;
    await new Promise(resolve => setTimeout(resolve, 350));
    await frame();
    if (atRest && center()?.closest('tr')?.cells[0]?.textContent === atRest) stable++;
    if (center()?.closest('td')?.isContentEditable && !el.querySelector('.scroll-row')) settles++;
  }
  el.editor.off('transaction', record);
  intervals.sort((a, b) => a - b);
  return { medianMs: intervals[45], p95Ms: intervals[85], slow: intervals.filter(ms => ms > 50).length,
    frames: intervals.length, transactions, previews, edits, missed, settles, stable, cells: el.querySelectorAll('td').length };
}

// Exercise the fractional pixels where two plain bands meet. An empty
// sliver can route a click to the enclosing gap instead of the intended row.
async function checkBands(el) {
  const pane = el.closest('.document-content');
  pane.scrollTop = Math.round(pane.scrollHeight * .52);
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const box = pane.getBoundingClientRect();
  let seams = 0, previous;
  for (let y = Math.ceil(box.top + 8); y < box.bottom - 8; y++) {
    const cell = document.elementFromPoint(box.left + box.width / 2, y)?.closest('.scroll-group td');
    const row = cell?.closest('.scroll-row');
    const index = Number(row?.dataset.row);
    if (!index || row.cells[0].textContent !== String(index) ||
        (previous && index !== previous && index !== previous + 1)) return false;
    if (previous && index !== previous && row === row.parentElement.firstChild) seams++;
    previous = index;
  }
  return seams > 0;
}

async function editDuringScroll(page, editor, file) {
  const point = await editor.evaluate(async el => {
    const pane = el.closest('.document-content');
    pane.scrollTop = Math.round(pane.scrollHeight * .25);
    await new Promise(requestAnimationFrame);
    const box = pane.getBoundingClientRect();
    const row = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2).closest('.scroll-row');
    if (!row) return null;
    const target = row.cells[1];
    const rect = target.getBoundingClientRect();
    return { x: rect.left + 18, y: rect.top + 16, value: target.textContent,
      formatted: ['strong', 'code', 'em', 'br', 'a:not([href])', 's'].every(selector => row.querySelector(selector)) };
  });
  assert.ok(point, 'expected a temporary cell at the pointer');
  if (rich) assert.ok(point.formatted, 'temporary rows retain safe formatting and explicit breaks');
  await page.mouse.click(point.x, point.y);
  const selected = await editor.evaluate(el => el.editor.state.selection.$head.parent.textContent);
  assert.equal(selected, point.value, 'click must select the same cell after mounting');
  await page.keyboard.press('Home');
  await page.keyboard.insertText('校订');
  async function save() {
    await page.keyboard.press('Control+s');
    await page.locator('.save-indicator.saved').waitFor();
    return fs.readFile(file, 'utf8');
  }
  const value = point.value + ' |';
  assert.ok(await save() === original.replace(value, '校订' + value), 'exact CRLF save after a fast click');
  await page.keyboard.press('Control+z');
  assert.ok(await save() === original, 'exact undo after a fast click');
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  for (const [name, text] of [['末行', '溪谷 ' + count], ['表头', '样地'], ['中间行', '溪谷 ' + Math.floor(count / 2)]]) {
    await click('块内定位');
    await page.getByLabel('选择表格列').selectOption('1');
    if (name === '末行') {
      const field = page.getByLabel('表格行号');
      const preview = page.getByLabel('单元格内容预览');
      await field.fill('1');
      await field.press('Shift+PageUp');
      assert.equal(await preview.innerText(), '编号');
      assert.equal(await page.getByLabel('预览上一列').isDisabled(), true);
      await field.press('Shift+PageDown');
      await click('预览下一列');
      assert.equal(await preview.innerText(), '记录');
      await click('预览下一列');
      assert.equal(await page.getByLabel('预览下一列').isDisabled(), true);
      await click('预览上一列');
      await click('预览上一列');
      assert.equal(await field.inputValue(), '1');
      assert.equal(await page.getByLabel('预览上一行').isDisabled(), true);
      await field.press('ArrowUp');
      assert.equal(await preview.innerText(), '样地');
      await field.fill(String(count + 1));
      assert.equal(await page.getByLabel('预览下一行').isDisabled(), true);
      await field.press('ArrowDown');
      assert.equal(await field.inputValue(), String(count + 1));
      await field.fill('31.2');
      assert.equal(await field.getAttribute('aria-invalid'), 'true');
      assert.equal(await page.getByRole('button', { name: '前往', exact: true }).isDisabled(), true);
      await field.fill('３０２');
      await field.press('PageDown');
      assert.equal(await field.inputValue(), '312');
      await field.press('PageUp');
      assert.equal(await preview.innerText(), '溪谷 301');
      await field.press('PageDown');
      await field.press('ArrowDown');
      assert.equal(await preview.innerText(), '溪谷 312');
      await click('预览上一行');
      assert.equal(await preview.innerText(), '溪谷 311');
      if (rich) {
        await page.getByLabel('选择表格列').selectOption('2');
        assert.match(await preview.innerText(), /水温.*18°C.*·.*合格/);
        if (process.env.INKSPACE_TEST_SCREENSHOTS) {
          await page.screenshot({ path: path.join(process.env.INKSPACE_TEST_SCREENSHOTS, 'rich-table-jump.png') });
        }
        await page.getByLabel('选择表格列').selectOption('1');
      }
    }
    await click(name);
    await page.waitForFunction(text => {
      const el = document.querySelector('.editor-content');
      const { state, view } = el.editor;
      const { $head } = state.selection;
      const pane = el.closest('.document-content').getBoundingClientRect();
      const caret = view.coordsAtPos($head.pos);
      return $head.parent.textContent === text && caret.top >= pane.top && caret.bottom <= pane.bottom;
    }, text, { timeout: 5000 });
  }
}

async function run(root) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-rows-'));
  const file = path.join(dir, '溪谷记录.md');
  const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
  let app;
  try {
    await fs.writeFile(file, original);
    app = await electron.launch({ executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + path.join(dir, 'profile'), path.resolve(root), file] });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(rich ? 90000 : 45000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1320, 840));
    await page.locator('.cm-content').waitFor();
    const start = Date.now();
    await page.getByRole('button', { name: '编辑', exact: true }).first().click();
    const editor = page.locator('.editor-content');
    await editor.locator('.window-table').first().waitFor();
    const openMs = Date.now() - start;
    await page.waitForTimeout(450);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const counters = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name,m.value]));
    const rate = Number(process.env.INKSPACE_SCROLL_CPU || 1);
    if (rate !== 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate});
    const before = await counters();
    const result = await editor.evaluate(measure);
    const after = await counters();
    result.layouts = after.LayoutCount - before.LayoutCount;
    result.layoutMs = Math.round((after.LayoutDuration - before.LayoutDuration) * 1000);
    if (rate !== 1) {
      await cdp.send('Emulation.setCPUThrottlingRate', {rate:1});
      result.rate = rate;
    }
    await cdp.detach();
    console.log(rate !== 1 ? (rich ? 'Rich throttled measurements' : 'Throttled measurements') : rich ? 'Rich table measurements' : 'Table measurements', JSON.stringify({ root, count, openMs, ...result }));
    if (path.resolve(root) === path.resolve(__dirname, '..')) {
      assert.ok(result.previews > 0);
      assert.ok(result.cells < 1000);
      assert.equal(result.missed, 0);
      assert.equal(result.edits, 0);
      assert.equal(result.settles, 3);
      assert.equal(result.stable, 3, 'same row at viewport center after restoring editability');
      if (rich && process.env.INKSPACE_TEST_SCREENSHOTS) {
        await page.screenshot({ path: path.join(process.env.INKSPACE_TEST_SCREENSHOTS, 'rich-table.png') });
      }
      if (rate === 1 && count >= 4200) {
        assert.ok(await editor.evaluate(checkBands), 'missing cell or row at a group boundary');
      }
      await editDuringScroll(page, editor, file);
    }
    assert.deepEqual(errors, []);
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

(async () => {
  for (const root of process.argv.length > 2 ? process.argv.slice(2) : ['.']) await run(root);
})().catch(error => { console.error(error); process.exitCode = 1; });
