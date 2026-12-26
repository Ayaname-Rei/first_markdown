import React, { useLayoutEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, BookOpen } from 'lucide-react';

export function ReadingBar({ contentRef, headings, current, jump, mode }) {
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(null);
  useLayoutEffect(() => {
    const root = contentRef.current;
    const body = root.querySelector('.document-body');
    const preview = root.querySelector('.markdown-preview');
    function measure() {
      const max = root.scrollHeight - root.clientHeight;
      setProgress(max <= 0 ? 0 : Math.max(0, Math.min(100, Math.round(root.scrollTop * 100 / max))));
    }
    function status() {
      setLoading(preview?.dataset.progress ?? null);
    }
    const resize = new ResizeObserver(measure);
    const changes = new MutationObserver(status);
    if (preview) changes.observe(preview, { attributeFilter: ['data-progress'] });
    resize.observe(root);
    resize.observe(body);
    root.addEventListener('scroll', measure, { passive: true });
    status();
    measure();
    return () => {
      resize.disconnect();
      changes.disconnect();
      root.removeEventListener('scroll', measure);
    };
  }, [contentRef, mode]);

  function seek(percent) {
    const viewport = contentRef.current;
    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) * percent / 100;
  }
  const busy = loading !== null;
  const heading = headings[current];
  const title = busy ? '正在排版' : heading?.text || '阅读进度';
  return <nav className="reading-bar" aria-label="长文导航">
    <BookOpen size={15} />
    <span className="reading-title" title={title}>{title}</span>
    {heading && !busy && <span className="reading-index">{current + 1} / {headings.length}</span>}
    {headings.length > 1 && <>
      <button type="button" aria-label="上一标题" title="上一标题" disabled={!current || busy}
        onClick={() => jump(current - 1)}><ChevronUp size={16} /></button>
      <button type="button" aria-label="下一标题" title="下一标题" disabled={current >= headings.length - 1 || busy}
        onClick={() => jump(current + 1)}><ChevronDown size={16} /></button>
    </>}
    <div className="reading-seek">
      <button type="button" title="回到开头" aria-label="回到开头" disabled={busy}
        onClick={() => seek(0)}><ArrowUpToLine size={15} /></button>
      <input type="range" aria-label={busy ? '排版进度' : '阅读进度'} min="0" max="100" value={loading ?? progress}
        style={{ '--progress': (loading ?? progress) + '%' }} disabled={busy} onChange={(event) => seek(Number(event.target.value))} />
      <span>{loading ?? progress}%</span>
      <button type="button" title="跳到末尾" aria-label="跳到末尾" disabled={busy}
        onClick={() => seek(100)}><ArrowDownToLine size={15} /></button>
    </div>
  </nav>;
}
