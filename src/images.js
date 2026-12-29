import { nearViewport } from './near-viewport.js';
import { mediaCache } from './media-cache.js';

const cache = mediaCache(6, 12 * 1024 * 1024);
let generation = 0;
const live = new Set();
function revoke(url) {
  if (live.delete(url)) URL.revokeObjectURL(url);
}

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
  const controller = new AbortController();
  const run = () => load(controller.signal);
  const stop = nearViewport(element, () => {
    waiting.add(run);
    drainImages();
  });
  return () => {
    stop();
    waiting.delete(run);
    controller.abort();
  };
}

// The cache owns compressed bytes. The view owns its URL until it unmounts,
// even if its cache entry expires while a resize dialog is still open.
export function clearImages() {
  generation++;
  waiting.clear();
  cache.clear();
  for (const url of live) revoke(url);
}

export async function showImage(element, root, note, href, alt, width, { signal, embedded } = {}) {
  if (!root || !href || /^(?:[a-z]+:|\/)/i.test(href)) return;
  const session = generation;
  const key = JSON.stringify([root, note, href]);
  const stale = () => signal?.aborted || generation !== session;
  if (stale()) return;
  let task, url;
  const release = () => revoke(url);
  try {
    if (embedded) task = window.inkspace.readImage(root, note, href);
    else task = cache.get(key, async () => {
      const data = await window.inkspace.readImage(root, note, href, true);
      return typeof data === 'string' ? data : new Blob([data.bytes], { type: 'image/' + data.type });
    });
    const src = await task;
    if (stale()) return;
    const img = new Image();
    if (typeof src === 'string') img.src = src;
    else {
      url = URL.createObjectURL(src);
      live.add(url);
      signal?.addEventListener('abort', release, { once: true });
      img.src = url;
    }
    img.alt = alt || '图片';
    if (width > 0 && width <= 8192) img.width = Number(width);
    await img.decode();
    if (stale()) return;
    element.className = 'note-image';
    element.replaceChildren(img);
    return img;
  } catch {
    release();
    signal?.removeEventListener('abort', release);
    if (stale()) return;
    if (task) cache.discard(key, task);
    element.title = '未能载入图片 · ' + href;
  }
}

export async function fillImages(container, root, note, options) {
  if (!root) return;
  const session = generation;
  for (const el of container.querySelectorAll('.image-ref[data-note-image]')) {
    if (options?.signal?.aborted || generation !== session || !container.contains(el)) return;
    await showImage(el, root, note, el.dataset.noteImage, el.dataset.alt, el.dataset.width, options);
  }
}
