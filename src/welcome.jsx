import { useShortcuts } from './shortcuts';
import React, { useSyncExternalStore } from 'react';
import { ArrowUpRight, ChevronRight, FilePlus2, FileText, Folder, FolderOpen, History, Moon, Settings2, ShieldCheck, Sun } from 'lucide-react';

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

const systemTheme = matchMedia('(prefers-color-scheme: dark)');
function listenForThemeChange(listener) {
  systemTheme.addEventListener('change', listener);
  return () => systemTheme.removeEventListener('change', listener);
}

export function ThemeButton({ theme, onChange }) {
  const systemDark = useSyncExternalStore(listenForThemeChange, () => systemTheme.matches);
  const dark = theme === 'dark' || (theme === 'system' && systemDark);
  const label = dark ? '切换至浅色' : '切换至深色';
  return (
    <button type="button" className="top-icon" title={label} aria-label={label}
      onClick={() => onChange({ theme: dark ? 'light' : 'dark' })}>
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

export function WelcomeScreen({ preferences, onNew, onOpenFile, onOpenVault, onOpenRecent, onOpenDefaultAppSettings, onPreferences, onSettings }) {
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
          <button type="button" onClick={onOpenFile}><FileText />打开文件<kbd aria-hidden="true">{shortcuts.打开文件}</kbd></button>
          <button type="button" onClick={onOpenVault}><FolderOpen />打开文件夹<kbd aria-hidden="true">{shortcuts.打开文件夹}</kbd></button>
        </div>
        {preferences.recentVaults.length > 0 && (
          <section className="recent-vaults">
            <h2><History size={15} />最近打开的文件夹</h2>
            <div>
              {preferences.recentVaults.map((root) => (
                <button key={root} type="button" title={root} onClick={() => onOpenRecent(root)}>
                  <Folder size={16} /><span>{root.split(/[\\/]/).pop() || root}</span>
                  <small>{root}</small><ChevronRight size={15} />
                </button>
              ))}
            </div>
          </section>
        )}
      </section>
      <footer>
        <span><ShieldCheck size={15} />文档仅保存在本机</span>
        <button type="button" onClick={onOpenDefaultAppSettings}>设为默认应用<ArrowUpRight size={14} /></button>
      </footer>
    </main>
  );
}
