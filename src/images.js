const cache = new Map();

// Cache only a few local images. Reset on document switches.
export function clearImages() { cache.clear(); }

export async function showImage(element, root, note, href, alt, width) {
  if (!root || !href || /^(?:[a-z]+:|\/)/i.test(href)) return;
  const key = JSON.stringify([root, note, href]);
  try {
    if (!cache.has(key)) {
      if (cache.size >= 6) cache.delete(cache.keys().next().value);
      cache.set(key, window.inkspace.readImage(root, note, href));
    }
    const src = await cache.get(key);
    const img = new Image();
    img.src = src;
    img.alt = alt || '图片';
    if (width > 0 && width <= 8192) img.width = Number(width);
    await img.decode();
    element.className = 'note-image';
    element.replaceChildren(img);
    return img;
  } catch {
    cache.delete(key);
    element.title = '未能载入图片 · ' + href;
  }
}

export async function fillImages(container, root, note) {
  if (!root) return;
  for (const el of container.querySelectorAll('.image-ref[data-note-image]')) {
    await showImage(el, root, note, el.dataset.noteImage, el.dataset.alt, el.dataset.width);
  }
}
