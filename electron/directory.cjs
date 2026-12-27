const fs = require('node:fs/promises');
const path = require('node:path');
const { resolveInVault, shouldSkipDirectory, isMarkdownPath } = require('./vault.cjs');

const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
const compare = (a, b) => collator.compare(a.name, b.name);

// The renderer only receives names and relative paths for one directory.
// Re-check every component at expansion time, even for a previously seen path.
async function listDirectory(root, directory = '') {
  if (typeof directory !== 'string' || directory.split('/').some(shouldSkipDirectory)) {
    throw new Error('请选择可见的文件夹。');
  }
  const absolute = await resolveInVault(root, directory, { allowRoot: true });
  const entries = await fs.readdir(absolute, { withFileTypes: true });
  const folders = [];
  const files = [];
  const pages = new Map();
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const { name } = entry;
    const relativePath = directory ? directory + '/' + name : name;
    if (entry.isDirectory() && !shouldSkipDirectory(name)) {
      folders.push({ kind: 'folder', name, relativePath, directory: relativePath });
    } else if (entry.isFile() && isMarkdownPath(name)) {
      const file = { kind: 'file', name, relativePath };
      files.push(file);
      pages.set(path.basename(name, path.extname(name)).toLocaleLowerCase(), file);
    }
    if (folders.length + files.length > 10000) throw new Error('目录和文档超过 10,000 项。');
  }

  // A page and its same-stem directory share a row. Keep the actual directory
  // spelling for Linux and for children of .markdown documents.
  const standalone = folders.sort(compare).filter(folder => {
    const page = pages.get(folder.name.toLocaleLowerCase());
    if (!page || page.directory) return true;
    page.directory = folder.relativePath;
    return false;
  });
  return { kind: 'folder', name: path.basename(absolute), relativePath: directory,
    children: [...standalone, ...files.sort(compare)] };
}

// A single string crosses the isolated worlds instead of thousands of
// cloned and frozen objects. Preserve the actual case of child directories.
async function directorySnapshot(root, directory = '') {
  const branch = await listDirectory(root, directory);
  const entries = branch.children.map(item => item.kind === 'folder' ? [item.name] :
    item.directory ? [item.name, path.basename(item.directory)] : item.name);
  return JSON.stringify([branch.name, directory, entries]);
}

module.exports = { listDirectory, directorySnapshot };
