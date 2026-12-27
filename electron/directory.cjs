const fs = require('node:fs/promises');
const path = require('node:path');
const { resolveInVault, shouldSkipDirectory, isMarkdownPath } = require('./vault.cjs');

const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
const compare = collator.compare;

// The renderer only receives names and relative paths for one directory.
// Re-check every component at expansion time, even for a previously seen path.
async function scanDirectory(root, directory) {
  if (typeof directory !== 'string' || directory.split('/').some(shouldSkipDirectory)) {
    throw new Error('请选择可见的文件夹。');
  }
  const absolute = await resolveInVault(root, directory, { allowRoot: true });
  const entries = await fs.readdir(absolute, { withFileTypes: true });
  const folders = [];
  const files = [];
  for (const entry of entries) {
    const { name } = entry;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory() && !shouldSkipDirectory(name)) folders.push(name);
    else if (entry.isFile() && isMarkdownPath(name)) files.push(name);
    if (folders.length + files.length > 10000) throw new Error('目录和文档超过 10,000 项。');
  }

  // In a flat folder the sorted names already are the complete wire format.
  // Only build a lookup for page directories if there are folders to match.
  const name = path.basename(absolute);
  if (!folders.length) return { name, files: files.sort(compare), folders };
  const pages = new Map();
  for (const file of files) pages.set(path.basename(file, path.extname(file)).toLocaleLowerCase(), file);
  const paired = new Map();
  const standalone = folders.sort(compare).filter(folder => {
    const page = pages.get(folder.toLocaleLowerCase());
    if (!page || paired.has(page)) return true;
    paired.set(page, folder);
    return false;
  });
  return { name, files: files.sort(compare), folders: standalone, paired };
}

async function listDirectory(root, directory = '') {
  const { name, files, folders, paired } = await scanDirectory(root, directory);
  const prefix = directory ? directory + '/' : '';
  const children = folders.map(name => ({ kind: 'folder', name, relativePath: prefix + name, directory: prefix + name }));
  for (const file of files) {
    const node = { kind: 'file', name: file, relativePath: prefix + file };
    if (paired?.has(file)) node.directory = prefix + paired.get(file);
    children.push(node);
  }
  return { kind: 'folder', name, relativePath: directory, children };
}

// A single string crosses the isolated worlds. Keep the actual directory
// spelling for Linux and for children of .markdown documents.
async function directorySnapshot(root, directory = '') {
  const { name, files, folders, paired } = await scanDirectory(root, directory);
  if (!paired) return JSON.stringify([name, directory, files]);
  const entries = folders.map(folder => [folder]);
  for (const file of files) entries.push(paired.has(file) ? [file, paired.get(file)] : file);
  return JSON.stringify([name, directory, entries]);
}

module.exports = { listDirectory, directorySnapshot };
