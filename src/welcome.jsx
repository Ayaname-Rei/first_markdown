import { useShortcuts } from './shortcuts';
import React, { useState } from 'react';
import { useResolvedTheme } from './appearance';
import { ArrowUpRight, FilePlus2, FileText, Folder, FolderOpen, History, Moon, Settings2, ShieldCheck, Sun, X } from 'lucide-react';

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
  const current = buttons.indexOf(event.target.closest('li')?.querySelector('.recent-open'));
  const last = buttons.length - 1;
  const next = { Home: 0, End: last, ArrowUp: current <= 0 ? last : current - 1, ArrowDown: current === last ? 0 : current + 1 };
  event.preventDefault();
  buttons[next[event.key]].focus();
}

function RecentItems({ files = [], folders, onOpenFile, onOpenFolder, onForget }) {
  const [filter, setFilter] = useState('file');
  if (!files.length && !folders.length) return null;
  const both = files.length > 0 && folders.length > 0;
  const showFiles = both ? filter === 'file' : files.length > 0;
  const items = showFiles ? files : folders;
  const Icon = showFiles ? FileText : Folder;
  const label = showFiles ? '文件' : '文件夹';
  const open = showFiles ? onOpenFile : onOpenFolder;

  function forget(event, path) {
    const row = event.currentTarget.closest('li');
    const neighbor = row.nextElementSibling || row.previousElementSibling;
    // Keep focus in the list, or return to the picker when the list disappears.
    const picker = row.closest('.welcome-content').querySelector(showFiles ? '.open-file' : '.open-folder');
    (neighbor?.querySelector('.recent-open') || picker).focus();
    onForget(path, showFiles ? 'file' : 'folder');
  }

  return (
    <section className="recent-vaults" onKeyDown={navigateRecents}>
      <header>
        <h2><History size={15} />{both ? '最近打开' : '最近打开的' + label}</h2>
        {both && <div role="group" aria-label="最近打开的类型">
          <button type="button" aria-pressed={showFiles} onClick={() => setFilter('file')}>文件</button>
          <button type="button" aria-pressed={!showFiles} onClick={() => setFilter('folder')}>文件夹</button>
        </div>}
      </header>
      <ul key={label} aria-label={'最近打开的' + label} style={{ '--recent-rows': Math.max(files.length, folders.length) }}>
        {items.map(path => {
          const start = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
          const name = path.slice(start) || path;
          return <li key={path}>
            <button type="button" className="recent-open" title={path} aria-label={'打开' + label + ' ' + path} onClick={() => open(path)}>
              <Icon size={18} />
              <span><strong>{name}</strong>
                {name !== path && <small><bdi dir="ltr">{path.slice(0, start)}</bdi></small>}
              </span>
            </button>
            <button type="button" className="top-icon recent-remove" aria-label={'从最近记录移除 ' + path}
              title={'从最近记录移除，保留本地' + label} onClick={event => forget(event, path)}><X size={15} /></button>
          </li>;
        })}
      </ul>
    </section>
  );
}

export function WelcomeScreen({ preferences, onNew, onOpenFile, onOpenVault, onOpenRecent, onOpenRecentFile, onForgetRecent, onOpenDefaultAppSettings, onPreferences, onSettings }) {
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
        <RecentItems files={preferences.recentFiles} folders={preferences.recentVaults}
          onOpenFile={onOpenRecentFile} onOpenFolder={onOpenRecent} onForget={onForgetRecent} />
      </section>
      <footer>
        <span><ShieldCheck size={15} />文档仅保存在本机</span>
        <button type="button" onClick={onOpenDefaultAppSettings}>设为默认应用<ArrowUpRight size={14} /></button>
      </footer>
    </main>
  );
}
