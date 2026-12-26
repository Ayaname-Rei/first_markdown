const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const snapshotName = /^\d{13}-[a-f0-9-]{36}\.md$/;
function retention(value) {
  return [3, 5, 10, 20].includes(value) ? value : 5;
}

function location(parent, custom) {
  return path.join(parent, custom ? '.inkspace-backups' : 'backups');
}

// A native picker grants access to a parent, never to an arbitrary child
// supplied by the renderer. Refuse junctions and don't recreate offline drives.
async function checkedDirectory(dir) {
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || await fs.realpath(dir) !== dir) {
    throw new Error('备份目录已变更，请重新选择。');
  }
}
async function ensureChild(parent, name) {
  const dir = path.join(parent, name);
  try { await fs.mkdir(dir, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  await checkedDirectory(dir);
  return dir;
}
function documentName(file) {
  const key = process.platform === 'win32' ? file.toLowerCase() : file;
  const id = createHash('sha256').update(key).digest('hex').slice(0, 20);
  return path.basename(file, path.extname(file)).slice(0, 56) + '-' + id;
}

function backupStore(defaultParent, preferences) {
  const parent = preferences.backupParent || defaultParent;
  const custom = Boolean(preferences.backupParent);
  const root = location(parent, custom);
  const limit = retention(preferences.backupKeep);
  async function directory(file) {
    await checkedDirectory(parent);
    const dir = await ensureChild(parent, path.basename(root));
    if (!file) return dir;
    const relative = path.relative(dir, file);
    if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
      throw new Error('备份目录内的文件不再重复备份。');
    }
    return ensureChild(dir, documentName(file));
  }
  async function list(file) {
    const dir = path.join(root, documentName(file));
    await checkedDirectory(parent);
    // Looking at settings while backups are disabled shouldn't create folders.
    try {
      await checkedDirectory(root);
      await checkedDirectory(dir);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const result = [];
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (!snapshotName.test(entry.name) || !entry.isFile()) continue;
      const stats = await fs.lstat(path.join(dir, entry.name));
      if (!stats.isFile() || stats.nlink !== 1) continue;
      result.push({ id: entry.name, time: Number(entry.name.slice(0, 13)), size: stats.size });
    }
    return result.sort((a, b) => b.time - a.time);
  }
  async function save(file, content) {
    const dir = await directory(file);
    const old = await list(file);
    const name = Math.max(Date.now(), (old[0]?.time || 0) + 1) + '-' + randomUUID() + '.md';
    const target = path.join(dir, name);
    const temp = target + '.tmp';
    // Never prune until the new standalone Markdown file is safely in place.
    await fs.writeFile(temp, content, { flag: 'wx', mode: 0o600, flush: true });
    await fs.rename(temp, target);
    for (const item of old.slice(limit - 1)) await fs.unlink(path.join(dir, item.id));
  }
  async function read(file, id) {
    if (!(await list(file)).some((item) => item.id === id)) throw new Error('未找到这份备份。');
    return fs.readFile(path.join(await directory(file), id), 'utf8');
  }
  return { root, directory, list, save, read };
}
module.exports = { backupStore, retention };
