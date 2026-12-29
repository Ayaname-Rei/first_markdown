const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell } = require('electron');
const path = require('node:path');
const presets = require('./palettes.json');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

const {
  isMarkdownPath, isGrantedDocument, authorizedPath, writeChosenFile, safeLeafName, assertRoot, grantFolder, prepareDocumentOpen,
  resolveInVault, readDocument, writeDocument, createDocument, createFolder,
  renameNode, deleteNode, sameStamp,
} = require('./vault.cjs');
const { storeImage, readImage } = require('./images.cjs');
const { backupStore, retention } = require('./backups.cjs');
const { openHistory } = require('./history.cjs');
let searchDb;
let searchEnabled = true;
const index = () => searchDb ??= require('./search-index.cjs').searchIndex(path.join(app.getPath('userData'), 'search-v1.sqlite'));
const live = require('./live-watch.cjs').liveWatch(batch => {
  if (rendererReady && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('vault:changed', batch);
});
function stopWorkspace() {
  live.close();
  searchDb?.close();
  historyDb?.close();
  historyDb = null;
  lastWrite = null;
}
app.on('will-quit', stopWorkspace);
let historyDb;
const getHistory = () => historyDb ??= openHistory(path.join(app.getPath('userData'), 'history.sqlite'));
let lastWrite;

const { directorySnapshot } = require('./directory.cjs');
const MAX_EXPORT_TEXT_LENGTH = 5 * 1024 * 1024;
const DEFAULT_PREFERENCES = {
  theme: 'light',
  font: 'sans',
  textSize: 'normal',
  lineWidth: 'standard',
  sidebarOpen: true,
  recentVaults: [],
  recentFiles: [],
};

let mainWindow;
let rendererReady = false;
let closeApproved = false;
let nextOpenDocumentRequestId = 0;
const pendingOpenDocuments = [];

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

function markdownPathsFromCommandLine(commandLine) {
  if (!Array.isArray(commandLine)) return [];
  const paths = new Set();

  for (const argument of commandLine) {
    if (typeof argument !== 'string' || argument.startsWith('-') || !isMarkdownPath(argument)) continue;
    paths.add(path.resolve(argument));
  }

  return [...paths];
}

function preferencePath() {
  return path.join(app.getPath('userData'), 'preferences.json');
}

function recentPaths(items, files = false) {
  if (!Array.isArray(items)) return [];
  const paths = items.filter(item => typeof item === 'string' && path.isAbsolute(item)
    && (!files || isMarkdownPath(item)));
  return [...new Set(paths)].slice(0, 8);
}

function sanitizePreferences(value) {
  const source = value && typeof value === 'object' ? value : {};
  const theme = ['light', 'dark', 'system'].includes(source.theme) ? source.theme : DEFAULT_PREFERENCES.theme;
  const font = ['sans', 'display', 'serif'].includes(source.font) ? source.font : DEFAULT_PREFERENCES.font;
  const textSize = ['compact', 'normal', 'large'].includes(source.textSize) ? source.textSize : DEFAULT_PREFERENCES.textSize;
  const lineWidth = ['narrow', 'standard', 'wide'].includes(source.lineWidth) ? source.lineWidth : DEFAULT_PREFERENCES.lineWidth;
  const sidebarOpen = source.sidebarOpen !== false;
  const recentVaults = recentPaths(source.recentVaults);
  const recentFiles = recentPaths(source.recentFiles, true);

  const shortcuts = Object.fromEntries(Object.entries(source.shortcuts || {})
    .filter(([name, combo]) => name.length <= 48 && typeof combo === 'string' && combo.length < 40).slice(0, 64));
  const palettes = [];
  for (const item of Array.isArray(source.palettes) ? source.palettes.slice(0, 12) : []) {
    if (!item || typeof item.name !== 'string' || !item.name.trim() || typeof item.id !== 'string' ||
      !/^[\da-f-]{36}$/i.test(item.id) || palettes.some((p) => p.id === item.id)) continue;
    const { paper, ink, accent } = item;
    if ([paper, ink, accent].every((v) => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v))) {
      palettes.push({ id: item.id, name: item.name.trim().slice(0, 18), paper, ink, accent });
    }
  }
  const paletteId = [...presets, ...palettes].some((p) => p.id === source.paletteId) ? source.paletteId : '';
  const backupParent = typeof source.backupParent === 'string' && path.isAbsolute(source.backupParent) ? source.backupParent : '';
  return { theme, font, textSize, lineWidth, sidebarOpen, recentVaults, recentFiles, shortcuts, historyEnabled: source.historyEnabled !== false,
    fastOpen: source.fastOpen !== false,
    searchEnabled: source.searchEnabled !== false, watchEnabled: source.watchEnabled !== false,
    paletteId, palettes, backupParent, backupEnabled: source.backupEnabled === true, backupKeep: retention(source.backupKeep) };
}

async function getPreferences() {
  try {
    const raw = await fs.readFile(preferencePath(), 'utf8');
    return { ...DEFAULT_PREFERENCES, ...sanitizePreferences(JSON.parse(raw)) };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

// Serialize read/modify/write cycles so a rapid theme or font change cannot
// discard another preference, including a concurrently opened folder.
let preferenceWrites = Promise.resolve();
function savePreferences(changes) {
  const operation = preferenceWrites.then(async () => {
    const current = await getPreferences();
    const patch = typeof changes === 'function' ? changes(current) : changes;
    if (!patch) return current;
    const next = sanitizePreferences({ ...current, ...patch });
    await fs.mkdir(path.dirname(preferencePath()), { recursive: true });
    const temporary = preferencePath() + '.tmp';
    await fs.writeFile(temporary, JSON.stringify(next, null, 2), 'utf8');
    await fs.rename(temporary, preferencePath());
    return next;
  });
  preferenceWrites = operation.catch(() => undefined);
  return operation;
}

function rememberRecent(key, value) {
  return savePreferences(current => current[key][0] === value ? null : { [key]: [value, ...current[key]] });
}

async function forgetRecent(value, kind) {
  const key = kind === 'file' ? 'recentFiles' : 'recentVaults';
  await savePreferences(current => ({ [key]: current[key].filter(item => item !== value) }));
}

async function getVault(rootPath) {
  const root = assertRoot(rootPath);
  return { rootPath: root, tree: await directorySnapshot(root) };
}

async function openVaultDialog() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '打开文件夹',
    properties: ['openDirectory', 'createDirectory'],
  });

  if (result.canceled || !result.filePaths[0]) return null;
  return rememberAndList(await grantFolder(result.filePaths[0]));
}

async function openRecentVault(rootPath) {
  await preferenceWrites;
  const { recentVaults } = await getPreferences();
  if (!recentVaults.includes(rootPath)) throw new Error('请重新选择此文件夹。');
  // Validate the canonical path at the point of granting access. A recent
  // folder must never silently grant access to the target of a new junction.
  const root = await grantFolder(rootPath, { recent: true });
  if (recentVaults[0] === root) return getVault(root);
  return rememberAndList(root);
}

async function rememberAndList(root) {
  // Directory enumeration and saving the shortcut are independent after authorization.
  const [vault] = await Promise.all([getVault(root), rememberRecent('recentVaults', root)]);
  return vault;
}

async function newDocumentDialog() {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '新建文档',
    defaultPath: path.join(app.getPath('documents'), '未命名.md'),
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
  });
  if (result.canceled || !result.filePath) return null;
  if (!isMarkdownPath(result.filePath)) throw new Error('请使用 .md 或 .markdown 扩展名。');
  await fs.writeFile(result.filePath, '', { flag: 'wx' });
  return prepareDocumentOpen(result.filePath);
}

async function openDocumentDialog(_event, readNow) {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '打开 Markdown 文件',
    properties: ['openFile'],
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
  });

  if (result.canceled || !result.filePaths[0]) return null;
  return openSingleFile(result.filePaths[0], readNow);
}

async function openSingleFile(file, readNow, recent = false) {
  if (recent) {
    await preferenceWrites;
    const { recentFiles } = await getPreferences();
    if (!recentFiles.includes(file)) throw new Error('请重新选择此文件。');
  }
  const request = await prepareDocumentOpen(file, { recent });
  if (readNow === true) request.initialRead = await readDocument(request.vault.rootPath, request.relativePath);
  return request;
}

async function saveDocumentAs(rootPath, relativePath, content, copyOnly) {
  // Saving a copy must still work when the source was removed outside Inkspace.
  const sourcePath = authorizedPath(rootPath, relativePath, { document: true });
  if (typeof content !== 'string') throw new Error('文档内容必须为文本。');

  const result = await dialog.showSaveDialog(mainWindow, {
    title: copyOnly ? '另存副本' : '另存为',
    defaultPath: copyOnly ? sourcePath.replace(/\.(md|markdown)$/i, ' - 副本.$1') : sourcePath,
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
    properties: ['showOverwriteConfirmation'],
  });

  if (result.canceled || !result.filePath) return null;
  const destination = path.resolve(result.filePath);
  if (!isMarkdownPath(destination)) throw new Error('请使用 .md 或 .markdown 扩展名。');

  if (copyOnly) {
    try {
      await fs.writeFile(destination, content, { flag: 'wx' });
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error('副本不能覆盖已有文件，请选择新的文件名。');
      throw error;
    }
  } else {
    await writeChosenFile(destination, content);
  }
  return prepareDocumentOpen(destination);
}

function exportFilename(defaultName, extension) {
  const source = typeof defaultName === 'string' ? path.basename(defaultName) : 'Untitled';
  const stem = source.replace(/\.(md|markdown|html|pdf)$/i, '') || 'Untitled';
  return `${safeLeafName(stem)}${extension}`;
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

const codeStyles = require('node:fs').readFileSync(path.join(__dirname, 'code-colors.css'), 'utf8');

function createExportHtml(title, contentHtml) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"><title>${escapeHtml(title)}</title><style>body{max-width:820px;margin:48px auto;padding:0 42px;color:#37352f;background:#fff;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Microsoft YaHei UI","Noto Sans CJK SC",sans-serif}img{max-width:100%;height:auto}h1{font-size:2em;margin:0 0 .7em}h2{margin-top:1.8em}h3{margin-top:1.45em}h4,h5,h6{margin-top:1.25em}a{color:#2383e2;text-decoration:underline}blockquote{margin:1.2em 0;padding-left:1em;border-left:3px solid #d9d9d7;color:#787774}pre{overflow:auto;padding:14px;border-radius:3px;background:#f7f7f5}code{font-family:"Cascadia Mono",Consolas,monospace}table{width:100%;border-collapse:collapse}td,th{padding:7px 9px;border:1px solid #e9e9e7;text-align:left}th{background:#f7f7f5}.math-inline{display:inline-block;font-family:"Cambria Math","STIX Two Math",serif;vertical-align:-.12em}.math-block{display:block;overflow-x:auto;margin:1.25em 0;padding:.75em 1em;border:1px solid #e9e9e7;border-radius:4px;background:#f7f7f5;text-align:center}.math-block math{font-size:1.08em}.markdown-frontmatter{display:grid;gap:4px;margin:0 0 1.5em;padding:10px 12px;border:1px solid #e9e9e7;border-left:3px solid #2383e2;border-radius:4px;background:#fafaf9;font-size:12px}.markdown-frontmatter div{display:flex;gap:10px}.markdown-frontmatter span{min-width:86px;font-weight:650;color:#787774}.markdown-frontmatter code{background:transparent}.markdown-callout{margin:1.15em 0;padding:11px 13px;border:1px solid #e9e9e7;border-left:3px solid #2383e2;border-radius:4px;background:#fafaf9}.markdown-callout>strong{display:block;margin-bottom:5px;color:#2383e2;font-size:12px;text-transform:uppercase}.markdown-callout>div>:first-child{margin-top:0}.markdown-callout>div>:last-child{margin-bottom:0}.callout-tip,.callout-success{border-left-color:#54a77f}.callout-warning,.callout-caution{border-left-color:#c78635}.markdown-footnotes{margin-top:2.2em;padding-top:.8em;border-top:1px solid #e9e9e7;color:#787774;font-size:.86em}@page{size:A4;margin:18mm}@media print{body{max-width:none;margin:0;padding:0}}${codeStyles}</style></head><body>${contentHtml}</body></html>`;
}

async function chooseExportPath(defaultName, extension, label) {
  const filename = exportFilename(defaultName, extension);
  const result = await dialog.showSaveDialog(mainWindow, {
    title: `导出 ${label}`,
    defaultPath: path.join(app.getPath('documents'), filename),
    filters: [{ name: label, extensions: [extension.slice(1)] }],
  });
  if (result.canceled || !result.filePath) return null;
  if (path.extname(result.filePath).toLowerCase() !== extension) throw new Error('文件扩展名与导出格式不符。');
  return result.filePath;
}

async function exportMarkdown(defaultName, content) {
  const destination = await chooseExportPath(defaultName, '.md', 'Markdown');
  if (!destination) return null;
  await writeChosenFile(destination, String(content || ''));
  return destination;
}

async function exportHtml(defaultName, title, contentHtml) {
  const destination = await chooseExportPath(defaultName, '.html', 'HTML');
  if (!destination) return null;
  await writeChosenFile(destination, createExportHtml(title, contentHtml));
  return destination;
}

async function exportPdf(defaultName, title, contentHtml) {
  const destination = await chooseExportPath(defaultName, '.pdf', 'PDF');
  if (!destination) return null;
  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      // Only embedded image data is allowed by the export CSP.
      images: true,
      javascript: false,
      nodeIntegration: false,
      partition: `inkspace-export-${process.pid}-${Date.now()}`,
      sandbox: true,
      webSecurity: true,
    },
  });

  try {
    const exportSession = printWindow.webContents.session;
    exportSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    exportSession.webRequest.onBeforeRequest(
      { urls: ['file://*/*', 'http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (_details, callback) => callback({ cancel: true }),
    );
    printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    printWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    printWindow.webContents.on('will-redirect', (event) => event.preventDefault());
    // Chromium truncates large data: navigations, including valid documents
    // with a few embedded images. Serve the page in this private session only.
    const url = 'inkspace-print://local/document';
    exportSession.protocol.handle('inkspace-print', (request) => request.url === url
      ? new Response(createExportHtml(title, contentHtml), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      : new Response(null, { status: 404 }));
    await printWindow.loadURL(url);
    const pdf = await printWindow.webContents.printToPDF({ pageSize: 'A4', preferCSSPageSize: true, printBackground: true });
    await writeChosenFile(destination, pdf);
    return destination;
  } finally {
    if (!printWindow.isDestroyed()) {
      printWindow.webContents.session.protocol.unhandle('inkspace-print');
      printWindow.destroy();
    }
  }
}

function validateExportRequest(request) {
  if (!request || typeof request !== 'object') throw new Error('无效的导出请求。');
  const format = request.format;
  if (!['md', 'html', 'pdf'].includes(format)) throw new Error('不支持此导出格式。');
  const name = typeof request.name === 'string' ? request.name : 'Untitled';
  const title = typeof request.title === 'string' ? request.title : 'Untitled';
  const markdown = typeof request.markdown === 'string' ? request.markdown : '';
  const html = typeof request.html === 'string' ? request.html : '';
  if (name.length > 160 || title.length > 320 || markdown.length > MAX_EXPORT_TEXT_LENGTH || html.length > MAX_EXPORT_TEXT_LENGTH) {
    throw new Error('文档或标题过长，无法一次导出。');
  }
  return { format, name, title, markdown, html };
}

async function exportDocument(request) {
  const payload = validateExportRequest(request);
  if (payload.format === 'md') return exportMarkdown(payload.name, payload.markdown);
  if (payload.format === 'html') return exportHtml(payload.name, payload.title, payload.html);
  return exportPdf(payload.name, payload.title, payload.html);
}

function sendCommand(command, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('inkspace:command', command, payload);
}

function sendOpenDocument(request) {
  if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('inkspace:open-document', request);
    return;
  }
  pendingOpenDocuments.push(request);
}

// Validate independently, deliver in request order even when a later file
// is on a faster drive. Only paths and errors pass through this queue.
let delivery = Promise.resolve();
function queueOpenDocument(filePath) {
  const id = ++nextOpenDocumentRequestId;
  const checked = prepareDocumentOpen(filePath).then(
    request => ({ id, ...request }),
    error => ({ error: error.message || '无法打开此文件。', name: path.basename(filePath) }),
  );
  delivery = delivery.then(() => checked).then(sendOpenDocument);
  return delivery;
}

function queueMarkdownPaths(commandLine) {
  for (const filePath of markdownPathsFromCommandLine(commandLine)) {
    void queueOpenDocument(filePath);
  }
}

async function openDefaultAppSettings() {
  if (process.platform !== 'win32') throw new Error('仅 Windows 支持设置默认应用。');
  await shell.openExternal('ms-settings:defaultapps');
  return true;
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// The renderer owns remappable shortcuts, including file operations. Native
// accelerators would otherwise swallow key presses before recording or dispatch.
function createApplicationMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: '文件',
      submenu: [
        { label: '打开 Markdown 文件...', click: () => sendCommand('open-file') },
        { label: '打开文件夹...', click: () => sendCommand('open-folder') },
        { label: '新建文档', click: () => sendCommand('new-note') },
        { label: '新建文件夹', click: () => sendCommand('new-folder') },
        { type: 'separator' },
        { label: '保存', click: () => sendCommand('save') },
        { label: '另存为...', click: () => sendCommand('save-as') },
        { label: '在资源管理器中显示', click: () => sendCommand('reveal-active-document') },
        { type: 'separator' },
        { label: '导出 Markdown...', click: () => sendCommand('export-markdown') },
        { label: '导出 HTML...', click: () => sendCommand('export-html') },
        { label: '导出 PDF...', click: () => sendCommand('export-pdf') },
        { type: 'separator' },
        { label: '设置 Markdown 默认应用...', click: () => sendCommand('open-default-app-settings') },
        { type: 'separator' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
    {
      label: '编辑',
      submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }],
    },
    {
      label: '视图',
      submenu: [
        ...(!app.isPackaged ? [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }] : []),
        { role: 'togglefullscreen', label: '切换全屏' },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

function createWindow(direct = false) {
  const entryPath = path.join(__dirname, '..', 'dist', direct ? 'document.html' : 'index.html');
  const entryUrl = pathToFileURL(entryPath).href;
  const windowIcon = app.isPackaged ? undefined : path.join(__dirname, '..', 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 960,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: presets[0][nativeTheme.shouldUseDarkColors ? 'dark' : 'light'].paper,
    icon: windowIcon,
    show: false,
    title: 'Inkspace',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  closeApproved = false;
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.on('render-process-gone', stopWorkspace);
  mainWindow.webContents.on('did-start-loading', () => {
    stopWorkspace();
    rendererReady = false;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== entryUrl) event.preventDefault();
  });
  mainWindow.webContents.on('will-redirect', (event) => event.preventDefault());
  mainWindow.on('close', (event) => {
    if (closeApproved || !rendererReady) return;
    event.preventDefault();
    mainWindow.webContents.send('inkspace:request-close');
  });
  mainWindow.on('closed', () => {
    stopWorkspace();
    mainWindow = null;
    rendererReady = false;
  });
  mainWindow.loadFile(entryPath);
}

app.on('second-instance', (_event, commandLine) => {
  focusMainWindow();
  queueMarkdownPaths(commandLine);
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  void queueOpenDocument(filePath);
});

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  const startupWrites = preferenceWrites;
  let initial = await getPreferences();
  searchEnabled = initial.searchEnabled !== false;
  nativeTheme.themeSource = initial.theme;
  if (process.platform === 'win32') app.setAppUserModelId('com.inkspace.local');
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }),
  );
  ipcMain.handle('image:read', (_event, root, note, href) => readImage(root, note, href));
  ipcMain.handle('image:store', (_event, root, note, bytes) => storeImage(root, note, bytes));
  // Atomic replacements and incremental autosaves both emit native events.
  // Skip re-reading a large acknowledged write only if the open handle stamp
  // still matches the named file. This fast path is never used to permit a save.
  ipcMain.handle('vault:probe', async (_event, root, note, revision) => {
    const last = lastWrite;
    if (last?.root === root && last.note === note && last.revision === revision) {
      const file = await resolveInVault(root, note, { document: true });
      const current = await fs.lstat(file, { bigint: true });
      if (current.isFile() && sameStamp(last.stat, current)) return { revision };
    }
    const payload = await readDocument(root, note);
    return payload.revision === revision ? { revision } : payload;
  });
  ipcMain.handle('vault:watch', (_event, root, file, directories) => live.sync(root, file, directories));
  ipcMain.on('vault:leave', stopWorkspace);
  ipcMain.handle('search:read', (_event, root, note) =>
    readDocument(assertRoot(root), note, searchEnabled ? index().writer() : null, { contentOnly: true }));
  ipcMain.handle('search:filter', (_event, root, notes, term) =>
    searchEnabled ? index().filter(root, notes, term) : { excluded: [], disabled: true });
  ipcMain.handle('search:stats', () => index().stats());
  ipcMain.handle('search:clear', () => index().clear());
  ipcMain.handle('vault:select', openVaultDialog);
  ipcMain.handle('vault:open-recent', (_event, rootPath) => openRecentVault(rootPath));
  ipcMain.handle('vault:list', (_event, rootPath) => getVault(rootPath));
  ipcMain.handle('vault:branch', (_event, root, folder) => directorySnapshot(root, folder));
  ipcMain.handle('document:select', openDocumentDialog);
  ipcMain.handle('document:open-recent', (_event, file) => openSingleFile(file, true, true));
  ipcMain.handle('document:remember', async (_event, file) => {
    if (!isGrantedDocument(file)) throw new Error('请先选择此文件。');
    await rememberRecent('recentFiles', file);
  });
  ipcMain.handle('recent:forget', (_event, value, kind) => forgetRecent(value, kind));
  ipcMain.handle('document:new', newDocumentDialog);
  ipcMain.handle('vault:read-document', (_event, rootPath, relativePath) => readDocument(rootPath, relativePath));
  for (const action of ['list', 'read', 'clear']) {
    ipcMain.handle('history:' + action, async (_event, root, note, id) => {
      const file = await resolveInVault(root, note, { document: true });
      return getHistory()[action](file, id);
    });
  }
  const backups = (settings) => backupStore(app.getPath('userData'), settings);
  ipcMain.handle('backup:choose', async (_event, reset) => {
    let backupParent = '';
    if (!reset) {
      const picked = await dialog.showOpenDialog(mainWindow, { title: '选择备份位置', properties: ['openDirectory', 'createDirectory'] });
      if (picked.canceled || !picked.filePaths[0]) return null;
      backupParent = await fs.realpath(picked.filePaths[0]);
    }
    await backups({ backupParent }).directory();
    await savePreferences({ backupParent });
    return { backupParent };
  });
  ipcMain.handle('backup:folder', async () => {
    await preferenceWrites;
    const store = backups(await getPreferences());
    if (await shell.openPath(await store.directory())) throw new Error('无法打开备份目录。');
  });
  for (const action of ['list', 'read', 'create']) {
    ipcMain.handle('backup:' + action, async (_event, root, note, id) => {
      await preferenceWrites;
      const store = backups(await getPreferences());
      const file = await resolveInVault(root, note, { document: true });
      if (action === 'create') {
        const saved = await readDocument(root, note);
        if (saved.revision !== id) throw new Error('磁盘文件已变化，请核对内容后再备份。');
        await store.save(file, saved.content);
        return store.list(file);
      }
      return store[action](file, id);
    });
  }
  ipcMain.handle('vault:write-document', async (_event, root, note, content, revision) => {
    await preferenceWrites;
    const settings = await getPreferences();
    return writeDocument(root, note, content, revision,
      settings.historyEnabled === false ? null : (file, bytes) => getHistory().save(file, bytes),
      settings.backupEnabled ? (file, bytes) => backups(settings).save(file, bytes) : null,
      (stat, revision) => { lastWrite = { root, note, revision, stat }; });
  });
  ipcMain.handle('document:save-as', (_event, rootPath, relativePath, content, copyOnly) => saveDocumentAs(rootPath, relativePath, content, copyOnly));
  ipcMain.handle('vault:create-document', (_event, rootPath, folderPath, name, parentRelativePath, template) => createDocument(rootPath, folderPath, name, parentRelativePath, template));
  ipcMain.handle('vault:create-folder', (_event, rootPath, folderPath, name) => createFolder(rootPath, folderPath, name));
  ipcMain.handle('vault:rename-node', async (_event, root, note, name) => {
    const result = await renameNode(root, note, name);
    if (note !== result.relativePath) {
      try { getHistory().move(path.join(root, note), path.join(root, result.relativePath), result.isFile); }
      catch { result.historyIssue = '文件已重命名，历史版本迁移失败。'; }
    }
    return result;
  });
  ipcMain.handle('vault:delete-node', async (_event, root, note) => {
    const isFile = await deleteNode(root, note, (file) => shell.trashItem(file));
    try { getHistory().move(path.join(root, note), null, isFile); }
    catch { return { historyIssue: '文件已移至回收站，历史版本清理失败。' }; }
    return {};
  });
  ipcMain.handle('document:export', (_event, request) => exportDocument(request));
  ipcMain.handle('vault:reveal', async (_event, rootPath, relativePath) => {
    const file = await resolveInVault(rootPath, relativePath, { allowRoot: true, document: isMarkdownPath(relativePath) });
    shell.showItemInFolder(file);
  });
  ipcMain.handle('app:open-default-app-settings', openDefaultAppSettings);
  ipcMain.handle('app:complete-close', () => {
    closeApproved = true;
    mainWindow?.close();
    return true;
  });
  ipcMain.on('app:renderer-ready', () => {
    rendererReady = true;
    while (pendingOpenDocuments.length) {
      const request = pendingOpenDocuments.shift();
      sendOpenDocument(request);
    }
  });
  // Hand off one validated path with the first preferences response.
  // Keep content out of the launch queue. Subsequent requests still wait
  // for the renderer's save-before-switch chain and ready signal.
  let firstFile;
  ipcMain.handle('app:startup', async () => {
    if (firstFile) {
      // The renderer can beat realpath/stat to startup. Give the first
      // request a bounded head start without hanging home on a slow drive.
      let timer;
      await Promise.race([firstFile, new Promise(resolve => { timer = setTimeout(resolve, 350); })]);
      clearTimeout(timer);
      firstFile = null;
    }
    await preferenceWrites;
    // The window already read its theme. Reuse that snapshot once unless
    // preferences have changed in the meantime. Reloads must read again.
    const preferences = initial && preferenceWrites === startupWrites ? initial : await getPreferences();
    initial = null;
    return { preferences, request: pendingOpenDocuments.shift() };
  });
  ipcMain.handle('preferences:get', async () => {
    await preferenceWrites;
    return getPreferences();
  });
  // General preference edits cannot grant access to files or folders.
  ipcMain.handle('preferences:save', async (_event, changes) => {
    const { recentVaults, recentFiles, backupParent, ...display } = changes;
    const saved = await savePreferences(display);
    if (display.searchEnabled !== undefined) {
      searchEnabled = saved.searchEnabled;
      if (!searchEnabled) searchDb?.close();
    }
    if (display.theme) nativeTheme.themeSource = saved.theme;
    return saved;
  });

  const files = markdownPathsFromCommandLine(process.argv);
  // Resolve the file association while the native window is constructed.
  for (const file of files) {
    const queued = queueOpenDocument(file);
    firstFile ??= queued;
  }
  createWindow(files.length > 0);
  createApplicationMenu();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
