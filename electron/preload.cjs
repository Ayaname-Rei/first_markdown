const { contextBridge, ipcRenderer, webFrame } = require('electron');

// Start disk I/O while Chromium loads the application scripts and CSS.
// Only the first path validated by the main process may be prefetched.
// Pass only plain metadata across the bridge. Keep the in-flight read in
// this world until the renderer asks for that exact path, then release it.
let prefetched;
let boot;
if (location.protocol === 'file:') {
  boot = ipcRenderer.invoke('app:startup').then(result => {
    const { request } = result;
    if (request?.vault && !request.error) {
      const { vault: { rootPath }, relativePath } = request;
      const read = ipcRenderer.invoke('vault:read-document', rootPath, relativePath);
      read.catch(() => {}); // The first readDocument reports the rejection.
      prefetched = { rootPath, relativePath, read };
    }
    return result;
  });
  boot.catch(() => {});
}
function startup() {
  const first = boot;
  boot = null;
  return first ?? ipcRenderer.invoke('app:startup');
}
function readDocument(rootPath, relativePath) {
  const first = prefetched;
  prefetched = null;
  if (first && first.rootPath === rootPath && first.relativePath === relativePath) return first.read;
  return ipcRenderer.invoke('vault:read-document', rootPath, relativePath);
}

contextBridge.exposeInMainWorld('inkspace', {
  isDesktop: true,
  chooseBackup: (reset) => ipcRenderer.invoke('backup:choose', reset),
  openBackups: () => ipcRenderer.invoke('backup:folder'),
  listBackups: (root, note) => ipcRenderer.invoke('backup:list', root, note),
  readBackup: (root, note, id) => ipcRenderer.invoke('backup:read', root, note, id),
  createBackup: (root, note, revision) => ipcRenderer.invoke('backup:create', root, note, revision),
  listHistory: (root, note) => ipcRenderer.invoke('history:list', root, note),
  readHistory: (root, note, id) => ipcRenderer.invoke('history:read', root, note, id),
  clearHistory: (root, note) => ipcRenderer.invoke('history:clear', root, note),
  // Transfer the validated bytes instead of serializing a larger Base64
  // string in the main process. FileReader creates the complete data URL
  // without a second JS string for the encoded payload.
  readImage: async (root, note, href, binary = false) => {
    const { type, bytes } = await ipcRenderer.invoke('image:read', root, note, href);
    // The interactive viewer owns short-lived Blob URLs. Only a standalone
    // export needs a persistent data URL embedded in the resulting file.
    if (binary) return { type, bytes };
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([bytes], { type: 'image/' + type }));
    });
  },
  storeImage: (root, note, bytes) => ipcRenderer.invoke('image:store', root, note, bytes),
  probeDocument: (root, note, revision) => ipcRenderer.invoke('vault:probe', root, note, revision),
  watchWorkspace: (root, file, directories) => ipcRenderer.invoke('vault:watch', root, file, directories),
  releasePageCache: () => webFrame.clearCache(),
  leaveWorkspace: () => ipcRenderer.send('vault:leave'),
  onWorkspaceChange: (callback) => {
    const listener = (_event, batch) => callback(batch);
    ipcRenderer.on('vault:changed', listener);
    return () => ipcRenderer.removeListener('vault:changed', listener);
  },
  readIndexed: (root, note) => ipcRenderer.invoke('search:read', root, note),
  filterIndex: (root, notes, term) => ipcRenderer.invoke('search:filter', root, notes, term),
  indexStats: () => ipcRenderer.invoke('search:stats'),
  clearIndex: () => ipcRenderer.invoke('search:clear'),
  selectVault: () => ipcRenderer.invoke('vault:select'),
  newDocument: () => ipcRenderer.invoke('document:new'),
  selectDocument: (read) => ipcRenderer.invoke('document:select', read === true),
  openRecentFile: (file) => ipcRenderer.invoke('document:open-recent', file),
  rememberDocument: (file) => ipcRenderer.invoke('document:remember', file),
  forgetRecent: (value, kind) => ipcRenderer.invoke('recent:forget', value, kind),
  openRecentVault: (rootPath) => ipcRenderer.invoke('vault:open-recent', rootPath),
  listDirectory: (root, folder) => ipcRenderer.invoke('vault:branch', root, folder),
  listVault: (rootPath) => ipcRenderer.invoke('vault:list', rootPath),
  readDocument,
  writeDocument: (rootPath, relativePath, content, revision) => ipcRenderer.invoke('vault:write-document', rootPath, relativePath, content, revision),
  saveDocumentAs: (rootPath, relativePath, content, copyOnly) => ipcRenderer.invoke('document:save-as', rootPath, relativePath, content, copyOnly),
  createDocument: (rootPath, folderPath, name, parentRelativePath, template) => ipcRenderer.invoke('vault:create-document', rootPath, folderPath, name, parentRelativePath, template),
  createFolder: (rootPath, folderPath, name) => ipcRenderer.invoke('vault:create-folder', rootPath, folderPath, name),
  renameNode: (rootPath, relativePath, name) => ipcRenderer.invoke('vault:rename-node', rootPath, relativePath, name),
  deleteNode: (rootPath, relativePath) => ipcRenderer.invoke('vault:delete-node', rootPath, relativePath),
  exportDocument: (request) => ipcRenderer.invoke('document:export', request),
  reveal: (rootPath, relativePath) => ipcRenderer.invoke('vault:reveal', rootPath, relativePath),
  openDefaultAppSettings: () => ipcRenderer.invoke('app:open-default-app-settings'),
  completeClose: () => ipcRenderer.invoke('app:complete-close'),
  startup,
  signalReady: () => ipcRenderer.send('app:renderer-ready'),
  getPreferences: () => ipcRenderer.invoke('preferences:get'),
  savePreferences: (changes) => ipcRenderer.invoke('preferences:save', changes),
  onCommand: (callback) => {
    const listener = (_event, command, payload) => callback(command, payload);
    ipcRenderer.on('inkspace:command', listener);
    return () => ipcRenderer.removeListener('inkspace:command', listener);
  },
  onOpenDocument: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on('inkspace:open-document', listener);
    return () => ipcRenderer.removeListener('inkspace:open-document', listener);
  },
  onRequestClose: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('inkspace:request-close', listener);
    return () => ipcRenderer.removeListener('inkspace:request-close', listener);
  },
});
