// A small vault exercises real worker indexing, IPC, backups and preference reloads.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const pages = {
  '01 山野手记': '# 山野手记\n\n## 出发前\n\n路线从 [[溪谷路线]] 开始，沿途可查阅 [[植物图鉴|常见植物]] 和 [[观鸟记录]]。\n\n## 归来后\n\n整理照片，补充 [摄影笔记](摄影笔记.md) 和 [[自然观察]]。\n\n记录天气变化。\n',
  '溪谷路线': '[[01 山野手记]] · [[林间营地]] · [[地图索引]]',
  '植物图鉴': '[[自然观察]]、[[林间营地]]',
  '自然观察': '[[观鸟记录]]、[[植物图鉴]]、[[溪谷路线]]',
  '林间营地': '[[地图索引]]',
  '地图索引': '[[01 山野手记]]',
  '观鸟记录': '[[自然观察]]、[[摄影笔记]]',
  '摄影笔记': '[[相机设置]]',
  '相机设置': '[[镜头清单]]',
  '镜头清单': '[[摄影笔记]]',
  '行李清单': '[[01 山野手记]] 和 [[林间营地]]',
  '夏日书单': '没有关联的独立页面。\n\n~~~md\n[[01 山野手记]]\n~~~\n',
};

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkspace-studio-'));
  const folder = path.join(dir, '山野笔记');
  const parent = path.join(dir, '副本存储');
  const note = path.join(folder, '01 山野手记.md');
  const profile = path.join(dir, 'profile');
  const errors = [];
  const shotDir = process.env.INKSPACE_TEST_SCREENSHOTS;
  let app, page;
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const key = (keys) => page.keyboard.press(keys);
  const saved = () => page.locator('.save-indicator.saved').waitFor();
  const shot = async (name) => {
    if (!shotDir) return;
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(shotDir, name + '.png') });
  };
  async function start() {
    app = await electron.launch({
      executablePath: require('electron'),
      args: [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu'] : []),
        '--user-data-dir=' + profile, path.resolve(__dirname, '..')],
    });
    page = await app.firstWindow();
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(11000);
    await page.waitForSelector('.welcome-screen');
    await app.evaluate(({ dialog, BrowserWindow }, { folder, parent }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1360, 860);
      dialog.showOpenDialog = async (_, opts) => ({ canceled: false,
        filePaths: [opts.title === '选择备份位置' ? parent : folder] });
    }, { folder, parent });
    await click('打开文件夹');
    await page.locator('.editor-content h1').filter({ hasText: '山野手记' }).waitFor();
  }
  try {
    await fs.mkdir(folder);
    await fs.mkdir(parent);
    for (const [name, content] of Object.entries(pages)) {
      await fs.writeFile(path.join(folder, name + '.md'), name.startsWith('01') ? content : '# ' + name + '\n\n' + content + '\n');
    }
    await start();
    const back = () => page.getByRole('button', { name: '后退', exact: true });
    const forward = () => page.getByRole('button', { name: '前进', exact: true });
    assert.ok(await back().isDisabled() && await forward().isDisabled());
    const checkTheme = (id, mode) => page.waitForFunction(([id, mode]) => {
      const root = document.documentElement;
      return root.dataset.theme === mode && (root.dataset.palette || '') === id;
    }, [id, mode]);
    await click('设置');
    await click('秋笺');
    await click('深色');
    await checkTheme('autumn', 'dark');
    await click('跟随系统');
    await page.emulateMedia({ colorScheme: 'light' });
    await checkTheme('autumn', 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await checkTheme('autumn', 'dark');
    await click('浅色');
    await checkTheme('autumn', 'light');
    await page.emulateMedia({ colorScheme: null });
    await click('关闭设置');
    await page.waitForFunction(async () => {
      const prefs = await window.inkspace.getPreferences();
      return prefs.paletteId === 'autumn' && prefs.theme === 'light' && !prefs.palettes.length;
    });
    const links = page.locator('.link-panel');
    await links.getByText('行李清单').waitFor();
    assert.equal(await links.locator('.related').first().locator('button').count(), 3);
    assert.equal(await links.locator('.related').nth(1).locator('button').count(), 5);
    await shot('backlinks');
    await click('知识图谱');
    await page.locator('.graph-point.selected').waitFor();
    assert.equal(await page.locator('.graph-point').count(), 12);
    await shot('knowledge');
    await click('放大图谱');
    await page.locator('.graph-zoom').getByText('125%').waitFor();
    await click('重置视图');
    await page.getByLabel('搜索图谱').fill('溪谷');
    assert.equal(await page.locator('.graph-point').count(), 1);
    await click('选择节点 溪谷路线.md');
    await click('局部关系');
    assert.equal(await page.locator('.graph-point').count(), 5);
    await shot('local-graph');
    await click('打开页面');
    await page.locator('.editor-content h1').getByText('溪谷路线').waitFor();
    await page.locator('.editor-content .wiki-link').filter({ hasText: '01 山野手记' }).click();
    await page.locator('.editor-content h1').filter({ hasText: '山野手记' }).waitFor();

    await key('Control+Shift+f');
    const recent = page.getByRole('listbox', { name: '搜索文件' }).getByRole('option').first();
    await recent.locator('.recent-label').waitFor();
    assert.match(await recent.textContent(), /溪谷路线/);
    await key('Escape');

    // Graph and wiki jumps, tab switches and keyboard navigation use the same trail.
    await click('后退');
    await page.locator('.editor-content h1').getByText('溪谷路线').waitFor();
    await click('前进');
    await page.locator('.editor-content h1').filter({ hasText: '山野手记' }).waitFor();
    await key('F8');
    await page.locator('.document-navigation').waitFor({ state: 'detached' });
    await key('Alt+ArrowLeft');
    await page.locator('.editor-content h1').getByText('溪谷路线').waitFor();
    await key('Alt+ArrowRight');
    await page.locator('.editor-content h1').filter({ hasText: '山野手记' }).waitFor();
    await key('Escape');
    await page.locator('.tab-name').filter({ hasText: '溪谷路线' }).click();
    await page.locator('.editor-content h1').getByText('溪谷路线').waitFor();
    await key('Alt+ArrowLeft');
    await page.locator('.editor-content h1').filter({ hasText: '山野手记' }).waitFor();
    assert.ok(await forward().isEnabled());

    await click('自动备份');
    await click('更换位置');
    await page.locator('.backup-location span').filter({ hasText: '.inkspace-backups' }).waitFor();
    await page.getByLabel('保存时自动备份').check();
    await page.getByLabel('备份保留份数').selectOption('3');
    await click('立即备份');
    await page.locator('.backup-list button').first().waitFor();
    await click('关闭设置');
    await page.locator('.editor-content').press('Control+End');
    await click('插入双链');
    await page.getByRole('option').filter({ hasText: '夏日书单' }).click();
    await saved();
    const revised = await fs.readFile(note, 'utf8');
    assert.ok(revised.includes('[[夏日书单]]'), revised);
    await links.getByText('夏日书单').waitFor();
    await page.locator('.editor-content').press('Control+End');
    await page.keyboard.insertText(' 核对完毕');
    await saved();
    const latest = await fs.readFile(note, 'utf8');
    const root = path.join(parent, '.inkspace-backups');
    const destination = path.join(root, (await fs.readdir(root))[0]);
    const copies = await Promise.all((await fs.readdir(destination)).map((n) => fs.readFile(path.join(destination, n), 'utf8')));
    assert.equal(copies.length, 3);
    assert.ok(copies.includes(latest) && copies.includes(pages['01 山野手记']));
    await click('自动备份');
    await page.locator('.backup-list button').last().waitFor();
    await shot('backups');
    const recovered = path.join(dir, '恢复.md');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, recovered);
    await page.locator('.backup-list button').last().click();
    await page.getByText('已另存为新文件，原文未改动。').waitFor();
    assert.equal(await fs.readFile(recovered, 'utf8'), pages['01 山野手记']);
    assert.equal(await fs.readFile(note, 'utf8'), latest);
    await click('自定义主题');
    await click('远山');
    await page.getByLabel('主题名称').fill('月下山岚');
    await page.getByLabel('文字颜色').fill('#f4f6ff');
    assert.ok(await page.getByRole('button', { name: '保存并应用' }).isDisabled());
    await page.getByLabel('文字颜色').fill('#203553');
    await page.getByLabel('强调色').fill('#5e4db2');
    await click('保存并应用');
    await page.getByText('已应用「月下山岚」').waitFor();
    await shot('themes');
    await click('关闭设置');
    await shot('violet');
    await app.close();
    await start();
    assert.ok(await back().isDisabled() && await forward().isDisabled());
    const settings = await page.evaluate(() => window.inkspace.getPreferences());
    assert.ok(settings.backupEnabled && settings.backupKeep === 3);
    assert.equal(settings.palettes[0].name, '月下山岚');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.palette), settings.paletteId);
    await click('切换至深色');
    await checkTheme(settings.paletteId, 'dark');
    await click('切换至浅色');
    await checkTheme(settings.paletteId, 'light');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--paper')), '#f4f6ff');
    await key('Control+,');
    await click('自定义主题');
    await click('星夜');
    await click('保存并应用');
    await click('关闭设置');
    await page.locator('html[data-theme="dark"]').waitFor();
    await page.locator('.link-panel').getByText('夏日书单').waitFor();
    await key('Control+Alt+g');
    await page.locator('.graph-point.selected').waitFor();
    await shot('night-graph');
    await key('Escape');
    await click('预览');
    await page.locator('.markdown-preview a').filter({ hasText: '摄影笔记' }).click();
    await page.locator('.markdown-preview h1').filter({ hasText: '摄影笔记' }).waitFor();
    await click('源码');
    await page.locator('.cm-content').press('Control+End');
    await key('Control+Alt+k');
    await page.getByRole('option').filter({ hasText: '夏日书单' }).click();
    await saved();
    await page.locator('.link-panel').getByText('夏日书单').waitFor();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 680));
    await page.waitForFunction(() => window.innerWidth === 980);
    assert.ok(await page.locator('.document-topbar').evaluate(el => el.scrollWidth <= el.clientWidth));
    await click('知识图谱');
    await page.locator('.graph-point.selected').waitFor();
    await shot('small-graph');
    await key('Escape');
    await key('Control+,');
    await click('自定义主题');
    await click('删除主题');
    await click('确认删除主题');
    await click('关闭设置');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.palette), undefined);
    assert.deepEqual(errors, []);
    console.log('Passed backlinks, graph, navigation, standalone backups, restoration, custom themes and restart checks.');
  } catch (error) {
    console.error(errors, await page?.locator('.toast, [role="alert"]').allTextContents().catch(() => []));
    await shot('studio-failure').catch(() => {});
    throw error;
  } finally {
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app?.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
