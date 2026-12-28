// Real files, renderer and IPC. Only the system folder picker is replaced.
// Optional project paths are measured on the same machine in argument order.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { memorySample } = require('./benchmark.cjs');
const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
const names = Array.from({ length: 72 }, (_, i) => '观测站 ' + String(i + 1).padStart(2, '0'));

async function measure(root, folder, profile) {
  const app = await electron.launch({ executablePath: require('electron'),
    args: [...flags, '--user-data-dir=' + profile, root] });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.locator('.welcome-screen').waitFor();
    const version = await app.evaluate(({ app, dialog, BrowserWindow }, dir) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1240, 800);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
      return app.getVersion();
    }, folder);
    await page.locator('.open-folder').click();
    await page.locator('.editor-content h1').waitFor();
    await page.getByRole('button', { name: '知识图谱', exact: true }).first().click();
    const graph = page.locator('.graph-dialog');
    await graph.locator('footer').filter({ hasText: '72 个页面 · 5112 条连接' }).waitFor();
    assert.equal(await graph.locator('.graph-point').count(), names.length);
    const svg = graph.locator('.graph-map svg[aria-label="页面关系"]');
    const elements = await svg.locator('*').count();
    const { privateMiB } = await memorySample(app);
    const toggle = graph.getByRole('button', { name: '聚焦选中页面的连线' });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name,m.value]));
    async function pan() {
      const bounds = await svg.boundingBox();
      const start = await svg.locator('.graph-point').first().boundingBox();
      await page.mouse.move(bounds.x + 10, bounds.y + 10);
      await page.mouse.down();
      await page.evaluate(() => {
        let last = performance.now(), frame;
        const gaps = [];
        function sample() {
          const now = performance.now();
          gaps.push(Math.round(now - last));
          last = now;
          frame = requestAnimationFrame(sample);
        }
        frame = requestAnimationFrame(sample);
        window.endTrace = () => { cancelAnimationFrame(frame); return gaps; };
      });
      const before = await metrics();
      const began = performance.now();
      for (let i = 1; i <= 48; i++) {
        await page.mouse.move(bounds.x + 10 + i * 2, bounds.y + 10 + i);
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await page.mouse.up();
      const dragMs = Math.round(performance.now() - began);
      const frames = await page.evaluate(() => window.endTrace());
      const after = await metrics();
      const gaps = frames.slice().sort((a, b) => a - b);
      const end = await svg.locator('.graph-point').first().boundingBox();
      assert.ok(end.x - start.x > 85 && end.y - start.y > 40, 'drag did not move the graph');
      await graph.getByRole('button', { name: '重置视图' }).click();
      return {dragMs, taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
        layouts: after.LayoutCount - before.LayoutCount, p95: gaps[Math.ceil(gaps.length * .95) - 1], slow: gaps.filter(ms => ms > 50).length};
    }
    // No per-step RAF wait. Measure drawing commands separately from the
    // scheduled drag above, including input coalescing and final position.
    async function continuousDrag(zoomed = false) {
      const map = graph.locator('.graph-map');
      const box = await map.boundingBox();
      let x = box.x + 9, y = box.y + 9;
      const dx = zoomed ? 490 : 126, dy = zoomed ? 280 : 72;
      if (zoomed) {
        await map.focus();
        for (let i = 0; i < 5; i++) await page.keyboard.press('=');
        await graph.getByText('300%', { exact: true }).waitFor();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        // At 300% even a corner can contain a node or its label. A node
        // press selects a note, so start only on exposed canvas pixels.
        const free = await map.evaluate(el => {
          const box = el.getBoundingClientRect();
          for (let y = 9; y < 140; y += 16) for (let x = 9; x < 208; x += 16) {
            const target = document.elementFromPoint(box.x + x, box.y + y);
            if (el.contains(target) && !target.closest('.graph-point')) return { x: box.x + x, y: box.y + y };
          }
        });
        assert.ok(free);
        ({ x, y } = free);
      }
      await page.mouse.move(x, y);
      await page.mouse.down();
      await map.evaluate(map => {
        const pan = map.querySelector('.graph-pan');
        const times = [], frames = [];
        let input, frame, pending;
        const receive = e => { input = e.timeStamp; };
        const events = ['pointerrawupdate', 'pointermove'];
        for (const type of events) map.addEventListener(type, receive, true);
        const observer = new MutationObserver(() => {
          if (input == null) return;
          times.push(performance.now() - input);
          pending = input;
          if (!frame) frame = requestAnimationFrame(() => {
            frames.push(performance.now() - pending);
            frame = null;
          });
        });
        observer.observe(pan, { attributeFilter:['style'] });
        window.finishDrag = () => {
          observer.disconnect();
          for (const type of events) map.removeEventListener(type, receive, true);
          delete window.finishDrag;
          const percentile = (a, p) => Math.round(100 * a.sort((x,y) => x-y)[Math.ceil(a.length*p)-1])/100;
          return { samples:times.length, frames:frames.length, medianMs:percentile(times,.5),
            p95Ms:percentile(times,.95), frameP95Ms:percentile(frames,.95) };
        };
      });
      const initial = await metrics();
      const began = performance.now();
      await page.mouse.move(x + dx, y + dy, {steps:36});
      await page.mouse.up();
      const elapsedMs = Math.round(performance.now() - began);
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const result = await page.evaluate(() => window.finishDrag());
      const done = await metrics();
      result.taskMs = Math.round(1000 * (done.TaskDuration - initial.TaskDuration));
      result.layouts = done.LayoutCount - initial.LayoutCount;
      assert.ok(result.samples && result.frames);
      await page.mouse.move(x + 148, y + 105);
      const final = await svg.boundingBox();
      assert.ok(Math.abs(final.x - box.x - dx) < 1 && Math.abs(final.y - box.y - dy) < 1);
      if (zoomed && root === path.resolve(__dirname, '..')) {
        // Both SVG layers must stay aligned without magnifying a bitmap.
        const size = await graph.locator('.graph-background').boundingBox();
        assert.ok(Math.abs(size.width - box.width * 3) < .5 && Math.abs(size.height - box.height * 3) < .5);
        const drift = await map.evaluate(el => {
          const lines = el.querySelector('.graph-context-lines').getScreenCTM();
          const nodes = el.querySelector('.graph-nodes > g').getScreenCTM();
          return Math.max(...['a','d','e','f'].map(k => Math.abs(nodes[k] - lines[k])));
        });
        assert.ok(drift < 0.5, 'background lost alignment: ' + drift);
      }
      await graph.getByRole('button', { name: '重置视图' }).click();
      return { ...result, elapsedMs };
    }
    const focused = await pan();
    focused.continuous = await continuousDrag();
    await toggle.click();
    await graph.locator('.graph-context-lines').waitFor();
    const segments = await graph.locator('.graph-context-lines').evaluate(el => el.getAttribute('d').split('M').length - 1);
    const overview = await pan();
    overview.continuous = await continuousDrag();
    overview.zoomed = await continuousDrag(true);
    await cdp.detach();
    await toggle.click();
    const point = svg.locator('.graph-point').nth(8);
    await point.focus();
    await page.keyboard.press('Enter');
    await svg.locator('.graph-point.selected').filter({ hasText: names[8] }).waitFor();
    if (path.resolve(__dirname, '..') === root) {
      // A pending capture loss must block even the first raw sample.
      const canvas = graph.locator('.graph-map');
      const area = await canvas.boundingBox();
      await canvas.evaluate(el => el.addEventListener('pointerdown', event => {
        el.dataset.testPointer = event.pointerId;
      }, { once:true }));
      await page.mouse.move(area.x + 8, area.y + 8);
      await page.mouse.down();
      await page.mouse.move(area.x + 48, area.y + 34, {steps:4});
      const beforeLoss = await svg.boundingBox();
      assert.ok(Math.abs(beforeLoss.x - area.x - 40) < 1);
      await canvas.evaluate(el => {
        el.releasePointerCapture(Number(el.dataset.testPointer));
        delete el.dataset.testPointer;
      });
      await page.mouse.move(area.x + 72, area.y + 62,{steps:3});
      await page.mouse.up();
      const afterLoss = await svg.boundingBox();
      assert.ok(Math.abs(beforeLoss.x - afterLoss.x) < 1 && Math.abs(beforeLoss.y - afterLoss.y) < 1);
      await graph.getByRole('button', { name:'重置视图' }).click();
      assert.equal(segments, 2485);
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
      assert.ok(elements < 650);
      if (process.env.INKSPACE_TEST_SCREENSHOTS) await page.screenshot({
        path: path.join(process.env.INKSPACE_TEST_SCREENSHOTS, 'dense-graph.png') });
      await toggle.click();
      await graph.locator('.graph-context-lines').waitFor();
      assert.equal(await graph.locator('.graph-context-lines').count(), 1);
      await toggle.click();
      await graph.getByRole('button', { name: '居中选中页面' }).click();
      const center = await graph.locator('.graph-map').boundingBox();
      await page.waitForFunction(({x,y}) => {
        const r = document.querySelector('.graph-point.selected .halo').getBoundingClientRect();
        return Math.abs(r.x + r.width / 2 - x) < 1 && Math.abs(r.y + r.height / 2 - y) < 1;
      }, {x:center.x+center.width/2,y:center.y+center.height/2});
      await graph.locator('.graph-map').focus();
      await page.keyboard.press('ArrowLeft');
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const moved = await svg.locator('.graph-point.selected .halo').boundingBox();
      assert.ok(Math.abs(moved.x + moved.width/2 - center.x - center.width/2 + 48) < 1);
      await page.keyboard.press('Home');
      const anchored = await svg.locator('.graph-point').nth(8).locator('.halo').boundingBox();
      const px = anchored.x + anchored.width / 2, py = anchored.y + anchored.height / 2;
      await page.mouse.move(px,py);
      await page.mouse.wheel(0,-120);
      await graph.getByText('112%', {exact:true}).waitFor();
      const afterZoom = await svg.locator('.graph-point').nth(8).locator('.halo').boundingBox();
      assert.ok(Math.abs(afterZoom.x + afterZoom.width / 2 - px) < 1 && Math.abs(afterZoom.y + afterZoom.height / 2 - py) < 1);
      await page.keyboard.press('Home');
      await page.keyboard.press('=');
      await graph.getByText('125%', {exact:true}).waitFor();
      await page.keyboard.press('-');
      await graph.getByText('100%', {exact:true}).waitFor();
      await page.keyboard.press('=');
      await page.keyboard.press('End');
      const centered = await svg.locator('.graph-point.selected .halo').boundingBox();
      await page.keyboard.press('0');
      await graph.getByText('100%', {exact:true}).waitFor();
      const kept = await svg.locator('.graph-point.selected .halo').boundingBox();
      for (const rect of [centered, kept]) {
        assert.ok(Math.abs(rect.x + rect.width / 2 - center.x - center.width / 2) < 1);
        assert.ok(Math.abs(rect.y + rect.height / 2 - center.y - center.height / 2) < 1);
      }
      await graph.getByRole('button',{name:'放大图谱'}).click();
      await graph.getByRole('button',{name:'还原图谱缩放'}).click();
      await graph.getByText('100%', {exact:true}).waitFor();
      await graph.getByLabel('搜索图谱').fill('观测站 72');
      await page.waitForFunction(() => document.querySelectorAll('.graph-point').length === 1);
      await graph.getByText('匹配 1 个页面').waitFor();
      await graph.getByRole('button', {name:'显示已选页面'}).click();
      await graph.locator('.graph-point.selected').filter({ hasText: names[8] }).waitFor();
      await graph.getByLabel('搜索图谱').fill('查无此页');
      const clear = graph.getByRole('button', { name:'清除筛选' });
      await clear.waitFor();
      if (process.env.INKSPACE_TEST_SCREENSHOTS) await page.screenshot({
        path: path.join(process.env.INKSPACE_TEST_SCREENSHOTS, 'graph-filter-empty.png') });
      await clear.click();
      assert.equal(await graph.getByLabel('搜索图谱').inputValue(), '');
      assert.equal(await canvas.getAttribute('data-panning'), null);
      await page.waitForFunction(() => document.querySelectorAll('.graph-point').length === 72);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 680));
      assert.ok(await graph.locator('.graph-bar').evaluate(el => el.scrollWidth <= el.clientWidth));
    }
    await page.keyboard.press('Escape');
    await page.locator('.home-link').click();
    await page.locator('.welcome-screen').waitFor();
    assert.deepEqual(errors, []);
    console.log('Dense measurements ' + JSON.stringify({ version, elements, privateMiB, ...focused, overview, segments }));
  } finally { await app.close(); }
}

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-density-'));
  try {
    const folder = path.join(temp, '观测记录');
    await fs.mkdir(folder);
    for (const name of names) {
      const links = names.filter(n => n !== name).map(n => '[[' + n + ']]').join(' ');
      await fs.writeFile(path.join(folder, name + '.md'), '# ' + name + '\n\n' + links);
    }
    const roots = process.argv.length > 2 ? process.argv.slice(2) : [path.join(__dirname, '..')];
    for (const [i, root] of roots.entries()) await measure(path.resolve(root), folder, path.join(temp, 'profile' + i));
  } finally { await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 }); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
