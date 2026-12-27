// npm run build && node scripts/home-retention.cjs [built-app-directory]
// Isolated GC regression check. Keep forced collection out of the idle benchmark.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

// V8 abbreviates long strings in snapshots. Match a distinctive, multiline prefix
// of the body, never the filename, heading or a single visible CodeMirror line.
// The marker lives only on disk and in the test process, never in a page script.
const line = '沿溪向北，记录两岸植被与水位变化。返程时沿原路检查标记点，核对相机时间和路线图。\n';
const body = randomUUID() + '\n\n' + line.repeat(4);
const head = '# 观察笔记\n\n' + body;
const bytes = 4 * 1024 * 1024 - Buffer.byteLength(head);
const note = head + line.repeat(Math.floor(bytes / Buffer.byteLength(line))) + '.'.repeat(bytes % Buffer.byteLength(line));

async function retainsBody(page) {
  const cdp = await page.context().newCDPSession(page);
  const chunks = [];
  try {
    cdp.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => chunks.push(chunk));
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.takeHeapSnapshot');
    const { strings } = JSON.parse(chunks.join(''));
    return strings.some(value => value.includes(body));
  } finally {
    await cdp.detach();
  }
}

async function run() {
  const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
  const flags = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : [];
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-retention-'));
  const file = path.join(temp, '溪谷.md');
  const richFile = path.join(temp, '日记.md');
  let app;
  try {
    await fs.writeFile(file, note);
    assert.equal((await fs.stat(file)).size, 4 * 1024 * 1024);
    app = await electron.launch({
      executablePath: require('electron'),
      args: [...flags, '--user-data-dir=' + path.join(temp, 'profile'), root],
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const home = page.locator('.welcome-screen');
    await home.waitFor();
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, file);
    await page.getByRole('button', { name: '打开文件', exact: true }).click();
    await page.locator('.cm-content').waitFor();
    await page.locator('.reading-time').waitFor({ state: 'attached' });
    // A positive control ensures the snapshot format actually exposes this body.
    assert.equal(await retainsBody(page), true, 'Missing 4 MiB note in the open editor snapshot');
    await page.keyboard.press('Control+F4');
    await home.waitFor();
    await sleep(500);
    assert.equal(await retainsBody(page), false, 'Closed 4 MiB note still reachable from the home screen');
    assert.ok(await fs.readFile(file, 'utf8') === note, 'Opening the note modified its contents');

    // Exercise the rich editor's undo history and the deferred outline. The
    // document may be closed before the autosave debounce has fired.
    const rich = head + (line.trim().repeat(7) + '\n\n').repeat(80);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, richFile);
    for (const mode of ['read', 'immediate', 'brief', 'autosave']) {
      await fs.writeFile(richFile, rich);
      await page.getByRole('button', { name: '打开文件', exact: true }).click();
      const title = page.locator('.editor-content h1');
      await title.waitFor();
      if (mode === 'read') {
        assert.equal(await retainsBody(page), true, 'Missing rich editor note in the open snapshot');
      } else {
        await title.click();
        await page.keyboard.press('End');
        await page.keyboard.insertText('修订');
        if (mode === 'brief') await sleep(250);
        if (mode === 'autosave') await page.locator('.save-indicator.saved').waitFor();
      }
      await page.keyboard.press('Control+F4');
      await home.waitFor();
      await sleep(500);
      const saved = await fs.readFile(richFile, 'utf8');
      assert.ok(saved.startsWith(mode === 'read' ? '# 观察笔记\n' : '# 观察笔记修订\n'), mode + ': wrong heading');
      assert.equal(await retainsBody(page), false, mode + ': closed note retained');
    }
    assert.deepEqual(errors, []);
    console.log('Passed 4 MiB source and four rich editor release checks after Ctrl+F4.');
  } finally {
    await app?.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
