import { useShortcuts } from './shortcuts';
import React, { useState } from 'react';
import { filterOptions } from './ui-utils';
import { findInText } from './find';
import { useResolvedTheme } from './appearance';
import { ArrowUpRight, FilePlus2, FileText, Folder, FolderOpen, Search, Moon, Settings2, ShieldCheck, Sun, X } from 'lucide-react';

export function Brand() {
  return (
    <span className="brand">
      <svg viewBox="0 0 56 56" fill="currentColor" aria-hidden="true">
        <path d="M5 49C15 35 28 22 43 11 32 21 23 31 17 40c7-1 13-4 17-8l-7 .5c8-2 12-4 15-9l-6 1.3C46 20 48 12 51 3 38 6 28 9 20 16l-2 10-.8-7C11 26 11 32 11 38L2 50c-1 2 1 3 3-1Z"/>
        <path d="M12 49c5-3 15-4 23-4l-6 1c12-1 16 .2 20 1-10-.5-27 0-37 2Z"/>
      </svg>
      Inkspace
    </span>
  );
}

export function ThemeButton({ theme, onChange }) {
  const dark = useResolvedTheme(theme) === 'dark';
  const label = dark ? '切换至浅色' : '切换至深色';
  return (
    <button type="button" className="top-icon" title={label} aria-label={label}
      onClick={() => onChange({ theme: dark ? 'light' : 'dark' })}>
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

// Keep native button activation and Tab order. Arrow keys skip the remove controls.
function navigateRecents(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing ||
    !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const buttons = [...event.currentTarget.querySelectorAll('.recent-open')];
  if (!buttons.length || (event.target.tagName === 'INPUT' && ['Home', 'End'].includes(event.key))) return;
  const current = buttons.indexOf(event.target.closest('li')?.querySelector('.recent-open'));
  const last = buttons.length - 1;
  const next = { Home: 0, End: last, ArrowUp: current <= 0 ? last : current - 1, ArrowDown: current === last ? 0 : current + 1 };
  event.preventDefault();
  buttons[next[event.key]].focus();
}

// Match across the directory/name boundary before splitting the two lines.
// Normalized slashes have the same offsets as the original Windows path.
function highlightPath(path, matches, start, end) {
  const pieces = [];
  let cursor = start;
  for (const { from, to } of matches) {
    if (from >= end || to <= cursor) continue;
    if (from > cursor) pieces.push(<span key={cursor}>{path.slice(cursor, from)}</span>);
    const left = Math.max(cursor, from);
    cursor = Math.min(to, end);
    pieces.push(<mark key={left}>{path.slice(left, cursor)}</mark>);
  }
  if (!pieces.length) return path.slice(start, end);
  if (cursor < end) pieces.push(<span key={cursor}>{path.slice(cursor, end)}</span>);
  return pieces;
}

function RecentItems({ files = [], folders, onOpenFile, onOpenFolder, onForget, searchRef }) {
  const shortcuts = useShortcuts();
  const [filter, setFilter] = useState('file');
  const [query, setQuery] = useState('');
  if (!files.length && !folders.length) return null;
  const both = files.length > 0 && folders.length > 0;
  const showFiles = both ? filter === 'file' : files.length > 0;
  const search = query.trim().replaceAll('\\', '/');
  const searching = Boolean(search);
  const terms = searching ? [...new Set(search.split(/\s+/))] : [];
  const documents = files.map(path => ({ path, kind: 'file', label: path.replaceAll('\\', '/'), detail: '文件' }));
  const directories = folders.map(path => ({ path, kind: 'folder', label: path.replaceAll('\\', '/'), detail: '文件夹' }));
  const items = searching
    ? filterOptions([...documents, ...directories], search)
    : showFiles ? documents : directories;
  const open = ({ path, kind }) => kind === 'file' ? onOpenFile(path) : onOpenFolder(path);
  const label = searching ? '搜索结果' : showFiles ? '最近打开的文件' : '最近打开的文件夹';

  function clearSearch() {
    setQuery('');
    searchRef.current.focus();
  }

  function handleKey(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      clearSearch();
    } else if (event.key === 'Enter' && event.target === searchRef.current) {
      event.preventDefault();
      if (items.length && !event.repeat) open(items[0]);
    } else navigateRecents(event);
  }

  function forget(event, { path, kind }) {
    const row = event.currentTarget.closest('li');
    const neighbor = row.nextElementSibling || row.previousElementSibling;
    const picker = row.closest('.welcome-content').querySelector(kind === 'file' ? '.open-file' : '.open-folder');
    const fallback = searching && files.length + folders.length > 1 ? searchRef.current : picker;
    (neighbor?.querySelector('.recent-open') || fallback).focus();
    onForget(path, kind);
  }

  return (
    <section className="recent-vaults" aria-label="最近打开" onKeyDown={handleKey}>
      <header>
        <div className="recent-search">
          <Search size={15} aria-hidden="true" />
          <input ref={searchRef} placeholder="搜索最近记录" aria-label="搜索最近记录"
            title={'按文件名或路径搜索 (' + shortcuts.搜索文件 + ')'}
            value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button type="button" aria-label="清空最近记录搜索"
            onClick={clearSearch}><X size={14} /></button>}
        </div>
        {searching ? <small role="status">{items.length} 个结果</small> : both && <div role="group" aria-label="最近打开的类型">
          <button type="button" aria-pressed={showFiles} onClick={() => setFilter('file')}>文件</button>
          <button type="button" aria-pressed={!showFiles} onClick={() => setFilter('folder')}>文件夹</button>
        </div>}
      </header>
      <ul key={label} aria-label={label} style={{ '--recent-rows': Math.max(files.length, folders.length) }}>
        {!items.length && <li className="recent-empty">没有匹配的记录，试试文件名或所在目录</li>}
        {items.map(item => {
          const { path, kind, detail } = item;
          const Icon = kind === 'file' ? FileText : Folder;
          const split = item.label.lastIndexOf('/') + 1;
          const start = split === path.length ? 0 : split;
          const matches = terms.flatMap(term => findInText(item.label, term)).sort((a, b) => a.from - b.from);
          return <li key={path}>
            <button type="button" className="recent-open" title={path} aria-label={'打开' + detail + ' ' + path} onClick={() => open(item)}>
              <Icon size={18} />
              <span><strong>{highlightPath(path, matches, start, path.length)}</strong>
                {start > 0 && <small><bdi dir="ltr">{highlightPath(path, matches, 0, start)}</bdi></small>}
              </span>
            </button>
            <button type="button" className="top-icon recent-remove" aria-label={'从最近记录移除 ' + path}
              title={'从最近记录移除，保留本地' + detail} onClick={event => forget(event, item)}><X size={15} /></button>
          </li>;
        })}
      </ul>
    </section>
  );
}

export function WelcomeScreen({ preferences, searchRef, onNew, onOpenFile, onOpenVault, onOpenRecent, onOpenRecentFile, onForgetRecent, onOpenDefaultAppSettings, onPreferences, onSettings }) {
  const shortcuts = useShortcuts();
  return (
    <main className="welcome-screen">
      <div className="welcome-controls">
        <ThemeButton theme={preferences.theme} onChange={onPreferences} />
        <button className="top-icon" type="button" onClick={onSettings} title="设置" aria-label="设置">
          <Settings2 size={19} />
        </button>
      </div>
      <section className="welcome-content">
        <h1><Brand /></h1>
        <p>专注写作的本地 Markdown 编辑器</p>
        <div className="welcome-actions">
          <button type="button" onClick={onNew}><FilePlus2 />新建文档<kbd aria-hidden="true">{shortcuts.新建文档}</kbd></button>
          <button type="button" className="open-file" onClick={onOpenFile}><FileText />打开文件<kbd aria-hidden="true">{shortcuts.打开文件}</kbd></button>
          <button type="button" className="open-folder" onClick={onOpenVault}><FolderOpen />打开文件夹<kbd aria-hidden="true">{shortcuts.打开文件夹}</kbd></button>
        </div>
        <RecentItems searchRef={searchRef} files={preferences.recentFiles} folders={preferences.recentVaults}
          onOpenFile={onOpenRecentFile} onOpenFolder={onOpenRecent} onForget={onForgetRecent} />
      </section>
      <footer>
        <span><ShieldCheck size={15} />文档仅保存在本机</span>
        <button type="button" onClick={onOpenDefaultAppSettings}>设为默认应用<ArrowUpRight size={14} /></button>
      </footer>
    </main>
  );
}
