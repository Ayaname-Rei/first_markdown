const { watch } = require('node:fs');
const path = require('node:path');
const { assertRoot, isGrantedDocument, isMarkdownPath, shouldSkipDirectory, resolveInVault } = require('./vault.cjs');

// Watch loaded directories only. A standalone document gets one filtered
// parent watcher so replacing it atomically does not detach the subscription.
function liveWatch(send, observe = watch, limit = 512) {
  const handles = new Map();
  let root, single, epoch = 0;
  let timer, deadline, unknown = false, structure = false;
  const paths = new Set();
  function resetBatch() {
    clearTimeout(timer);
    clearTimeout(deadline);
    timer = deadline = null;
    paths.clear();
    unknown = structure = false;
  }
  function flush() {
    const batch = { root, single, paths: [...paths], unknown, structure };
    resetBatch();
    send(batch);
  }
  function close() {
    epoch++;
    for (const handle of handles.values()) handle.close();
    handles.clear();
    resetBatch();
    root = single = null;
  }
  function record(dir, event, name) {
    if (single) {
      if (name && (process.platform === 'win32' ? name.toLowerCase() !== single.toLowerCase() : name !== single)) return;
      paths.add(single);
    } else if (!name || /[\\/]/.test(name)) {
      unknown = structure = true;
    } else {
      if (!isMarkdownPath(name) && (event !== 'rename' || shouldSkipDirectory(name))) return;
      const note = dir ? dir + '/' + name : name;
      if (event === 'rename') {
        structure = true;
        // An old inode may remain watched after a directory was replaced.
        for (const [key, h] of handles) {
          if (key === note || key.startsWith(note + '/')) { h.close(); handles.delete(key); }
        }
      }
      if (paths.size < 256) paths.add(note);
      else unknown = structure = true;
    }
    clearTimeout(timer);
    timer = setTimeout(flush, 180);
    if (!deadline) deadline = setTimeout(flush, 750);
  }
  async function sync(next, file, directories) {
    if (next == null) { close(); return; }
    if (file) {
      if (typeof file !== 'string' || file !== path.basename(file) ||
          !isGrantedDocument(path.join(next, file))) throw new Error('请先打开此文档。');
    } else assertRoot(next);
    if (!Array.isArray(directories) || directories.length > 10001) throw new Error('无效的目录列表。');
    if (next !== root || file !== single) {
      close();
      root = next;
      single = file;
    }
    const token = ++epoch;
    const wanted = new Set(['', ...(file ? [] : directories.slice(0, limit - 1))]);
    for (const [key, handle] of handles) {
      if (!wanted.has(key)) { handle.close(); handles.delete(key); }
    }
    const missing = [...wanted].filter(key => !handles.has(key));
    for (let i = 0; i < missing.length && token === epoch; i += 8) {
      await Promise.all(missing.slice(i, i + 8).map(async dir => {
        try {
          if (dir && dir.split('/').some(shouldSkipDirectory)) return;
          const target = file
            ? path.dirname(await resolveInVault(next, file, { document: true }))
            : await resolveInVault(next, dir, { allowRoot: true });
          if (token !== epoch) return;
          const handle = observe(target, { persistent: false }, (event, name) => {
            if (handles.get(dir) === handle) record(dir, event, name);
          });
          handles.set(dir, handle);
          handle.on('error', () => {
            if (handles.get(dir) !== handle) return;
            handle.close();
            handles.delete(dir);
            send({ root, single, degraded: true, paths: [] });
          });
        } catch { /* A failed watch should not prevent opening the folder. */ }
      }));
    }
    return { count: handles.size, degraded: handles.size < wanted.size || directories.length >= limit };
  }
  return { sync, close };
}

module.exports = { liveWatch };
