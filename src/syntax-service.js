// One worker, one request in flight. Both editing surfaces own their own
// cache and dispose it when the document closes. A key identifies immutable
// source text, including the language and any surrounding Markdown context.
export const maxSyntaxSize = 4 * 1024 * 1024;

export function syntaxService(onChange) {
  const cache = new Map();
  let worker, job, watchdog, idle, serial = 0;
  function stop() {
    clearTimeout(idle);
    clearTimeout(watchdog);
    worker?.terminate();
    worker = job = null;
  }
  function fail() {
    if (!job) return;
    cache.set(job.key, { state: 'error' });
    stop();
    onChange();
  }
  function result({ data }) {
    if (!job || job.id !== data.id) return;
    clearTimeout(watchdog);
    cache.set(job.key, data);
    job = null;
    idle = setTimeout(stop, 15_000);
    onChange();
  }
  return {
    get: key => cache.get(key),
    retry: key => cache.delete(key),
    request(key, language, text) {
      if (job || cache.has(key)) return;
      clearTimeout(idle);
      job = { id: ++serial, key };
      try {
        if (!worker) {
          worker = new Worker(new URL('./syntax-worker.js', import.meta.url), { type: 'module' });
          worker.onmessage = result;
          const current = worker;
          worker.onerror = () => { if (worker === current) fail(); };
        }
        worker.postMessage({ id: job.id, text: text(), language });
        watchdog = setTimeout(fail, 8000);
      } catch { fail(); }
    },
    retain(keys) {
      if (job && !keys.has(job.key)) stop();
      for (const key of cache.keys()) if (!keys.has(key)) cache.delete(key);
    },
    trim(visible) {
      for (const key of cache.keys()) {
        if (cache.size <= 4) break;
        if (!visible.has(key)) cache.delete(key);
      }
    },
    reset() {
      stop();
      cache.clear();
    },
  };
}
