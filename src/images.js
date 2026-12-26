const cache = new Map();
let generation = 0;
const maxChars = 12 * 1024 * 1024;

// Keep at most six read promises and cap the total length of their Base64 URLs.
export function clearImages() { generation++; cache.clear(); }

export async function showImage(element, root, note, href, alt, width) {
  if (!root || !href || /^(?:[a-z]+:|\/)/i.test(href)) return;
  const session = generation;
  const key = JSON.stringify([root, note, href]);
  let entry = cache.get(key);
  try {
    if (!entry) {
      if (cache.size >= 6) cache.delete(cache.keys().next().value);
      entry = { read: window.inkspace.readImage(root, note, href), size: 0 };
      cache.set(key, entry);
    }
    const src = await entry.read;
    if (generation !== session) return;
    if (!entry.size && cache.get(key) === entry) {
      entry.size = src.length;
      let size = 0;
      for (const item of cache.values()) size += item.size;
      for (const [oldest, item] of cache) {
        if (size <= maxChars) break;
        size -= item.size;
        cache.delete(oldest);
      }
    }
    const img = new Image();
    img.src = src;
    img.alt = alt || '图片';
    if (width > 0 && width <= 8192) img.width = Number(width);
    await img.decode();
    if (generation !== session) return;
    element.className = 'note-image';
    element.replaceChildren(img);
    return img;
  } catch {
    if (cache.get(key) === entry) cache.delete(key);
    if (generation !== session) return;
    element.title = '未能载入图片 · ' + href;
  }
}

export async function fillImages(container, root, note) {
  if (!root) return;
  const session = generation;
  for (const el of container.querySelectorAll('.image-ref[data-note-image]')) {
    if (generation !== session || !container.contains(el)) return;
    await showImage(el, root, note, el.dataset.noteImage, el.dataset.alt, el.dataset.width);
  }
}
