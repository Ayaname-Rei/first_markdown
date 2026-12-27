import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, ArrowUpRight, Check, Command, CornerDownLeft, FileCode2, FilePlus2, FileText, Folder,
  FolderOpen, FolderPlus, HardDrive, History, Keyboard, Link2, Monitor, Moon, Palette, Pencil,
  RotateCcw, Search, SearchX, Sun, Trash2, Unlink, X,
} from 'lucide-react';
import { Modal, ModalHeading } from './modal';
import { fileErrorMessage, filterOptions, flattenFiles, nameError, normalizeLink } from './ui-utils';
import './dialogs.css';
import { useResolvedTheme } from './appearance';
import { presets } from './palette';
import { ThemeStudio } from './theme-studio';
import { BackupSettings } from './backup-settings';
import { useShortcuts, ShortcutSettings } from './shortcuts';

const themes = [['light', '浅色', Sun], ['dark', '深色', Moon], ['system', '跟随系统', Monitor]];
const fonts = [['sans', '无衬线'], ['serif', '衬线'], ['display', '书法标题']];
const sizes = [['compact', '小号'], ['normal', '标准'], ['large', '大号']];
const widths = [['narrow', '窄'], ['standard', '标准'], ['wide', '宽']];
const sections = [['外观与排版', Palette], ['快捷键', Keyboard], ['本地文件', HardDrive], ['自动备份', Archive], ['自定义主题', Palette]];

function AppearanceOptions({ view, onChange, compact = false }) {
  return [
    ['font', '字体', fonts], ['textSize', '字号', sizes], ['lineWidth', '行宽', widths],
  ].map(([key, label, options]) => (
    <div className={'option-row ' + key} key={key}>
      <span>{label}</span>
      <div role="group" aria-label={(compact ? '当前页面' : '默认') + label} className="choice-buttons">
        {options.map(([value, text]) => (
          <button type="button" key={value} aria-pressed={view[key] === value}
            className={view[key] === value ? 'active' : ''} onClick={() => onChange({ [key]: value })}>
            {key === 'font' && !compact && <span aria-hidden="true" style={{ fontFamily: 'var(--font-' + value + ')' }}>山水</span>}
            {text}
          </button>
        ))}
      </div>
    </div>
  ));
}

export function DocumentAppearanceControls({ view, onChange, onReset, customized }) {
  return (
    <div className="document-appearance" aria-label="当前页面样式">
      <header>
        <strong>页面样式</strong>
        <button type="button" disabled={!customized} onClick={onReset}><RotateCcw size={14} />恢复默认</button>
      </header>
      <AppearanceOptions compact view={view} onChange={onChange} />
      <p>只影响当前文档，样式会随文件保存。</p>
    </div>
  );
}

function ThemeOptions({ preferences, onChange }) {
  const mode = useResolvedTheme(preferences.theme);
  const selected = preferences.paletteId || '';
  const saved = preferences.palettes || [];
  const custom = saved.find(p => p.id === selected);
  return <>
    <div className="option-row">
      <span>明暗</span>
      <div role="group" aria-label="界面主题" className="choice-buttons">
        {themes.map(([value, text, Icon]) => (
          <button type="button" key={value} className={preferences.theme === value ? 'active' : ''}
            aria-pressed={preferences.theme === value} onClick={() => onChange({ theme: value })}>
            <Icon size={15} />{text}
          </button>
        ))}
      </div>
    </div>
    <div className="palette-heading">
      <h3>配色</h3>
      {saved.length > 0 && <label>我的主题
        <select aria-label="我的主题" value={custom?.id || ''}
          onChange={(e) => onChange({ paletteId: e.target.value })}>
          <option value="" disabled>选择已有主题</option>
          {saved.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>}
    </div>
    <div role="group" aria-label="配色" className="theme-grid">
      {presets.map((preset) => {
        const { paper, panel, ink, accent } = preset[mode];
        const active = selected === preset.id;
        return (
          <button type="button" key={preset.id} aria-pressed={active} onClick={() => onChange({ paletteId: preset.id })}>
            <span aria-hidden="true" className="theme-sample"
              style={{ '--sheet': paper, '--side': panel, '--mark': accent, '--text': ink }}>
              <b>Aa</b><i /><i />
            </span>
            <span>{preset.name}{active && <Check size={14} />}</span>
          </button>
        );
      })}
    </div>
  </>;
}

export function SettingsDialog({ preferences, onChange, onClose, onDefaults, initial, document, onBackup, onRestore }) {
  const [section, setSection] = useState(initial === 'backup' ? 3 : initial === 'theme' ? 4 : 0);
  return (
    <Modal className="settings-dialog" title="设置" onClose={onClose}>
      <aside>
        <h2>设置</h2>
        <nav aria-label="设置分类">
          {sections.map(([title, Icon], index) => (
            <button type="button" key={title} aria-pressed={section === index} onClick={() => setSection(index)}>
              <Icon size={17} />{title}
            </button>
          ))}
        </nav>
      </aside>
      <section key={section}>
        <header>
          <h2>{sections[section][0]}</h2>
          <button className="top-icon" type="button" onClick={onClose} aria-label="关闭设置"><X size={19} /></button>
        </header>
        {section === 0 && <>
          <ThemeOptions preferences={preferences} onChange={onChange} />
          <h3>默认排版</h3>
          <AppearanceOptions view={preferences} onChange={onChange} />
          <p>已单独设置样式的文档会保留自己的排版。</p>
        </>}
        {section === 4 && <ThemeStudio preferences={preferences} onChange={onChange} />}
        {section === 3 && <BackupSettings preferences={preferences} onChange={onChange}
          document={document} onBackup={onBackup} onRestore={onRestore} />}
        {section === 1 && <ShortcutSettings onChange={onChange} />}
        {section === 2 && <div className="file-guide">
          <h3>自动保存</h3>
          <p>停止输入后自动保存。检测到外部修改时会暂停写入，点击「查看差异」可以另存副本。点击状态栏的「版本」可以对比历史内容和恢复副本。</p>
          <div className="history-setting">
            <label><input type="checkbox" checked={preferences.historyEnabled !== false}
              onChange={(event) => onChange({ historyEnabled: event.target.checked })} />自动保留历史版本</label>
            <p>原文保存在本机应用数据目录内，不加密。每篇最多 30 版，单版最多 4 MB，总量 64 MB。关闭后不再新增，已有记录可在「版本」中清除。</p>
          </div>
          <h3>文档与子页面</h3>
          <p>子页面保存在与父文档同名的文件夹中。重命名或移至回收站时，同名文件夹也会一起移动。</p>
          <div className="folder-example">
            <span><FileText size={16} />旅行手记.md<small>父文档</small></span>
            <span><FolderOpen size={16} />旅行手记</span>
            <span><FileText size={16} />沿溪而行.md<small>子页面</small></span>
          </div>
          <button className="dialog-button" type="button" onClick={() => { onClose(); onDefaults(); }}>
            打开 Windows 默认应用设置 <ArrowUpRight size={15} />
          </button>
        </div>}
      </section>
    </Modal>
  );
}

export function SearchOverlay({ tree, rootPath, cache, listing, active, recent, onOpenFile, onClose }) {
  const files = useMemo(() => flattenFiles(tree).map((file) => ({
    label: file.name.replace(/\.(md|markdown)$/i, ''), detail: file.relativePath, icon: FileText,
  })), [tree]);
  const ordered = useMemo(() => {
    const paths = recent.filter(path => path !== active?.relativePath).slice(0, 5);
    if (!paths.length) return files;
    const first = new Map(paths.map(path => [path, null]));
    const rest = files.filter(file => {
      if (!first.has(file.detail)) return true;
      first.set(file.detail, { ...file, recent: true });
      return false;
    });
    return [...first.values()].filter(Boolean).concat(rest);
  }, [files, recent, active?.relativePath]);
  return <Picker items={ordered} files rootPath={rootPath} cache={cache} listing={listing} active={active} onOpenFile={onOpenFile} onClose={onClose} />;
}

export function Picker({ items, files, heading, rootPath, cache, listing, active, onOpenFile, onClose }) {
  const shortcuts = useShortcuts();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [fullText, setFullText] = useState(false);
  const [scan, setScan] = useState({ rows: [] });
  const term = query.trim();
  const filtered = useMemo(() => fullText ? [] : filterOptions(items, query), [items, query, fullText]);
  const matches = fullText ? (term && scan.term === term ? scan.rows : []) : filtered;
  const pending = listing?.scanning || (fullText && term && (scan.term !== term || !scan.done));
  const previousScan = useRef(null);
  useEffect(() => {
    if (!fullText || !term || listing?.scanning) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const rows = [];
      let failed = 0;
      const lower = term.toLowerCase();
      const previous = previousScan.current;
      // A longer literal cannot match a document excluded by a completed scan.
      const candidates = previous && previous.items === items && previous.active === active
        && previous.cache === cache && lower.includes(previous.term) ? previous.hits : items;
      const hits = [];
      let lastPaint = -Infinity;
      for (let i = 0; i < candidates.length && !cancelled; i += 6) {
        const batch = await Promise.all(candidates.slice(i, i + 6).map(async (file) => {
          try {
            const text = active?.relativePath === file.detail ? String(active.content)
              : cache ? await cache.read(file.detail) : (await window.inkspace.readDocument(rootPath, file.detail)).content;
            const offset = text.toLowerCase().indexOf(lower);
            if (offset < 0) return;
            let line = 1;
            for (let at = text.indexOf('\n'); at >= 0 && at < offset; at = text.indexOf('\n', at + 1)) line++;
            const snippet = text.slice(Math.max(0, offset - 24), offset + term.length + 48).replace(/\s+/g, ' ');
            return { file, snippet, line };
          } catch { failed++; }
        }));
        if (cancelled) return;
        for (const hit of batch) {
          if (!hit) continue;
          hits.push(hit.file);
          rows.push({ ...hit.file, snippet: hit.snippet, line: hit.line });
        }
        if (performance.now() - lastPaint >= 75) {
          lastPaint = performance.now();
          setScan({ term, rows: rows.slice(), progress: Math.min(i + 6, candidates.length), total: candidates.length });
        }
        // Cache hits resolve as microtasks. Yield to input even with a warm cache.
        if (i % 120 === 114) await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (!cancelled) {
        previousScan.current = failed ? null : { items, active, cache, term: lower, hits };
        setScan({ term, rows, done: true, failed });
      }
    }, 160);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [items, term, fullText, active, rootPath, cache, listing?.scanning]);
  const selected = Math.min(index, matches.length - 1);
  const list = useRef(null);
  const input = useRef(null);
  const Icon = files ? Search : Command;
  const title = heading || (files ? '搜索文件' : '命令面板');
  const placeholder = fullText ? '搜索工作区全文' : files ? '搜索文件名或路径' : '搜索命令';
  const choose = (item) => {
    onClose();
    if (files) onOpenFile(item.detail, fullText ? term : undefined);
    else item.action();
  };
  const update = (text) => { setQuery(text); setIndex(0); };
  // A vault can contain 10,000 files. Only mount the visible options plus
  // overscan. Fixed heights include the optional single-line search snippet.
  const [scroll, setScroll] = useState(0);
  const windowed = matches.length > 60;
  const rowHeight = fullText ? 80 : 60;
  const start = windowed ? Math.max(0, Math.min(matches.length - 20, Math.floor(scroll / rowHeight) - 6)) : 0;
  const end = windowed ? Math.min(start + 20, matches.length) : matches.length;
  useLayoutEffect(() => {
    const box = list.current;
    if (!box || selected < 0) return;
    if (!windowed) {
      box.children[selected]?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const top = selected * rowHeight;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + rowHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + rowHeight - box.clientHeight;
    setScroll(box.scrollTop);
  }, [selected, query, windowed, rowHeight]);

  function navigate(event) {
    if (!matches.length || event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(matches[selected]);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setIndex((selected + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    }
  }

  return (
    <Modal title={title} className={'picker ' + (files ? 'search-dialog' : 'command-dialog')} onClose={onClose}>
      <div className="dialog-search">
        <Icon size={21} />
        <input ref={input} placeholder={placeholder} aria-label={placeholder} value={query} onKeyDown={navigate}
          role="combobox" aria-expanded="true" aria-controls="picker-results" aria-activedescendant={selected >= start && selected < end ? 'choice-' + selected : undefined}
          onChange={(event) => update(event.target.value)} />
        {query && <button className="top-icon" type="button" aria-label="清空搜索" onClick={() => { update(''); input.current.focus(); }}><X size={16} /></button>}
        <button type="button" onClick={onClose} aria-label="关闭"><kbd>Esc</kbd></button>
      </div>
      <div className="picker-label">
        {rootPath ? <div className="choice-buttons" role="group" aria-label="搜索范围">
          {['文件名', '全文'].map((label, i) => <button type="button" key={label}
            className={fullText === Boolean(i) ? 'active' : ''} aria-pressed={fullText === Boolean(i)}
            onClick={() => { setFullText(Boolean(i)); setIndex(0); input.current.focus(); }}>{label}</button>)}
        </div> : title}
        <span aria-live="polite">{listing?.scanning ? '读取目录中 · ' : pending
          ? (scan.term === term && scan.total ? scan.progress + ' / ' + scan.total : '搜索中') + ' · ' : ''}
          {listing?.failed ? listing.failed + ' 个目录未读取 · ' : ''}{matches.length} 项{fullText && term && scan.failed ? ' · 跳过 ' + scan.failed + ' 篇' : ''}</span>
      </div>
      <div className={files ? 'search-result-list' : 'command-list'} role="listbox" id="picker-results" ref={list} aria-label={title}
        onScroll={windowed ? (event) => setScroll(event.currentTarget.scrollTop) : undefined}>
        {start > 0 && <div aria-hidden="true" style={{ height: start * rowHeight }} />}
        {matches.slice(start, end).map(({ label, detail, icon: ItemIcon, snippet, line, recent }, offset) => {
          const i = start + offset;
          const showRecent = recent && !term && !fullText;
          return <button key={files ? detail : label} aria-posinset={i + 1} aria-setsize={matches.length}
            style={windowed ? { height: rowHeight } : undefined} type="button" role="option" id={'choice-' + i} aria-selected={i === selected}
            tabIndex={-1} onMouseMove={() => setIndex(i)} onClick={() => choose(matches[i])} title={detail}>
            {showRecent ? <History size={18} /> : <ItemIcon size={18} />}<span><strong>{label}</strong><small>{detail}{line ? ' · 第 ' + line + ' 行' : ''}</small>
              {snippet && <small className="match-snippet">{snippet}</small>}</span>
            {showRecent && <small className="recent-label">最近</small>}
            {!files && shortcuts[label] && <kbd>{shortcuts[label]}</kbd>}
          </button>;
        })}
        {end < matches.length && <div aria-hidden="true" style={{ height: (matches.length - end) * rowHeight }} />}
      </div>
      {!matches.length && <div className="picker-empty"><SearchX size={30} />
        <strong>{pending ? '正在搜索…' : fullText && !term ? '输入关键词，搜索此文件夹内的 Markdown 原文' : items.length ? '没有匹配的' + (files ? '文档' : '命令') : '文件夹中还没有文档'}</strong>
        {query && <button type="button" onClick={() => { update(''); input.current.focus(); }}>清空关键词</button>}
      </div>}
      <footer><kbd>↑</kbd><kbd>↓</kbd>选择<kbd><CornerDownLeft size={13} /></kbd>{fullText ? '在源码中定位' : files ? '打开' : '执行'}</footer>
    </Modal>
  );
}

export function FileDialog({ dialog, onSubmit, onClose, location }) {
  const [value, setValue] = useState(dialog.value || '');
  const [template, setTemplate] = useState('plain');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rename = dialog.type === 'rename';
  const deleting = dialog.type === 'delete';
  const folder = dialog.type === 'new-folder' || (rename && dialog.node.kind === 'folder');
  const [title, label, Icon] = {
    'new-file': ['新建文档', '文档名称', FilePlus2], 'new-folder': ['新建文件夹', '文件夹名称', FolderPlus],
    'new-subpage': ['新建子页面', '子页面名称', FilePlus2], rename: ['重命名', '新名称', Pencil],
    delete: ['移至回收站？', '', Trash2],
  }[dialog.type];
  const issue = error || nameError(value, folder);
  const disabled = busy || (!deleting && (!value.trim() || Boolean(issue) || (rename && value.trim() === dialog.value)));
  async function submit(event) {
    event.preventDefault();
    if (disabled) return;
    setBusy(true);
    try {
      await onSubmit(value, template);
    } catch (error) {
      setError(fileErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={title} className={deleting ? 'confirm-dialog' : 'name-dialog'} busy={busy} onClose={onClose}>
      <ModalHeading title={title} icon={Icon} onClose={onClose} busy={busy} />
      <form onSubmit={submit}>
        {deleting ? <>
          <strong className="delete-name">{dialog.node.relativePath}</strong>
          <p>{dialog.node.kind === 'folder' ? '文件夹及其中的所有内容' : '文档及同名文件夹中的子页面'}将一起移至系统回收站，相关历史版本会被清除。</p>
        </> : <>
          <label>{label}
            <input placeholder={label} disabled={busy} value={value} aria-invalid={Boolean(issue)}
              onChange={(event) => { setError(''); setValue(event.target.value); }} />
          </label>
          <p className="file-location" title={location}><Folder size={16} />{location}</p>
          {!folder && !rename && <>
            <p>未填写扩展名时会自动添加 .md</p>
            <div className="template-options">
              <strong>文档模板</strong>
              <div className="choice-buttons" role="group" aria-label="文档模板">
                {[['plain', '空白'], ['diary', '日记'], ['meeting', '会议纪要'], ['study', '学习笔记']].map(([id, text]) =>
                  <button key={id} type="button" aria-pressed={id === template} className={id === template ? 'active' : ''}
                    onClick={() => setTemplate(id)}>{text}</button>)}
              </div>
            </div>
          </>}
          {rename && dialog.node?.children?.length > 0 && <p>子页面的路径也会一并更新。</p>}
        </>}
        {issue && <p role="alert">{issue}</p>}
        <footer>
          <button className="dialog-button" type="button" disabled={busy} data-initial={deleting || undefined} onClick={onClose}>取消</button>
          <button className={'dialog-button ' + (deleting ? 'danger' : 'primary')} type="submit" disabled={disabled}>
            {deleting ? '移至回收站' : rename ? '重命名' : '创建'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function LinkDialog({ draft, onSubmit, onRemove, onClose }) {
  const [url, setUrl] = useState(draft.url);
  const [text, setText] = useState(draft.text);
  const title = draft.url ? '编辑链接' : '插入链接';
  const href = normalizeLink(url);
  return (
    <Modal className="link-dialog" title={title} onClose={onClose}>
      <ModalHeading title={title} icon={Link2} onClose={onClose} />
      <form onSubmit={(event) => { event.preventDefault(); if (href) onSubmit(href, text.trim()); }}>
        <label>网址<input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com" /></label>
        {url.trim() && !href && <p role="alert">请输入有效的网页地址或 mailto 邮件地址。</p>}
        <label>显示文字<input value={text} onChange={(event) => setText(event.target.value)} placeholder="留空时显示网址" /></label>
        <footer>
          {draft.url && <button type="button" className="remove-link" onClick={onRemove}><Unlink size={15} />移除链接</button>}
          <button type="button" className="dialog-button" onClick={onClose}>取消</button>
          <button type="submit" className="dialog-button primary" disabled={!href}>{draft.url ? '保存修改' : title}</button>
        </footer>
      </form>
    </Modal>
  );
}

export function ExportMenu({ onExport }) {
  return (
    <div className="export-menu">
      {[
        ['md', 'Markdown (.md)', '保存源文件副本', FileText],
        ['html', 'HTML (.html)', '在浏览器中阅读', FileCode2],
        ['pdf', 'PDF (.pdf)', '保留排版，适合打印', FileText],
      ].map(([format, label, description, Icon]) => (
        <button type="button" key={format} aria-label={label} onClick={() => onExport(format)}>
          <Icon size={19} /><span><strong>{label}</strong><small>{description}</small></span>
        </button>
      ))}
    </div>
  );
}
