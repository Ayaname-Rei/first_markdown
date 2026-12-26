import { useShortcuts } from './shortcuts';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CaseSensitive, ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import { blockMounted, revealBlock } from './block-layout';
import { pageController } from './virtual-pages';
import { closeHistory } from '@tiptap/pm/history';
import { findInDocument, findInPreview, findInText, replaceInDocument } from './find';

function richRange(editor, match) {
  const start = editor.view.domAtPos(match.from, 1);
  const end = editor.view.domAtPos(match.to, -1);
  const range = new Range();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  return range;
}

// Keep all results for navigation and replacement, but bound the number of
// live DOM ranges. Each range participates in subsequent layout and edits.
const highlightRadius = 100;

// CSS highlights never inject markup into either the editing DOM or exported HTML.
function showRanges(matches, index, editor, viewport) {
  const other = new Highlight();
  const current = new Highlight();
  let selected;
  const pages = matches[index] && !('range' in matches[index]) && pageController(editor?.view.dom);
  if (pages) pages.reveal(matches[index].from);
  if (matches[index] && !('range' in matches[index])) revealBlock(editor, matches[index].from);
  const start = Math.max(0, index - highlightRadius);
  const end = Math.min(matches.length, index + highlightRadius + 1);
  for (let i = start; i < end; i++) {
    const match = matches[i];
    if (pages && !pages.mounted(match.from)) continue;
    if (!('range' in match) && !blockMounted(editor, match.from)) continue;
    const range = match.range || richRange(editor, match);
    if (i === index) {
      current.add(range);
      selected = range;
    } else other.add(range);
  }
  CSS.highlights.set('find-other', other);
  CSS.highlights.set('find-current', current);
  if (selected) {
    const block = selected.startContainer.parentElement.closest('pre, .tableWrapper');
    if (block) {
      const hit = selected.getBoundingClientRect();
      const bounds = block.getBoundingClientRect();
      if (hit.left < bounds.left || hit.right > bounds.right) block.scrollLeft += hit.left - bounds.left - 16;
    }
    const hit = selected.getBoundingClientRect();
    const bounds = viewport.getBoundingClientRect();
    if (hit.top < bounds.top + 12 || hit.bottom > bounds.bottom - 12) {
      viewport.scrollTop += hit.top - bounds.top - bounds.height * 0.35;
    }
  }
  return () => {
    CSS.highlights.delete('find-other');
    CSS.highlights.delete('find-current');
  };
}

export function FindBar({ request, mode, editor, markdown, source, contentRef, onClose, onMessage }) {
  const shortcuts = useShortcuts();
  const [query, setQuery] = useState(request.seed);
  const [replacement, setReplacement] = useState('');
  const [sensitive, setSensitive] = useState(false);
  const [expanded, setExpanded] = useState(request.replace);
  const [previewMatches, setPreviewMatches] = useState([]);
  const [index, setIndex] = useState(0);
  const [confirmAll, setConfirmAll] = useState(false);
  const field = useRef(null);
  const preview = mode === 'preview';
  const raw = mode === 'edit' || mode === 'split';
  const matches = useMemo(() => {
    if (raw) return findInText(markdown.replace(/\r\n?/g, '\n'), query, sensitive);
    if (preview) return previewMatches;
    return editor && !editor.isDestroyed ? findInDocument(editor.state.doc, query, sensitive) : [];
  }, [raw, preview, previewMatches, markdown, editor, query, sensitive]);
  const current = Math.min(index, matches.length - 1);

  useLayoutEffect(() => {
    if (request.seed) setQuery(request.seed);
    if (request.replace) setExpanded(true);
    field.current.focus();
    field.current.select();
  }, [request]);

  useLayoutEffect(() => {
    setConfirmAll(false);
    if (!preview) return;
    const root = contentRef.current;
    const refresh = () => {
      const article = root.querySelector('.markdown-preview');
      if (!article?.hasAttribute('aria-busy')) setPreviewMatches(findInPreview(article, query, sensitive));
    };
    refresh();
    // Preview is lazy loaded and may commit after the search bar.
    const observer = new MutationObserver(refresh);
    observer.observe(root.querySelector('.preview-pane'), { childList: true, subtree: true, attributeFilter: ['aria-busy'] });
    return () => observer.disconnect();
  }, [query, sensitive, markdown, contentRef, preview, mode]);

  useLayoutEffect(() => {
    if (raw) {
      source?.highlight(matches, current);
      return () => source?.highlight([], -1);
    }
    if (preview || (editor && !editor.isDestroyed && editor.view.dom.isConnected)) {
      return showRanges(matches, current, editor, contentRef.current);
    }
  }, [matches, current, editor, raw, preview, source, contentRef]);

  function move(by) {
    if (matches.length) setIndex((current + by + matches.length) % matches.length);
    setConfirmAll(false);
  }

  function close() {
    const hit = matches[current];
    onClose();
    if (raw) {
      if (hit) source?.select(hit.from, hit.to);
      else source?.focus();
    } else if (!preview && editor && !editor.isDestroyed) {
      if (hit) editor.commands.setTextSelection(hit);
      // Tiptap's focus command waits for a frame. Restore focus now so an
      // immediate Ctrl+Z is handled by the document after closing the bar.
      editor.view.focus();
    }
  }

  useEffect(() => {
    function shortcuts(event) {
      if (event.isComposing || document.querySelector('dialog[open]')) return;
      if (event.key === 'F3') {
        event.preventDefault();
        move(event.shiftKey ? -1 : 1);
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }
    window.addEventListener('keydown', shortcuts, true);
    return () => window.removeEventListener('keydown', shortcuts, true);
  });

  function replace(all) {
    if (current < 0 || preview) return;
    if (all && matches.length > 1 && !confirmAll) {
      setConfirmAll(true);
      return;
    }
    const hits = all ? matches : [matches[current]];
    if (raw) {
      if (!source) return;
      source.replace(hits, replacement);
    } else {
      const tr = replaceInDocument(closeHistory(editor.state.tr), hits, replacement);
      editor.view.dispatch(tr.setMeta('findReplace', true));
    }
    setConfirmAll(false);
    if (all) {
      setIndex(0);
      onMessage('已替换 ' + hits.length + ' 处，可在正文中按 Ctrl+Z 撤销');
    } else {
      const newHits = findInText(replacement, query, sensitive).length;
      setIndex((current + newHits) % Math.max(1, matches.length - 1 + newHits));
    }
  }

  return (
    <section className="find-bar" role="search" aria-label="文内查找">
      <div className="find-row">
        {!preview && <button type="button" className="top-icon" aria-expanded={expanded} aria-label="展开替换"
          title={'查找和替换 (' + shortcuts.查找和替换 + ')'} onClick={() => { setExpanded(!expanded); setConfirmAll(false); }}>
          {expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
        </button>}
        <div className="find-field">
          <Search size={16} />
          <input ref={field} aria-label="查找内容" placeholder={preview ? '在预览中查找' : raw ? '在源码中查找' : '在正文中查找'}
            value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) move(event.shiftKey ? -1 : 1);
            }} />
          <button className="top-icon" type="button" aria-label="区分大小写" title="区分大小写" aria-pressed={sensitive}
            onClick={() => { setSensitive(!sensitive); setIndex(0); }}><CaseSensitive size={19} /></button>
        </div>
        <output aria-live="polite" title={!raw && matches.length > highlightRadius + 1
          ? '显示全文匹配总数，仅高亮当前位置附近的结果' : undefined}>{query ? matches.length ? (current + 1) + ' / ' + matches.length : '无结果' : ''}</output>
        <button className="top-icon" type="button" disabled={!matches.length} onClick={() => move(-1)} aria-label="上一处" title="上一处 (Shift+Enter)"><ArrowUp size={17} /></button>
        <button className="top-icon" type="button" disabled={!matches.length} onClick={() => move(1)} aria-label="下一处" title="下一处 (Enter)"><ArrowDown size={17} /></button>
        <button className="top-icon" type="button" onClick={close} aria-label="关闭查找" title="关闭查找 (Esc)"><X size={17} /></button>
      </div>
      {expanded && !preview && <div className="find-row replace-row">
        <div className="find-field">
          <input aria-label="替换内容" value={replacement} placeholder="替换为，留空则删除"
            onChange={(event) => { setReplacement(event.target.value); setConfirmAll(false); }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) replace(false); }} />
        </div>
        <button type="button" disabled={!matches.length} onClick={() => replace(false)}>替换</button>
        <button type="button" disabled={!matches.length} className={confirmAll ? 'confirm' : ''} onClick={() => replace(true)}>
          {confirmAll ? '确认替换 ' + matches.length + ' 处' : '全部替换'}
        </button>
      </div>}
    </section>
  );
}
