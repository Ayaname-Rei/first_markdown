const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { resolveInVault, isMarkdownPath } = require('./vault.cjs');

const MAX_SIZE = 6 * 1024 * 1024;
const DIRECTORY = '.inkspace-images';

function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  throw new Error('请使用 PNG、JPEG、GIF 或 WebP 图片。');
}

async function noteFolder(root, note) {
  if (!isMarkdownPath(note)) throw new Error('请先选择 Markdown 文件。');
  // Require an explicit folder grant. A lone open document grants no image access.
  const file = await resolveInVault(root, note);
  if (!(await fs.stat(file)).isFile()) throw new Error('找不到当前文档。');
  return path.posix.dirname(note);
}

async function storeImage(root, note, input) {
  if (!(input instanceof Uint8Array) || input.byteLength > MAX_SIZE) throw new Error('图片不能超过 6 MB。');
  const bytes = Buffer.from(input);
  const ext = imageType(bytes);
  const base = await noteFolder(root, note);
  try { await fs.mkdir(path.join(root, DIRECTORY)); } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  const folder = await resolveInVault(root, DIRECTORY);
  const name = randomUUID() + '.' + ext;
  await fs.writeFile(path.join(folder, name), bytes, { flag: 'wx' });
  return path.posix.relative('/' + base, '/' + DIRECTORY + '/' + name);
}

async function readImage(root, note, href) {
  const base = await noteFolder(root, note);
  const ref = decodeURIComponent(href);
  if (/^[\\/]|[\\:\0]/.test(ref) || !/\.(jpe?g|png|gif|webp)$/i.test(ref)) throw new Error('仅支持工作区内的图片。');
  const relative = path.posix.join(base, ref);
  if (relative.startsWith('../')) throw new Error('图片超出工作区。');
  const file = await resolveInVault(root, relative);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_SIZE) throw new Error('无法加载此图片。');
  const bytes = await fs.readFile(file);
  if (bytes.byteLength > MAX_SIZE) throw new Error('图片不能超过 6 MB。');
  return { type: imageType(bytes), bytes };
}

module.exports = { storeImage, readImage };
