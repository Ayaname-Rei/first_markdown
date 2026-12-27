import { useEffect, useRef, useState } from 'react';
import { flattenFiles } from './ui-utils.js';
import { buildNetwork } from './wiki.js';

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
  const revisions = new Map();
  const errors = new Set();
  const jobs = new Map();
  let worker, idle, timer, draft;
  let disposed = false;
  let cursor = 0;
  let pending = queue.length;
  function refresh() {
    if (timer || disposed) return;
    timer = setTimeout(() => {
      timer = null;
      setResult({ folder, ...buildNetwork(paths, records), pending: pending > 0, processed: paths.length - pending, failed: errors.size });
    }, pending && paths.length > 500 ? 450 : 120);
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
        if (links.length) records.set(path, links);
        else records.delete(path);
      }
    }
    if (scanning) { pending--; void scan(); }
    if (changed || (scanning && pending % 100 === 0)) refresh();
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
  async function scan() {
    if (disposed || cursor === queue.length) return;
    const path = queue[cursor++];
    if (revisions.has(path)) { pending--; if (!pending) refresh(); queueMicrotask(scan); return; }
    revisions.set(path, 0);
    try {
      const content = folder.cache ? await folder.cache.read(path)
        : (await window.inkspace.readDocument(folder.rootPath, path)).content;
      if (disposed) return;
      // A slow read may have been superseded by a newer draft.
      if (revisions.get(path) !== 0) finish({ path, revision: 0, scanning: true });
      else send(path, content, 0, true);
    } catch { finish({ path, revision: 0, scanning: true, failed: true }); }
  }
  refresh();
  const start = setTimeout(() => { for (let i = 0; i < 3; i++) void scan(); }, 250);
  return {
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
      clearTimeout(start);
      clearTimeout(timer);
      stopWorker();
      jobs.clear();
      draft = null;
    },
  };
}

export function useLinks(vault, active) {
  const [result, setResult] = useState(empty);
  const index = useRef(null);
  const push = useRef(null);
  const folder = vault?.singleFile ? null : vault;
  useEffect(() => {
    if (!folder) { setResult(empty); return; }
    index.current = createLinkIndex(folder, setResult);
    push.current = index.current.push;
    return () => {
      index.current.dispose();
      index.current = push.current = null;
    };
  }, [folder]);

  useEffect(() => { index.current?.clearDraft(); }, [active?.relativePath]);
  useEffect(() => {
    if (!folder || !active) return;
    const timer = setTimeout(() => push.current?.(active.relativePath, String(active.content)), active.dirty ? 450 : 100);
    return () => clearTimeout(timer);
  }, [folder, active?.relativePath, active?.content, active?.dirty]);
  return { network: result.folder === folder ? result : empty, push };
}
