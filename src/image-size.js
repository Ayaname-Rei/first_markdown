// Obsidian-compatible display widths. Keep the source URL, title and escaping
// untouched. A single width preserves aspect ratio, including on narrower pages.
export function imageSize(label) {
  const match = /(?:\\)?\|([1-9]\d{0,3})$/.exec(label || '');
  return match && Number(match[1]) <= 8192
    ? { alt: label.slice(0, match.index), width: Number(match[1]) }
    : { alt: label || '', width: null };
}

export function sizedReference(raw, width, table = false) {
  if (width != null && (!Number.isInteger(width) || width < 1 || width > 8192)) {
    throw new Error('请使用 1 到 8192 之间的整数宽度。');
  }
  // An image description can itself contain brackets or an escaped ']'.
  let depth = 1;
  let end = 2;
  for (; end < raw.length; end++) {
    if (raw[end] === '\\') end++;
    else if (raw[end] === '[') depth++;
    else if (raw[end] === ']' && --depth === 0) break;
  }
  if (!raw.startsWith('![') || raw[end + 1] !== '(') throw new Error('这种图片引用请在源码中调整。');
  const suffix = width ? (table ? '\\|' : '|') + width : '';
  return '![' + imageSize(raw.slice(2, end)).alt + suffix + raw.slice(end);
}
