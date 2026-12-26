import { useEffect, useMemo, useRef, useState } from 'react';
import { countWords, extractHeadings } from './markdown-meta';

const pending = { headings: [], words: null };

// Never queue a full parse per keystroke. Keep the last completed outline
// while typing, and ignore replies for sessions that have already closed.
export function useDocumentMetrics(session, text, large) {
  const worker = useRef(null);
  // Tag each input without retaining the entire previous document in result.
  const snapshot = useMemo(() => ({}), [session, text, large]);
  const input = useRef(null);
  const [result, setResult] = useState(pending);
  const version = useRef(0);
  useEffect(() => {
    if (!large) {
      setResult(pending);
      return;
    }
    const task = new Worker(new URL('./metrics-worker.js', import.meta.url), { type: 'module' });
    worker.current = task;
    task.onmessage = ({ data }) => {
      if (data.id === version.current) setResult({ session, ...pending, ...data, snapshot: input.current });
    };
    task.onerror = () => setResult({ session, ...pending, failed: true });
    return () => {
      task.terminate();
      input.current = null;
      worker.current = null;
    };
  }, [large, session]);
  useEffect(() => {
    if (!large) return;
    const id = ++version.current;
    input.current = snapshot;
    const timer = setTimeout(() => worker.current?.postMessage({ id, text: String(text) }), 350);
    return () => clearTimeout(timer);
  }, [large, session, text, snapshot]);
  const inline = useMemo(() => large ? null : { headings: extractHeadings(text), words: countWords(text) }, [text, large]);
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
