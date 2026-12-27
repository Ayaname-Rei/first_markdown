import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FilePlus2, FileText, FileWarning, Folder, FolderOpen, FolderPlus,
  FolderSearch, LoaderCircle, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { rowWindow, treeRowIndex } from './workspace';
import { fileStem, fileErrorMessage } from './ui-utils';

const rowHeight = 38;

export const VaultTree = React.memo(function VaultTree({ node, expandedFolders, query, activePath,
  selectedFolder, nodeMenu, onToggleFolder, onOpenFile, onOpenMenu, onCreateFile, onCreateFolder,
  onCreateSubpage, onRename, onDelete, onReveal, issue, locate, scanning }) {
  const rows = useMemo(() => treeRowIndex(node, expandedFolders, query), [node, expandedFolders, query]);
  const scroll = useRef(null);
  const mounted = useRef(false);
  const nextFocus = useRef(null);
  const [viewport, setViewport] = useState({ top: 0, height: 500 });
  const { first, end } = rowWindow(rows.length, viewport.top, viewport.height, rowHeight);

  function measure() {
    // Scrolling by pixels within a row leaves the rendered range unchanged.
    const { scrollTop, clientHeight: height } = scroll.current;
    const top = Math.floor(scrollTop / rowHeight) * rowHeight;
    setViewport(old => old.top === top && old.height === height ? old : { top, height });
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(scroll.current);
    return () => observer.disconnect();
  }, []);
  function reveal(index) {
    const box = scroll.current;
    const y = index * rowHeight;
    if (y < box.scrollTop) box.scrollTop = y;
    else if (y + rowHeight > box.scrollTop + box.clientHeight) box.scrollTop = y + rowHeight - box.clientHeight;
    measure();
  }
  const activeIndex = useMemo(() => rows.indexOfPath(activePath), [rows, activePath]);
  useLayoutEffect(() => {
    // A new scroller is already at the top. Let ResizeObserver measure
    // after the editor mounts instead of forcing layout of the empty shell.
    if (!mounted.current) {
      mounted.current = true;
      if (query || activeIndex <= 0) return;
    }
    if (query || activeIndex < 0) {
      scroll.current.scrollTop = 0;
      measure();
    } else reveal(activeIndex);
  }, [query, activePath, activeIndex, locate]);

  useLayoutEffect(() => {
    if (nextFocus.current == null) return;
    const button = scroll.current.querySelector('[data-index="' + nextFocus.current + '"] .tree-main');
    button?.focus({ preventScroll: true });
    nextFocus.current = null;
  });
  function move(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.target.matches('.tree-main')) return;
    const index = Number(event.target.parentNode.dataset.index);
    const next = { Home: 0, End: rows.length - 1, ArrowUp: index - 1, ArrowDown: index + 1 }[event.key];
    if (next == null) return;
    event.preventDefault();
    if (next < 0 || next >= rows.length) return;
    reveal(next);
    const mounted = scroll.current.querySelector('[data-index="' + next + '"] .tree-main');
    if (mounted) mounted.focus({ preventScroll: true });
    else nextFocus.current = next;
  }
  return <div className="tree-scroll" ref={scroll} onScroll={() => { measure(); if (nodeMenu) onOpenMenu?.(null); }} onKeyDown={move} aria-label="工作区文件">
    <div style={{ paddingTop: first * rowHeight, paddingBottom: (rows.length - end) * rowHeight }}>
      {rows.slice(first, end).map(({ node, depth, open }, i) => {
        const file = node.kind === 'file';
        const path = node.relativePath;
        const current = activePath === path;
        const warning = issue?.path === path ? issue.message : node.error && fileErrorMessage({ message: node.error });
        const toggle = () => onToggleFolder(node.directory, Boolean(node.error));
        const Expand = open ? ChevronDown : ChevronRight;
        const Icon = warning ? FileWarning : file ? FileText : open ? FolderOpen : Folder;
        const menuLabel = file ? '文件操作' : '文件夹操作';
        const busy = open && !node.children && !node.error && !query;
        return <div key={path} data-index={first + i} style={{ '--depth': Math.min(depth, 6) }}
          className={'tree-row ' + (file ? 'file-row' : 'folder-row') + (current ? ' active' : '') +
            (selectedFolder === path ? ' selected' : '') + (warning ? ' tree-warning' : '')}>
          {file && node.directory && !query && <button type="button" className="page-toggle" onClick={toggle}
            aria-expanded={open} aria-label={(open ? '收起' : '展开') + '子页面 ' + node.name}><Expand size={14} /></button>}
          <button type="button" className={'tree-main ' + (file ? 'file-main' : 'folder-main')}
            aria-current={current ? 'page' : undefined} aria-expanded={!file ? open : undefined}
            title={warning ? path + ' · ' + warning : path} onClick={file ? () => onOpenFile(path) : toggle}>
            {!file && <Expand size={14} />}
            {busy ? <LoaderCircle size={15} className="branch-loading" /> : <Icon size={16} />}
            <span>{file ? fileStem(node.name) : node.name}</span>
          </button>
          {onOpenMenu && <button className="tree-more" type="button" onClick={() => onOpenMenu(node)}
            title={menuLabel} aria-label={menuLabel}><MoreHorizontal size={15} /></button>}
          {nodeMenu?.relativePath === path && <NodeMenu node={node}
            onNewFile={() => onCreateFile(path)} onNewFolder={() => onCreateFolder(path)} onNewSubpage={() => onCreateSubpage(node)}
            onRename={() => onRename(node)} onDelete={() => onDelete(node)} onReveal={() => onReveal(node)} />}
        </div>;
      })}
    </div>
    {!rows.length && <div className="empty-tree"><FolderSearch size={20} />
      {scanning ? '正在读取目录…' : query ? '没有匹配的页面' : '文件夹中还没有页面'}</div>}
  </div>;
});

function NodeMenu({ node, onNewFile, onNewFolder, onNewSubpage, onRename, onDelete, onReveal }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    const anchor = menu.previousElementSibling;
    const tree = anchor.closest('.tree-scroll');
    const position = () => {
      const bounds = tree.getBoundingClientRect();
      const { right, top, bottom } = anchor.getBoundingClientRect();
      menu.hidden = top >= bounds.bottom || bottom <= bounds.top;
      menu.style.left = Math.max(8, right - menu.offsetWidth + 8) + 'px';
      menu.style.top = (bottom + menu.offsetHeight + 12 < innerHeight ? bottom + 4 : top - menu.offsetHeight - 4) + 'px';
    };
    position();
    tree.addEventListener('scroll', position);
    window.addEventListener('resize', position);
    return () => {
      tree.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
    };
  }, []);
  return (
    <div ref={ref} className='node-menu'>
      {node.kind === 'folder' && <><button type='button' onClick={onNewFile}><FilePlus2 size={15} /> 新建页面</button><button type='button' onClick={onNewFolder}><FolderPlus size={15} /> 新建文件夹</button></>}
      {node.kind === 'file' && <button type='button' onClick={onNewSubpage}><FilePlus2 size={15} /> 新建子页面</button>}
      <button type='button' onClick={onRename}><Pencil size={15} /> 重命名</button>
      <button type='button' onClick={onReveal}><Folder size={15} /> 在资源管理器中显示</button>
      <button className='danger' type='button' onClick={onDelete}><Trash2 size={15} /> 删除</button>
    </div>
  );
}
