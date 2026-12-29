import { nearViewport } from './near-viewport.js';
import { mediaCache } from './media-cache.js';

const cache = mediaCache(6, 12 * 1024 * 1024);
let generation = 0;

// A page of small placeholders can enter the viewport all at once.
// Bound reads through decode, including when scrolling across page breaks.
const waiting = new Set();
let loading = 0;
function drainImages() {
  for (const load of waiting) {
    if (loading >= 3) break;
    waiting.delete(load);
    loading++;
    load().finally(() => {
      loading--;
      drainImages();
    });
  }
}

export function watchImage(element, load) {
  const stop = nearViewport(element, () => {
    waiting.add(load);
    drainImages();
  });
  return () => {
    stop();
    waiting.delete(load);
  };
}

// Keep at most six read promises and cap the total length of their Base64 URLs.
export function clearImages() {
  generation++;
  waiting.clear();
  cache.clear();
}

export async function showImage(element, root, note, href, alt, width) {
  if (!root || !href || /^(?:[a-z]+:|\/)/i.test(href)) return;
  const session = generation;
  const key = JSON.stringify([root, note, href]);
  let task;
  try {
    task = cache.get(key, () => window.inkspace.readImage(root, note, href));
    const src = await task;
    if (generation !== session) return;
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
    if (task) cache.discard(key, task);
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
