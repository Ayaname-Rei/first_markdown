import { useEffect, useRef, useState } from 'react';
import { flattenFiles } from './ui-utils';
import { buildNetwork } from './wiki';

const empty = { ...buildNetwork([], new Map()), pending: true, failed: 0 };

// Hold only links in memory. Bound outstanding reads and give each path a
// generation so a slow disk read never wins over newer changes from the editor.
export function useLinks(vault, active) {
  const [result, setResult] = useState(empty);
  const push = useRef(null);
  const folder = vault?.singleFile ? null : vault;
  useEffect(() => {
    if (!folder) { setResult(empty); return; }
    const worker = new Worker(new URL('./links-worker.js', import.meta.url), { type: 'module' });
    const files = flattenFiles(folder.tree);
    const paths = files.map((f) => f.relativePath);
    const records = new Map();
    const revisions = new Map();
    const errors = new Set();
    let disposed = false;
    let timer;
    let cursor = 0;
    let pending = paths.length;
    function refresh() {
      if (timer || disposed) return;
      timer = setTimeout(() => {
        timer = null;
        setResult({ folder, ...buildNetwork(paths, records), pending: pending > 0, failed: errors.size });
      }, 120);
    }
    function finish({ path, links, revision, scanning, failed }) {
      if (disposed) return;
      let changed = false;
      if (revisions.get(path) === revision) {
        changed = Boolean(failed || errors.has(path) || links.length || records.get(path)?.length);
        if (failed) errors.add(path);
        else { records.set(path, links); errors.delete(path); }
      }
      if (scanning) { pending--; void scan(); }
      if (changed || !pending && scanning) refresh();
    }
    function send(path, text, revision, scanning) {
      if (!text.includes('[')) finish({ path, revision, scanning, links: [] });
      else worker.postMessage({ path, revision, scanning, text });
    }
    async function scan() {
      if (disposed || cursor === paths.length) return;
      const path = paths[cursor++];
      if (revisions.has(path)) { pending--; if (!pending) refresh(); queueMicrotask(scan); return; }
      revisions.set(path, 0);
      try {
        const { content } = await window.inkspace.readDocument(folder.rootPath, path);
        if (!disposed) send(path, content, 0, true);
      } catch { finish({ path, revision: 0, scanning: true, failed: true }); }
    }
    push.current = (path, text) => {
      const revision = (revisions.get(path) || 0) + 1;
      revisions.set(path, revision);
      send(path, text, revision, false);
    };
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = () => {
      if (!disposed) setResult({ folder, ...buildNetwork(paths, records), pending: false, failed: paths.length });
    };
    refresh();
    const start = setTimeout(() => { for (let i = 0; i < 3; i++) void scan(); }, 250);
    return () => {
      disposed = true;
      clearTimeout(start);
      clearTimeout(timer);
      push.current = null;
      worker.terminate();
    };
  }, [folder]);

  useEffect(() => {
    if (!folder || !active) return;
    const timer = setTimeout(() => push.current?.(active.relativePath, String(active.content)), active.dirty ? 450 : 100);
    return () => clearTimeout(timer);
  }, [folder, active?.relativePath, active?.content, active?.dirty]);
  return { network: result.folder === folder ? result : empty, push };
}
