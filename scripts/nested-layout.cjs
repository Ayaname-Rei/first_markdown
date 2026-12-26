// Same headless interaction script for both the release and baseline builds.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const code = Array.from({ length: 4500 }, (_, i) => {
  if (i === 30) return '/* 汇总流域中的观测点';
  if (i === 240) return '*/';
  if (i === 650) return 'const description = `';
  if (i === 910) return '`;';
  if (i === 142) return 'const insideComment = 42;';
  if (i === 760) return 'return insideTemplate;';
  return 'const station' + i + ' = ' + i + '; // 溪谷站点';
});
const checklist = [
  Array.from({ length: 1100 }, (_, i) => '- [ ] 复查样本 ' + (i+1)).join('\n'),
  Array.from({ length: 1000 }, (_, i) => (i+11) + '. 记录坐标 ' + (i+1)).join('\n'),
  Array.from({ length: 1000 }, (_, i) => '> 河口观测 ' + (i+1)).join('\n>\n'),
].join('\n\n');
const cases = [
  ['nested', '多层记录', Array.from({ length: 2100 }, (_, i) => '> - 沿溪调查 ' + (i + 1)
    + '\n>   - 核对标记点 ' + (i === 1049 ? '中段标记' : i + 1) + '，记录水位与气温。').join('\n')],
  ['syntax', '高亮校对', '~~~js\n' + code.join('\n') + '\n~~~'],
  ['lists', '勘测清单', checklist],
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
    async function jump(label, number, index) {
      await click('块内定位');
      if (index != null) await page.getByLabel('选择内容块').selectOption(String(index));
      const field = page.getByLabel(label);
      await field.fill(String(number));
      await field.press('Enter');
      await page.waitForTimeout(180);
    }
    async function expectToken(key, needle) {
      await page.waitForFunction(({key, needle}) => {
        const {view, state} = document.querySelector('.editor-content').editor;
        const p = view.domAtPos(state.selection.head, 1);
        return [...(CSS.highlights.get('code-' + key) || [])].some(r =>
          r.startContainer === p.node && r.startOffset <= p.offset && r.endOffset > p.offset
          && p.node.textContent.slice(p.offset).startsWith(needle));
      }, { key, needle }, { timeout: 6500 });
    }
    for (const { type, label, file, original } of samples) {
      if (process.env.INKSPACE_TIMINGS_ONLY && type !== 'nested') continue;
      if (process.env.INKSPACE_CASE && process.env.INKSPACE_CASE !== type) continue;
      await page.locator('.file-main').filter({ hasText: label }).first().click();
      await page.locator('.cm-content').waitFor();
      await page.waitForTimeout(650);
      if (type === 'syntax') {
        await page.locator('.cm-content .hljs-keyword').first().waitFor({ timeout: 6500 });
        await shot('source-colors');
      }
      const timing = { type, bytes: Buffer.byteLength(original) };
      const start = Date.now();
      await click('编辑');
      await editor.locator('h1').filter({ hasText: label }).waitFor();
      timing.open = Date.now() - start;
      timing.nodes = await editor.locator('*').count();
      console.log('Opened', type, timing.open, timing.nodes);
      await page.waitForTimeout(450);
      if (type === 'syntax') {
        await jump('代码行号', 143);
        await expectToken('comment', 'const insideComment');
        await shot('syntax-comment');
        await jump('代码行号', 761);
        await expectToken('string', 'return insideTemplate');
        await click('后台语法高亮');
        assert.equal(await page.evaluate(() => CSS.highlights.has('code-string')), false);
        await page.locator('.syntax-toggle[data-state="paused"]').waitFor();
        await click('后台语法高亮');
        await expectToken('string', 'return insideTemplate');
        await jump('代码行号', 2801);
        await expectToken('key', 'const station2800');
        await click('切换至深色');
        await page.waitForTimeout(350);
        await shot('syntax-dark');
        await click('切换至浅色');
        await jump('代码行号', 2801);
        await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.insertText('C');
        await page.keyboard.press('Control+s');
        await page.locator('.save-indicator.saved').waitFor();
        assert.equal(await page.locator('.save-indicator.saved').getAttribute('data-incremental-bytes'), '1');
        assert.ok(await fs.readFile(file, 'utf8') === original.replace('const station2800', 'Const station2800'));
        await page.locator('.syntax-toggle[data-state="ready"]').waitFor();
        await jump('代码行号', 2801);
        assert.equal(await editor.evaluate(el => {
          const {view, state} = el.editor;
          const p = view.domAtPos(state.selection.head, 1);
          return [...CSS.highlights.get('code-key')].some(r => r.startContainer === p.node
            && r.startOffset <= p.offset && r.endOffset > p.offset);
        }), false);
        console.log('Passed multiline tokens, theme, pause, refresh and single-byte writes.');
        continue;
      }
      if (type === 'lists') {
        await jump('任务清单序号', 658, 0);
        const item = editor.locator('li').filter({ hasText: '复查样本 658' });
        await item.getByRole('checkbox').check();
        await page.keyboard.press('Control+s');
        await page.locator('.save-indicator.saved').waitFor();
        const content = await fs.readFile(file, 'utf8');
        assert.ok(content === original.replace('- [ ] 复查样本 658', '- [x] 复查样本 658'));
        await shot('checklist');
        await jump('有序列表序号', 653, 1);
        assert.equal(await editor.evaluate(el => el.editor.state.selection.$head.parent.textContent), '记录坐标 653');
        assert.ok(await editor.locator('ol > li[value]').count() > 0);
        await jump('引用序号', 872, 2);
        assert.equal(await editor.evaluate(el => el.editor.state.selection.$head.parent.textContent), '河口观测 872');
        console.log('Passed checkbox edit, list numbering and quote navigation.');
        continue;
      }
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
            if (gap || !el.contains(hit) || !hit.closest('p,pre,td,th,li,ul,ol,blockquote') || hit.closest('.block-gap,.row-gap,.page-spacer')) missed++;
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
      const times = [];
      for (const char of '校订后的样本') {
        const now = Date.now();
        await page.keyboard.insertText(char);
        await page.evaluate(() => new Promise(requestAnimationFrame));
        times.push(Date.now() - now);
      }
      timing.input = [...times].sort((a,b) => a-b)[3];
      const save = Date.now();
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').waitFor();
      timing.save = Date.now() - save;
      const saved = await fs.readFile(file, 'utf8');
      assert.ok(saved.includes('校订后的样本中段标记'), 'middle edit missing');
      timing.exact = saved === original.replace('中段标记', '校订后的样本中段标记');
      console.log(JSON.stringify(timing));
      if (process.env.INKSPACE_TIMINGS_ONLY) continue;
      assert.ok(timing.exact && timing.nodes < 5000 && timing.scroll.missed < 3);
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+s');
      await page.locator('.save-indicator.saved').waitFor();
      assert.ok(await fs.readFile(file, 'utf8') === original);
      await jump('列表序号', 2000);
      assert.equal(await editor.evaluate(el => el.editor.state.selection.$head.parent.textContent), '沿溪调查 2000');
      await click('块内定位');
      await shot('nested-list');
      await click('关闭块内定位');
    }
    assert.deepEqual(errors, []);
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
