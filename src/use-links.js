import { startTransition, useEffect, useRef, useState } from 'react';
import { flattenFiles } from './ui-utils.js';
import { extractLinks } from './link-reader.js';
import { buildNetwork, networkBuilder } from './wiki.js';

const empty = { ...buildNetwork([], new Map()), pending: true, failed: 0 };

function sameLinks(before = [], after) {
  return before.length === after.length && before.every(({ target, wiki }, i) =>
    target === after[i].target && wiki === after[i].wiki);
}

// The index keeps only link targets. Remember one active draft to coalesce
// the editor debounce, the write acknowledgement and the dirty flag change.
export function createLinkIndex(folder, setResult) {
  const paths = flattenFiles(folder.tree).map((f) => f.relativePath);
  const saved = folder.cache?.links;
  const records = new Map();
  const queue = [];
  for (const path of paths) {
    if (!saved?.has(path)) queue.push(path);
    else if (saved.get(path).length) records.set(path, saved.get(path));
  }
  const large = paths.length > 500;
  const revisions = new Map();
  const errors = new Set();
  const jobs = new Map();
  const changes = new Map(records);
  let worker, idle, timer, draft, wake, apply, snapshot;
  let disposed = false;
  let paused = false;
  let running = 0;
  let cursor = 0;
  let pending = queue.length;
  let allowance = 48;
  function publish() {
    timer = null;
    if (disposed) return;
    if (!apply) apply = networkBuilder(paths);
    if (!snapshot || changes.size) {
      snapshot = apply(changes);
      changes.clear();
    }
    const next = { folder, ...snapshot, pending: pending > 0, processed: paths.length - pending, failed: errors.size };
    startTransition(() => setResult(next));
  }
  function refresh(urgent = false) {
    if (disposed || (timer && !urgent)) return;
    clearTimeout(timer);
    timer = setTimeout(publish, !urgent && pending && large ? 800 : 120);
  }
  function schedule(delay) {
    wake = setTimeout(() => {
      wake = null;
      allowance = 48;
      pump();
    }, delay);
  }
  // Limit outstanding reads AND worker messages. Yield between batches even
  // if a fully cached workspace returns every read in the same microtask turn.
  function pump() {
    if (disposed || paused || wake) return;
    while (cursor < queue.length && running < 3) {
      if (large && !allowance) { schedule(0); return; }
      allowance--;
      const path = queue[cursor++];
      if (revisions.has(path)) {
        pending--;
        if (!pending) refresh(true);
        continue;
      }
      running++;
      void scan(path);
    }
  }
  function finish({ path, links, revision, scanning, failed }) {
    if (disposed) return;
    let changed = false;
    if (revisions.get(path) === revision) {
      if (failed) {
        saved?.delete(path);
        changed = !errors.has(path);
        errors.add(path);
        if (draft?.path === path) draft = null;
      } else {
        if (scanning) saved?.set(path, links);
        changed = errors.delete(path) || !sameLinks(records.get(path), links);
        if (changed) changes.set(path, links);
        if (links.length) records.set(path, links);
        else records.delete(path);
      }
    }
    if (scanning) {
      pending--;
      running--;
      pump();
      if (!pending || paused) refresh(true);
      else if (changed || pending % 100 === 0) refresh();
    } else if (changed) refresh(true);
    if (paused && !jobs.size) stopWorker();
  }
  function stopWorker() {
    clearTimeout(idle);
    if (!worker) return;
    worker.onerror = worker.onmessage = null;
    worker.terminate();
    worker = null;
  }
  function send(path, text, revision, scanning) {
    const job = { path, revision, scanning };
    if (!text.includes('[')) return finish({ ...job, links: [] });
    // A small folder with only one short note needs no dedicated worker.
    // Never move an entire folder scan, or a large draft, to the UI thread.
    if (paths.length === 1 && text.length <= 2048) {
      let links;
      try { links = extractLinks(path, text); }
      catch { return finish({ ...job, failed: true }); }
      return finish({ ...job, links });
    }
    clearTimeout(idle);
    const key = revision + ':' + path;
    try {
      if (!worker) {
        worker = new Worker(new URL('./links-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }) => {
          jobs.delete(data.revision + ':' + data.path);
          if (!jobs.size) idle = setTimeout(stopWorker, 15_000);
          finish(data);
        };
        worker.onerror = () => {
          stopWorker();
          for (const task of jobs.values()) finish({ ...task, failed: true });
          jobs.clear();
        };
      }
      jobs.set(key, job);
      worker.postMessage({ ...job, text });
    } catch {
      jobs.delete(key);
      if (!jobs.size) stopWorker();
      finish({ ...job, failed: true });
    }
  }
  async function scan(path) {
    revisions.set(path, 0);
    try {
      const content = folder.cache ? await folder.cache.read(path, { transient: large })
        : (await window.inkspace.readDocument(folder.rootPath, path)).content;
      if (disposed) return;
      // A slow read may have been superseded by a newer draft.
      if (revisions.get(path) !== 0) finish({ path, revision: 0, scanning: true });
      else send(path, content, 0, true);
    } catch { finish({ path, revision: 0, scanning: true, failed: true }); }
  }
  refresh(true);
  if (pending) schedule(250);
  return {
    pause(value) {
      if (disposed || value === paused) return;
      paused = value;
      if (paused) {
        clearTimeout(wake);
        wake = null;
        if (!jobs.size) stopWorker();
        if (pending) refresh(true);
      } else if (pending) schedule(80);
    },
    push(path, text) {
      if (disposed || draft?.path === path && draft.text === text) return;
      draft = { path, text };
      const revision = (revisions.get(path) || 0) + 1;
      revisions.set(path, revision);
      send(path, text, revision, false);
    },
    clearDraft() { draft = null; },
    dispose() {
      disposed = true;
      clearTimeout(wake);
      clearTimeout(timer);
      stopWorker();
      jobs.clear();
      // An outstanding disk read can keep this closure alive after disposal.
      // Don't let it retain the paths and graph for the whole previous vault.
      queue.length = 0;
      records.clear();
      revisions.clear();
      changes.clear();
      errors.clear();
      snapshot = apply = draft = null;
    },
  };
}

export function useLinks(vault, active, paused, searching) {
  const [result, setResult] = useState(empty);
  const index = useRef(null);
  const push = useRef(null);
  const folder = vault?.singleFile ? null : vault;
  useEffect(() => {
    setResult(empty); // Release the old catalog even if the next scan is paused.
    if (!folder) return;
    index.current = createLinkIndex(folder, setResult);
    push.current = index.current.push;
    return () => {
      index.current.dispose();
      index.current = push.current = null;
    };
  }, [folder]);

  useEffect(() => {
    const task = index.current;
    if (!task) return;
    let typing = Boolean(active?.dirty);
    const sync = () => task.pause(paused || searching || document.hidden || typing);
    sync();
    document.addEventListener('visibilitychange', sync);
    const timer = typing && setTimeout(() => { typing = false; sync(); }, 600);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      clearTimeout(timer);
    };
  }, [folder, paused, searching, active?.dirty, active?.content]);

  useEffect(() => { index.current?.clearDraft(); }, [active?.relativePath]);
  useEffect(() => {
    if (!folder || !active) return;
    const timer = setTimeout(() => push.current?.(active.relativePath, String(active.content)), active.dirty ? 450 : 100);
    return () => clearTimeout(timer);
  }, [folder, active?.relativePath, active?.content, active?.dirty]);
  return { network: result.folder === folder ? result : empty, push };
}
