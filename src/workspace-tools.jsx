import React, { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, FileClock, FileText, ListTree, Pin, PinOff, Search, X } from 'lucide-react';
import { fileStem } from './ui-utils';

function formatDate(value) {
  if (!value) return '尚未保存';
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(value);
}

export function TabActions({ tab: { path, pinned }, onPin, onClose }) {
  const PinIcon = pinned ? PinOff : Pin;
  const label = pinned ? '取消固定' : '固定标签';
  return <div className="tab-actions">
    <button type="button" className="tab-pin" title={label} aria-pressed={pinned} aria-label={label + ' ' + path}
      onClick={() => onPin(path)}><PinIcon size={13} /></button>
    <button type="button" title="关闭标签" aria-label={'关闭标签 ' + path} onClick={() => onClose(path)}><X size={14} /></button>
  </div>;
}

export function DocumentTabs({ tabs, active, onOpen, onClose, onPin }) {
  const ref = useRef(null);
  const names = new Map();
  for (const { path } of tabs) {
    const name = fileStem(path);
    names.set(name, (names.get(name) || 0) + 1);
  }
  useLayoutEffect(() => {
    if (active?.relativePath === tabs[0]?.path) { ref.current.scrollLeft = 0; return; }
    ref.current.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active?.relativePath, tabs]);
  return (
    <nav ref={ref} className="document-tabs" aria-label="打开的文档" onWheel={(event) => {
      if (event.deltaY) ref.current.scrollLeft += event.deltaY;
    }}>
      {tabs.map(({ path, pinned }) => {
        const current = path === active?.relativePath;
        return <div key={path} className="doc-tab" aria-current={current ? 'page' : undefined}>
          <button className="tab-name" title={path} onClick={() => !current && onOpen(path)}>
            {pinned ? <Pin size={13} /> : <FileText size={14} />}<span>{names.get(fileStem(path)) > 1 ? path : fileStem(path)}</span>
            {current && active.dirty && <i aria-label="未保存" />}
          </button>
          <TabActions tab={{ path, pinned }} onClose={onClose} onPin={onPin} />
        </div>;
      })}
    </nav>
  );
}

export function SelectionTools({ editor, tick, tools }) {
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    function align() {
      const sel = window.getSelection();
      if (!editor.isFocused || !sel?.rangeCount || sel.isCollapsed || !editor.view.dom.contains(sel.anchorNode)) {
        setPosition(null);
        return;
      }
      const range = sel.getRangeAt(0).getBoundingClientRect();
      const bounds = editor.view.dom.closest('.document-content')?.getBoundingClientRect();
      if (!bounds || range.bottom < bounds.top || range.top > bounds.bottom) {
        setPosition(null);
        return;
      }
      if (range.right + 225 < bounds.right && range.height < 60) {
        setPosition({ left: range.right + 115, top: range.y + range.height / 2 - 21 });
        return;
      }
      const left = Math.min(bounds.right - 110, Math.max(bounds.left + 110, range.x + range.width / 2));
      const top = range.top > bounds.top + 54 ? range.top - 49 : Math.min(bounds.bottom - 46, range.bottom + 6);
      setPosition({ left, top });
    }
    const frame = requestAnimationFrame(align);
    window.addEventListener('scroll', align, true);
    window.addEventListener('resize', align);
    editor.on('blur', align);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', align, true);
      window.removeEventListener('resize', align);
      editor.off('blur', align);
    };
  }, [editor, tick]);
  if (!position) return null;
  return <div role="toolbar" aria-label="选区格式" className="selection-tools" style={position}>
    {tools.map(({ label, active, action, icon: Icon }) => (
      <button key={label} type="button" title={label} aria-label={'选区' + label} aria-pressed={active}
        onMouseDown={(event) => event.preventDefault()} onClick={action}><Icon size={16} /></button>
    ))}
  </div>;
}

export function Inspector({ headings, pending, current, onFocusHeading, document, children }) {
  const jump = useRef(onFocusHeading);
  jump.current = onFocusHeading;
  const [showFacts, setShowFacts] = useState(false);
  const size = document.size || 0;
  return (
    <aside className="inspector">
      <Outline headings={headings} pending={pending} current={current} jump={jump} />
      {children}
      <details className="file-details" onToggle={event => setShowFacts(event.currentTarget.open)}>
        <summary className="inspector-title"><FileClock size={16} />文件信息<ChevronDown size={14} /></summary>
        {showFacts && <dl className="file-facts">
          <div><dt>文件路径</dt><dd title={document.relativePath}>{document.relativePath}</dd></div>
          <div><dt>修改时间</dt><dd>{formatDate(document.modifiedAt)}</dd></div>
          <div><dt>文件大小</dt><dd>{size < 1024 ? size + ' B' : (size / 1024).toFixed(1) + ' KB'}</dd></div>
        </dl>}
      </details>
    </aside>
  );
}

const Outline = React.memo(function Outline({ headings, pending, current, jump }) {
  const list = useRef(null);
  const positioned = useRef(false);
  const tail = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [manualPage, setManualPage] = useState(null);
  const [filter, setFilter] = useState('');
  const [folded, setFolded] = useState(new Set());
  const term = filter.trim().toLowerCase();
  const shown = [];
  let skipLevel = 7;
  headings.forEach((heading, index) => {
    if (term && !heading.text.toLowerCase().includes(term)) return;
    if (!term && heading.level > skipLevel) return;
    skipLevel = !term && folded.has(index) ? heading.level : 7;
    shown.push({ ...heading, index, branch: headings[index + 1]?.level > heading.level });
  });
  const active = shown.findIndex((entry) => entry.index === current);
  const first = manualPage && manualPage.current === current && manualPage.term === term
    ? Math.min(manualPage.first, Math.floor(Math.max(0, shown.length - 1) / 100) * 100)
    : Math.floor(Math.max(0, active) / 100) * 100;
  // The outline can otherwise create a hundred buttons during the first
  // editor layout. Keep the whole page available to search, Tab and jumps.
  const last = Math.min(first + 100, shown.length);
  const limit = !expanded && !first && !term && active < 16 ? Math.min(last, 16) : last;
  const deferred = limit < last;
  useLayoutEffect(() => {
    if (!deferred) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setExpanded(true);
    }, { rootMargin: '140px 0px' });
    observer.observe(tail.current);
    // Also expose off-screen entries to assistive technology and direct
    // navigation without requiring a scroll or a keyboard focus change.
    let idle;
    const frame = requestAnimationFrame(() => {
      idle = requestIdleCallback(() => setExpanded(true), { timeout: 500 });
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      if (idle != null) cancelIdleCallback(idle);
    };
  }, [deferred]);
  function page(offset) {
    setManualPage({ first: first + offset, current, term });
    list.current.scrollTop = 0;
  }
  useLayoutEffect(() => {
    const nav = list.current;
    // The first entry is already visible on mount. Reading geometry here
    // would force synchronous layout before the editor is attached.
    if (!positioned.current) {
      positioned.current = true;
      if (active === first) return;
    }
    const button = nav?.querySelector('[aria-current]');
    if (!button || term) return;
    const bounds = nav.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      nav.scrollTop += rect.top - bounds.top - (bounds.height - rect.height) / 2;
    }
  }, [current, term, first, active]);
  return (
      <section>
        <div className="inspector-title"><ListTree size={17} /><h2>大纲</h2><span>{pending ? '…' : headings.length}</span></div>
        {headings.length ? <>
          <div className="outline-filter">
            <Search size={14} /><input aria-label="筛选标题" placeholder="筛选标题" value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter' && shown.length) jump.current(shown[0].index);
                if (event.key === 'Escape') setFilter('');
              }} />
            {filter && <button aria-label="清空标题筛选" onClick={() => setFilter('')}><X size={14} /></button>}
          </div>
          <nav ref={list} className="outline-list" aria-label="文档大纲" onFocusCapture={() => setExpanded(true)}>
            {shown.slice(first, limit).map(({ index, branch, text, level }) => (
              <div key={index} className="outline-entry" style={{ '--outline-level': level }}>
                <button type="button" title={text} aria-current={index === current ? 'location' : undefined}
                  onClick={() => jump.current(index)}>{text || '未命名标题'}</button>
                {!term && branch && <button type="button" className="fold-heading" aria-expanded={!folded.has(index)}
                  aria-label={(folded.has(index) ? '展开 ' : '折叠 ') + text}
                  onClick={() => setFolded((prev) => {
                    const next = new Set(prev);
                    if (next.has(index)) next.delete(index);
                    else next.add(index);
                    return next;
                  })}>{folded.has(index) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>}
              </div>
            ))}
            {deferred && <div ref={tail} aria-hidden="true" style={{ height: (last - limit) * 32 }} />}
            {!shown.length && <p className="quiet-copy">没有匹配的标题</p>}
          </nav>
          {shown.length > 100 && <div className="outline-pages">
            <button aria-label="上一页标题" disabled={first === 0} onClick={() => page(-100)}><ChevronLeft size={15} /></button>
            <span>{first + 1}–{Math.min(shown.length, first + 100)} / {shown.length}</span>
            <button aria-label="下一页标题" disabled={first + 100 >= shown.length} onClick={() => page(100)}><ChevronRight size={15} /></button>
          </div>}
        </> : <p className="quiet-copy">{pending ? '正在整理大纲…' : '在正文中添加标题，即可在这里快速跳转。'}</p>}
      </section>
  );
});
