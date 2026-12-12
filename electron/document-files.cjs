const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { isUtf8 } = require('node:buffer');
const path = require('node:path');

function versionOf(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readDocumentFile(filename) {
  const file = await fs.open(filename, 'r');
  try {
    const stats = await file.stat();
    if (!stats.isFile()) throw new Error('请选择 Markdown 文件。');
    const bytes = await file.readFile();
    if (!isUtf8(bytes)) throw new Error('文件不是有效的 UTF-8 文本，请先转换编码再打开。');
    return {
      content: bytes.toString('utf8'),
      version: versionOf(bytes),
      modifiedAt: stats.mtimeMs,
      size: bytes.length,
    };
  } finally {
    await file.close();
  }
}

async function existingEntry(filename) {
  try {
    return await fs.lstat(filename);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Only Save As, after a native overwrite prompt, may omit the expected version.
async function writeDocumentFile(filename, content, expectedVersion) {
  const previous = await existingEntry(filename);
  if (previous && !previous.isFile()) throw new Error('只能保存到普通文件。');
  if (!previous && expectedVersion !== undefined) return { conflict: true };
  if (previous) await fs.access(filename, fs.constants.W_OK);

  const temporary = path.join(path.dirname(filename), '.inkspace-' + randomUUID() + '.tmp');
  const bytes = Buffer.from(content, 'utf8');
  const file = await fs.open(temporary, 'wx', previous?.mode ?? 0o666);
  try {
    let stats;
    try {
      await file.writeFile(bytes);
      await file.sync();
      stats = await file.stat();
    } finally {
      await file.close();
    }

    // Compare immediately before replacement, including same-size edits and deletions.
    if (expectedVersion !== undefined) {
      try {
        if (versionOf(await fs.readFile(filename)) !== expectedVersion) return { conflict: true };
      } catch (error) {
        if (error.code === 'ENOENT') return { conflict: true };
        throw error;
      }
    }
    await fs.rename(temporary, filename);
    return { version: versionOf(bytes), modifiedAt: stats.mtimeMs, size: stats.size };
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

function pageChildrenFolder(filename) {
  const stem = path.basename(filename, path.extname(filename));
  if (stem === '.' || stem === '..') throw new Error('无效的子页面文件夹名称。');
  return path.join(path.dirname(filename), stem);
}

async function checkDestination(source, destination) {
  if (!(await existingEntry(destination))) return;
  // On Windows a case-only rename can resolve to the same directory entry.
  if (await fs.realpath(source) === await fs.realpath(destination)) return;
  throw new Error('该名称已被使用，请选择其他名称。');
}

async function renameWithSubpages(source, destination, isPage) {
  if (source === destination) return;
  await checkDestination(source, destination);
  if (!isPage) return fs.rename(source, destination);
  const from = pageChildrenFolder(source);
  const to = pageChildrenFolder(destination);
  const children = from !== to && await existingEntry(from);
  if (children) {
    if (!children.isDirectory()) throw new Error('子页面路径不是文件夹。');
    await checkDestination(from, to);
  }

  await fs.rename(source, destination);
  if (children) {
    try {
      await fs.rename(from, to);
    } catch (error) {
      await fs.rename(destination, source);
      throw error;
    }
  }
}

module.exports = { readDocumentFile, writeDocumentFile, pageChildrenFolder, renameWithSubpages, existingEntry };
