const { materialize, applyChange } = require('./save-range.cjs');
const path = require('node:path');
const fs = require('node:fs/promises');
const { isUtf8 } = require('node:buffer');

const { createHash, randomUUID } = require('node:crypto');
const revision = (data) => createHash('sha256').update(data).digest('hex');

const folders = new Set();
const documents = new Set();
const isGrantedDocument = file => documents.has(file);
const isMarkdownPath = (filePath) => /\.(md|markdown)$/i.test(filePath);
const relativeToVault = (root, file) => path.relative(root, file).split(path.sep).join('/');

function safeLeafName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 160 || /[<>:"/\\|?*\u0000-\u001f]|[. ]$/.test(name)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) {
    throw new Error('名称无效，请检查长度、特殊字符或系统保留名称。');
  }
  return name;
}

function pageChildrenFolder(filePath) {
  const stem = path.basename(filePath, path.extname(filePath));
  if (stem.startsWith('.') || /[. ]$/.test(stem)) throw new Error('此文件名不能用于管理子页面。');
  return path.join(path.dirname(filePath), safeLeafName(stem));
}

function assertRoot(root) {
  if (!folders.has(root)) throw new Error('请先打开此文件夹。');
  return root;
}

async function grantFolder(folder, { recent = false } = {}) {
  const root = await fs.realpath(folder);
  if (recent && root !== folder) throw new Error('请重新选择此文件夹。');
  if (!(await fs.stat(root)).isDirectory()) throw new Error('所选位置不是文件夹。');
  folders.add(root);
  return root;
}

// Opening a single file must not grant access to its siblings or scan its parent.
async function prepareDocumentOpen(file, { recent = false } = {}) {
  if (typeof file !== 'string' || !isMarkdownPath(file)) throw new Error('请选择 Markdown 文件。');
  const absolutePath = await fs.realpath(file);
  // A recorded path may now be a symlink or sit below a replaced junction.
  if (recent && absolutePath !== file) throw new Error('文档位置已更改，请重新选择文件。');
  const stats = await fs.stat(absolutePath);
  if (!stats.isFile() || !isMarkdownPath(absolutePath)) throw new Error('请选择 Markdown 文件。');
  documents.add(absolutePath);
  const rootPath = path.dirname(absolutePath);
  const relativePath = path.basename(absolutePath);
  const item = { kind: 'file', name: relativePath, relativePath, modifiedAt: stats.mtimeMs, size: stats.size };
  const tree = { kind: 'folder', name: path.basename(rootPath), relativePath: '', children: [item] };
  return { vault: { rootPath, tree, singleFile: true, filePath: absolutePath }, relativePath };
}

async function statIfPresent(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

// IPC uses slash-separated relative paths. Check authority before touching the filesystem.
function authorizedPath(root, relativePath, { document = false, allowRoot = false } = {}) {
  if (typeof root !== 'string' || typeof relativePath !== 'string') throw new Error('路径无效。');
  const parts = relativePath === '' ? [] : relativePath.split('/');
  if ((!allowRoot && !parts.length) || parts.some((part) => !part || /[\\:\0]|[. ]$/.test(part))) {
    throw new Error('路径无效。');
  }
  const target = path.join(root, ...parts);
  if (!document || !documents.has(target)) assertRoot(root);
  if (document && !isMarkdownPath(target)) throw new Error('仅支持 Markdown 文件。');
  return target;
}

async function resolveInVault(root, relativePath = '', options) {
  return (await inspectPath(root, relativePath, options)).target;
}

// Index freshness checks need the final lstat with nanosecond timestamps.
// Reuse the same check that rejects symlinks instead of statting twice.
async function inspectPath(root, relativePath, options, precise = false) {
  const target = authorizedPath(root, relativePath, options);
  // A junction or symlink may have appeared since the tree scan.
  const parts = relativePath === '' ? [] : relativePath.split('/');
  if (await fs.realpath(root) !== root) throw new Error('文件夹位置已更改，请重新打开。');
  let current = root;
  let stat;
  for (const part of parts) {
    current = path.join(current, part);
    stat = await fs.lstat(current, { bigint: precise && current === target });
    if (stat.isSymbolicLink()) throw new Error('不能操作符号链接或目录联接。');
  }
  return { target, stat };
}

async function documentStat(root, relativePath) {
  return (await inspectPath(root, relativePath, { document: true }, true)).stat;
}

function unchanged(current, original) {
  return current?.isFile() && current.nlink === 1 && current.dev === original.dev
    && current.ino === original.ino && current.size === original.size
    && current.mtimeMs === original.mtimeMs && current.ctimeMs === original.ctimeMs;
}

// Full saves are staged on the destination volume. Only replace after the
// temporary file is durable and the named target still matches the open file.
async function replaceDocument(file, bytes, original, expectedRevision) {
  const temp = path.join(path.dirname(file), '.inkspace-' + randomUUID() + '.tmp');
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    let saved;
    try {
      await handle.writeFile(bytes);
      if (process.platform !== 'win32') await handle.chmod(original.mode & 0o777);
      await handle.sync();
      saved = await handle.stat();
    } finally {
      await handle.close();
    }
    if (!unchanged(await statIfPresent(file), original)) return null;
    if (expectedRevision && revision(await fs.readFile(file)) !== expectedRevision) return null;
    if (!unchanged(await statIfPresent(file), original)) return null;
    await fs.rename(temp, file);
    return saved;
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function writeChosenFile(destination, contents) {
  const stats = await statIfPresent(destination);
  if (stats && (!stats.isFile() || stats.nlink !== 1)) throw new Error('请选择普通文件或新的文件名。');
  if (!stats) return fs.writeFile(destination, contents, { flag: 'wx' });
  await fs.access(destination, fs.constants.W_OK);
  if (!await replaceDocument(destination, contents, stats)) throw new Error('目标文件已变更，请重新选择。');
}

function sameStamp(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

async function readDocument(root, relativePath, index, { contentOnly = false } = {}) {
  const file = await resolveInVault(root, relativePath, { document: true });
  const handle = await fs.open(file, 'r');
  try {
    const stats = await handle.stat({ bigint: Boolean(index) });
    if (!stats.isFile()) throw new Error('请选择 Markdown 文件。');
    const before = index && stats.size <= 256 * 1024 ? stats : null;
    const bytes = await handle.readFile();
    if (!isUtf8(bytes)) throw new Error('此文件不是有效的 UTF-8 文本，请转换编码后再打开。');
    const content = bytes.toString('utf8');
    if (before) {
      const after = await handle.stat({ bigint: true });
      if (before.size === BigInt(bytes.length) && sameStamp(before, after)) index(file, content, after);
    }
    if (contentOnly) return { content };
    return { content, revision: revision(bytes), modifiedAt: index ? Number(stats.mtimeNs) / 1e6 : stats.mtimeMs, size: Number(stats.size) };
  } finally {
    await handle.close();
  }
}

async function writeDocument(root, relativePath, content, expectedRevision, saveHistory, saveBackup, acknowledge) {
  let handle;
  try {
    const file = await resolveInVault(root, relativePath, { document: true });
    // r+ never recreates a note removed while an autosave was pending.
    handle = await fs.open(file, 'r+');
    const stats = await handle.stat();
    if (!stats.isFile() || stats.nlink !== 1) throw new Error('不能写入此文件，请另存为。');
    // Check the bytes, not just timestamp/size. Also verify the path still names
    // this handle: sync clients often replace a file instead of editing in place.
    const disk = await handle.readFile();
    const current = await fs.lstat(file);
    if (!unchanged(current, stats) || current.size !== disk.length || revision(disk) !== expectedRevision) {
      return { conflict: true };
    }
    const change = materialize(disk, content);
    const { bytes, start, end } = change;
    if (disk.equals(bytes)) {
      return { revision: expectedRevision, modifiedAt: stats.mtimeMs, size: disk.length, written: 0 };
    }
    let saved;
    if (typeof content === 'string') {
      // Windows will not replace a destination while we still have it
      // open. The staging code rechecks both identity and revision by path.
      await handle.close();
      handle = null;
      saved = await replaceDocument(file, bytes, stats, expectedRevision);
      if (!saved) return { conflict: true };
    } else {
      await applyChange(handle, disk, change);
      saved = await handle.stat();
    }
    const result = { revision: revision(bytes), modifiedAt: saved.mtimeMs, size: saved.size,
      incremental: typeof content !== 'string', written: end - start };
    if (acknowledge && handle) {
      // Use the exact handle written above, not a path that could have been replaced.
      const stat = await handle.stat({ bigint: true }).catch(() => null);
      if (stat && Number(stat.mtimeNs) / 1e6 === saved.mtimeMs && Number(stat.ctimeNs) / 1e6 === saved.ctimeMs) {
        acknowledge(stat, result.revision);
      }
    }
    if (saveHistory) {
      try {
        if (!saveHistory(file, disk)) result.historyIssue = '原文超过 4 MB，未记录此版本。';
      } catch {
        result.historyIssue = '文档已保存，历史版本写入失败。';
      }
    }
    if (saveBackup) {
      try { await saveBackup(file, bytes); }
      catch { result.backupIssue = '文档已保存，自动备份失败。请在设置中检查备份目录和可用空间。'; }
    }
    return result;
  } catch (error) {
    if (expectedRevision && error.code === 'ENOENT') return { conflict: true };
    throw error;
  } finally {
    await handle?.close();
  }
}

function shouldSkipDirectory(name) {
  return name === 'node_modules' || name.startsWith('.');
}

const templates = new Map([
  ['diary', '## 今天发生了什么\n\n\n## 今日感受\n\n\n## 明日计划\n\n- [ ] \n'],
  ['meeting', '## 参会人员\n\n\n## 讨论要点\n\n\n## 会议结论\n\n\n## 待办事项\n\n- [ ] \n'],
  ['study', '## 学习目标\n\n\n## 核心概念\n\n\n## 示例与思考\n\n\n## 待复习\n\n- [ ] \n'],
]);

async function createDocument(root, folderPath, name, parentRelativePath = '', template = 'plain') {
  const leaf = safeLeafName(name);
  const filename = isMarkdownPath(leaf) ? leaf : leaf + '.md';
  pageChildrenFolder(filename);
  let folder = await resolveInVault(root, folderPath, { allowRoot: true });
  if (parentRelativePath) {
    const parent = await resolveInVault(root, parentRelativePath);
    if (!isMarkdownPath(parent) || !(await fs.lstat(parent)).isFile()) throw new Error('请选择父页面。');
    folder = pageChildrenFolder(parent);
    if (!await statIfPresent(folder)) await fs.mkdir(folder);
    await resolveInVault(root, relativeToVault(root, folder));
  }
  const file = path.join(folder, filename);
  await fs.writeFile(file, '# ' + path.parse(filename).name + '\n\n' + (templates.get(template) || ''), { encoding: 'utf8', flag: 'wx' });
  return { relativePath: relativeToVault(root, file), name: filename };
}

async function createFolder(root, folderPath, name) {
  const folder = await resolveInVault(root, folderPath, { allowRoot: true });
  const leaf = safeLeafName(name);
  if (shouldSkipDirectory(leaf)) throw new Error('请选择可见的文件夹名称。');
  const target = path.join(folder, leaf);
  await fs.mkdir(target);
  return { relativePath: relativeToVault(root, target), name: leaf };
}

// Never move an unlisted attachment, hidden folder, or link with a Markdown page.
async function checkNoteTree(folder) {
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory() && !shouldSkipDirectory(entry.name)) {
      await checkNoteTree(path.join(folder, entry.name));
    } else if (!entry.isFile() || !isMarkdownPath(entry.name)) {
      throw new Error('目录含其他文件或链接，请在资源管理器中整理。');
    }
  }
}

async function nodePaths(root, relativePath) {
  const target = await resolveInVault(root, relativePath);
  const stats = await fs.lstat(target);
  if (stats.isDirectory() && !shouldSkipDirectory(path.basename(target))) {
    await checkNoteTree(target);
    return { target, isFile: false };
  }
  if (!stats.isFile() || !isMarkdownPath(target)) throw new Error('请选择 Markdown 页面或文件夹。');
  const children = pageChildrenFolder(target);
  const childStats = await statIfPresent(children);
  if (!childStats) return { target, isFile: true };
  if (!childStats.isDirectory() || shouldSkipDirectory(path.basename(children))) {
    throw new Error('同名位置不是可管理的子页面目录。');
  }
  await checkNoteTree(children);
  return { target, isFile: true, children };
}

async function renameNode(root, relativePath, nextName) {
  const { target, isFile, children } = await nodePaths(root, relativePath);
  let name = safeLeafName(nextName);
  if (isFile && !isMarkdownPath(name)) name += path.extname(target);
  if (!isFile && shouldSkipDirectory(name)) throw new Error('请选择可见的文件夹名称。');
  const destination = path.join(path.dirname(target), name);
  if (target === destination) return { relativePath, name };
  if (await statIfPresent(destination)) throw new Error('此名称已被使用，请选择其他名称。');
  const nextChildren = isFile && pageChildrenFolder(destination);
  if (nextChildren && nextChildren !== pageChildrenFolder(target) && await statIfPresent(nextChildren)) {
    throw new Error('已有同名的子页面目录。');
  }
  await fs.rename(target, destination);
  if (children && children !== nextChildren) {
    try {
      await fs.rename(children, nextChildren);
    } catch (error) {
      await fs.rename(destination, target);
      throw error;
    }
  }
  return { relativePath: relativeToVault(root, destination), name, isFile };
}

async function deleteNode(root, relativePath, trashItem) {
  const { target, children, isFile } = await nodePaths(root, relativePath);
  if (children) await trashItem(children);
  await trashItem(target);
  return isFile;
}

module.exports = {
  isMarkdownPath, isGrantedDocument, authorizedPath, safeLeafName, assertRoot, grantFolder, prepareDocumentOpen,
  resolveInVault, documentStat, readDocument, writeDocument, writeChosenFile, createDocument, createFolder, shouldSkipDirectory,
  renameNode, deleteNode, sameStamp,
};
