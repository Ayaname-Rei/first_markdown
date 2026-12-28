import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, BookOpen, LocateFixed, Undo2, X } from 'lucide-react';
import { BlockJump } from './block-jump';
import { pageController } from './virtual-pages';

export function ReadingBar({ contentRef, headings, current, jump, mode, editor }) {
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(null);
  // Direct opens can mount the bar and the following viewport together.
  // Subscribe after React attaches refs on both siblings.
  useEffect(() => {
    const root = contentRef.current;
    const body = root.querySelector('.document-body');
    const preview = root.querySelector('.markdown-preview');
    let last;
    function measure() {
      const max = root.scrollHeight - root.clientHeight;
      const next = max <= 0 ? 0 : Math.max(0, Math.min(100, Math.round(root.scrollTop * 100 / max)));
      if (last === next) return;
      last = next;
      setProgress(next);
    }
    // Read scroll geometry before React's capture handler updates table DOM.
    // A read after that write forces a synchronous layout on the input path.
    function scrolled(event) {
      if (event.target === root) measure();
    }
    function status() {
      setLoading(preview?.dataset.progress ?? null);
    }
    const resize = new ResizeObserver(measure);
    const changes = new MutationObserver(status);
    if (preview) changes.observe(preview, { attributeFilter: ['data-progress'] });
    resize.observe(root);
    resize.observe(body);
    root.ownerDocument.addEventListener('scroll', scrolled, { capture: true, passive: true });
    status(); // ResizeObserver supplies the initial measurement.
    return () => {
      resize.disconnect();
      changes.disconnect();
      root.ownerDocument.removeEventListener('scroll', scrolled, true);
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
    {mode === 'live' && <><BlockJump editor={editor} /><ParagraphJump editor={editor} /></>}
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

function ParagraphJump({ editor }) {
  const [count, setCount] = useState(0);
  const [draft, setDraft] = useState(null);
  const [origin, setOrigin] = useState(null);
  const group = useRef(null);
  const trigger = useRef(null);
  const field = useRef(null);
  const open = draft !== null;
  const pages = () => editor && !editor.isDestroyed && pageController(editor.view.dom);
  useEffect(() => {
    const update = () => setCount(pages()?.count || 0);
    update();
    editor?.on('update', update);
    return () => editor?.off('update', update);
  }, [editor]);
  useLayoutEffect(() => {
    if (!open) return;
    field.current?.select();
    function dismiss(event) {
      if (!group.current?.contains(event.target)) setDraft(null);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  if (!count) return null;
  const number = Number(draft);
  const valid = Number.isInteger(number) && number >= 1 && number <= count;
  function go(value, back) {
    const flow = pages();
    if (!flow) return;
    setOrigin(back ? null : flow.readingParagraph());
    flow.jumpParagraph(Math.min(flow.count, value));
    setDraft(null);
  }
  function close() {
    setDraft(null);
    trigger.current.focus();
  }
  return <div className="paragraph-jump" ref={group} onKeyDown={(event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  }}>
    {origin && <button type="button" title={'返回第 ' + origin + ' 段'} aria-label="返回跳转前的段落"
      onClick={() => go(origin, true)}><Undo2 size={15} /></button>}
    <button type="button" ref={trigger} className="paragraph-trigger" aria-label="定位段落" title="按正文段落序号跳转"
      aria-expanded={open} onClick={() => setDraft(open ? null : String(pages()?.readingParagraph() || 1))}>
      <LocateFixed size={15} /><span>定位</span>
    </button>
    {open && <form className="paragraph-popover" onSubmit={(event) => {
      event.preventDefault();
      if (valid) go(number, false);
    }}>
      <header><strong>跳转到段落</strong><button type="button" aria-label="关闭段落定位" onClick={close}><X size={15} /></button></header>
      <label>第<input ref={field} inputMode="numeric" aria-label="正文段落序号" value={draft}
        aria-invalid={!valid} onChange={(event) => setDraft(event.target.value.replace(/[^0-9]/g, ''))} />段
        <button type="submit" disabled={!valid}>前往</button></label>
      <small aria-live="polite">{valid ? '共 ' + count.toLocaleString('zh-CN') + ' 段正文，标题和列表不计入。'
        : '请输入 1 至 ' + count + ' 之间的序号。'}</small>
    </form>}
  </div>;
}
