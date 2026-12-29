import { nearViewport } from './near-viewport.js';
import { mediaCache } from './media-cache.js';

const cache = mediaCache(6, 12 * 1024 * 1024);
let generation = 0;
let usedImages = false;
// Offscreen rows may already be unmounted at the time of closing.
export function usedLocalImages() { return usedImages; }
// Only in-flight decodes are strongly held here. Mounted nodes are
// released by their view even if an old editor is still awaiting teardown.
const decoding = new Set();
function detach(img) {
  img.removeAttribute?.('src');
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

// A stable source lets Chromium reuse the same decoded bitmap on a rapid
// reopen. Per-mount blob URLs defeat that reuse even when revoked promptly.
export function clearImages() {
  generation++;
  usedImages = false;
  waiting.clear();
  cache.clear();
  for (const img of decoding) detach(img);
  decoding.clear();
}

export async function showImage(element, root, note, href, alt, width, { signal } = {}) {
  if (!root || !href || /^(?:[a-z]+:|\/)/i.test(href)) return;
  const session = generation;
  const key = JSON.stringify([root, note, href]);
  const stale = () => signal?.aborted || generation !== session;
  if (stale()) return;
  let task, img;
  const release = () => {
    // A split preview can intentionally keep the previous snapshot on
    // screen until its replacement is ready. Don't blank a live bitmap.
    if (decoding.has(img) || !img.isConnected) detach(img);
    else queueMicrotask(() => { if (!img.isConnected) detach(img); });
  };
  try {
    task = cache.get(key, () => window.inkspace.readImage(root, note, href));
    const src = await task;
    if (stale()) return;
    usedImages = true;
    img = new Image();
    decoding.add(img);
    signal?.addEventListener('abort', release, { once: true });
    img.src = src;
    img.alt = alt || '图片';
    if (width > 0 && width <= 8192) img.width = Number(width);
    await img.decode();
    if (stale()) return;
    element.className = 'note-image';
    element.replaceChildren(img);
    return img;
  } catch {
    if (img) release();
    signal?.removeEventListener('abort', release);
    if (stale()) return;
    if (task) cache.discard(key, task);
    element.title = '未能载入图片 · ' + href;
  } finally {
    if (img) decoding.delete(img);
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
