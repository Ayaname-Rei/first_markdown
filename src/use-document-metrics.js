import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeMarkdown } from './markdown-meta';

const pending = { headings: [], words: null };

// Never queue a full parse per keystroke. Keep the last completed outline
// while typing, and ignore replies for sessions that have already closed.
export function useDocumentMetrics(session, text, large, deferOpening = false) {
  // On a fresh paged open, give the editable viewport its first paint
  // before scanning the whole file a second time for counts and headings.
  // Store only the session id, and always analyze the latest render's text.
  const [ready, setReady] = useState(null);
  // Only the initial render may postpone the outline. Restoring a saved
  // anchor or switching from source must never blank an existing outline.
  const initial = useMemo(() => deferOpening, [session]);
  const waiting = initial && deferOpening && !large && ready !== session;
  useEffect(() => {
    if (!waiting) return;
    let idle;
    const frame = requestAnimationFrame(() => {
      idle = requestIdleCallback(() => setReady(session), { timeout: 120 });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (idle != null) cancelIdleCallback(idle);
    };
  }, [waiting, session]);
  const worker = useRef(null);
  // Tag each input without retaining the entire previous document in result.
  const snapshot = useMemo(() => ({}), [session, text, large]);
  const input = useRef(null);
  const [result, setResult] = useState(pending);
  const version = useRef(0);
  const idle = useRef(null);
  function stop() {
    clearTimeout(idle.current);
    const task = worker.current;
    if (task) {
      task.onmessage = task.onerror = null;
      task.terminate();
      worker.current = null;
    }
  }
  useEffect(() => {
    setResult(pending);
    return () => {
      stop();
      input.current = null;
    };
  }, [large, session]);
  useEffect(() => {
    if (!large) return;
    const id = ++version.current;
    input.current = snapshot;
    const timer = setTimeout(() => {
      clearTimeout(idle.current);
      function fail() {
        stop();
        setResult({ session, ...pending, failed: true });
      }
      try {
        if (!worker.current) {
          const task = new Worker(new URL('./metrics-worker.js', import.meta.url), { type: 'module' });
          worker.current = task;
          task.onmessage = ({ data }) => {
            if (data.id !== version.current) return;
            setResult({ session, ...pending, ...data, snapshot: input.current });
            idle.current = setTimeout(stop, 15_000);
          };
          task.onerror = fail;
        }
        worker.current.postMessage({ id, text: String(text) });
      } catch { fail(); }
    }, 350);
    return () => clearTimeout(timer);
  }, [large, session, text, snapshot]);
  const inline = useMemo(() => large || waiting ? pending : analyzeMarkdown(text), [text, large, waiting]);
  if (!large) return inline;
  if (result.session !== session) return pending;
  return { ...result, outdated: !result.failed && result.snapshot !== snapshot };
}

export function usePreviewText(session, text, delayed) {
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    if (!delayed) { setSnapshot(null); return; }
    const next = { session, text };
    setSnapshot((old) => old?.session === session ? old : next);
    const timer = setTimeout(() => setSnapshot(next), 950);
    return () => clearTimeout(timer);
  }, [session, text, delayed]);
  return delayed && snapshot?.session === session ? snapshot.text : text;
}
