const { isUtf8 } = require('node:buffer');

// Decode the verified revision only. Byte offsets come from the actual
// UTF-8 file, not from a renderer-supplied file position.
function materialize(disk, input) {
  if (typeof input === 'string') {
    const bytes = Buffer.from(input);
    return { bytes, start: 0, end: bytes.length };
  }
  if (!input || input.kind !== 'splice' || typeof input.text !== 'string') throw new Error('文档内容无效。');
  const { from, to, text, length } = input;
  const source = disk.toString('utf8');
  const insidePair = i => i > 0 && i < source.length && /[\uDC00-\uDFFF]/.test(source[i]);
  if (length !== source.length || !Number.isSafeInteger(from) || !Number.isSafeInteger(to)
    || from < 0 || to < from || to > length || insidePair(from) || insidePair(to)
    || !text.isWellFormed() || !isUtf8(disk)) throw new Error('增量保存范围无效。');
  const start = Buffer.byteLength(source.slice(0, from));
  const oldEnd = start + Buffer.byteLength(source.slice(from, to));
  const inserted = Buffer.from(text);
  const bytes = Buffer.concat([disk.subarray(0, start), inserted, disk.subarray(oldEnd)]);
  // A length change shifts the suffix. Equal byte widths leave it untouched.
  return { bytes, start, end: bytes.length === disk.length ? start + inserted.length : bytes.length };
}

async function writeRange(handle, bytes, start, end) {
  for (let at = start; at < end;) {
    const { bytesWritten } = await handle.write(bytes, at, end - at, at);
    if (!bytesWritten) throw new Error('写入中断，请另存副本。');
    at += bytesWritten;
  }
}

async function applyChange(handle, disk, { bytes, start, end }) {
  try {
    await writeRange(handle, bytes, start, end);
    if (bytes.length < disk.length) await handle.truncate(bytes.length);
  } catch (error) {
    // Best-effort rollback, including a short write or failed truncation.
    await writeRange(handle, disk, start, disk.length);
    await handle.truncate(disk.length);
    throw error;
  }
}
module.exports = { materialize, applyChange };
