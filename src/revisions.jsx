import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileClock, FileWarning, Files, RefreshCw, Trash2, HardDrive } from 'lucide-react';
import { Modal, ModalHeading } from './modal';

function Compare({ draft, other, label }) {
  const panes = useRef([]);
  const [top, setTop] = useState(0);
  const { a, b, offset, length } = useMemo(() => {
    const a = draft.split(/\r?\n/);
    const b = other?.split(/\r?\n/);
    let offset = 0;
    while (b && offset < a.length && a[offset] === b[offset]) offset++;
    return { a, b, offset, length: Math.max(a.length, b?.length || 0) };
  }, [draft, other]);
  const changed = b && offset < length;
  // Avoid mounting hundreds of thousands of line nodes for a long note.
  const start = Math.min(length, Math.max(0, Math.floor(top / 22) - 20));
  const end = Math.min(length, start + 80);
  function sync(y) {
    if (b) for (const pane of panes.current) if (pane && pane.scrollTop !== y) pane.scrollTop = y;
    setTop(panes.current[0]?.scrollTop || 0);
  }
  useLayoutEffect(() => { sync(changed ? Math.max(0, (offset - 3) * 22) : 0); }, [changed, offset, other]);
  return <>
    <div className="compare-grid">
      {[a, b].map((lines, i) => (
        <section key={i}>
          <strong>{i ? label : '当前编辑内容'}</strong>
          <pre ref={(el) => { panes.current[i] = el; }} onScroll={(event) => sync(event.currentTarget.scrollTop)}>
            {lines ? <code style={{ paddingTop: start * 22, paddingBottom: (length - end) * 22 }}>
              {Array.from({ length: end - start }, (_, row) => {
                const n = start + row;
                return <span key={n} data-line={n + 1} className={b && a[n] !== b[n] ? 'changed' : ''}>{lines[n]}{'\n'}</span>;
              })}
            </code> : '无法读取磁盘文件，请先保留副本。'}
          </pre>
        </section>
      ))}
    </div>
    {b && <p>{changed ? '从第 ' + (offset + 1) + ' 行开始不同，按行号标出了差异。' :
      draft === other ? '两个版本内容相同。' : '两个版本的换行格式不同。'}</p>}
  </>;
}

export function RevisionDialog({ conflict, root, enabled, path, draft, onCopy, onReload, onClose }) {
  const [history, setHistory] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [index, setIndex] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const unavailable = conflict && conflict.disk == null;
  const title = unavailable ? '无法读取原文件' : conflict ? '文件已在其他位置修改' : '历史版本';
  const selected = history?.[index];
  const other = conflict ? conflict.disk : snapshot?.id === selected?.id ? snapshot?.content : undefined;
  useEffect(() => {
    if (conflict) return;
    let active = true;
    window.inkspace.listHistory(root, path).then((rows) => {
      if (active) { setHistory(rows); setIndex(0); }
    }).catch(() => { if (active) setError('无法读取本地版本记录。'); });
    return () => { active = false; };
  }, [root, path, conflict]);
  useEffect(() => {
    if (conflict || !selected) return;
    let active = true;
    window.inkspace.readHistory(root, path, selected.id).then((content) => {
      if (active) setSnapshot({ id: selected.id, content });
    }).catch(() => { if (active) setError('此版本已不可用，请重新打开版本记录。'); });
    return () => { active = false; };
  }, [root, path, selected, conflict]);
  async function clear() {
    await window.inkspace.clearHistory(root, path);
    setHistory([]);
    setSnapshot(null);
    setConfirm(false);
  }
  async function run(action) {
    setBusy(true);
    setError('');
    try { await action(); } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={title} className={conflict ? "revision-dialog" : "revision-dialog history-dialog"} busy={busy} onClose={onClose}>
      <ModalHeading title={title} icon={conflict ? FileWarning : FileClock} onClose={onClose} busy={busy} />
      <div className="revision-body">
        <b>{path}</b>
        {conflict ? <>
          <p>{unavailable ? '文件可能已移动或删除。自动保存已暂停，请另存副本以保留当前草稿。' : '自动保存已暂停。另存副本可保留两份内容，继续编辑不会覆盖磁盘文件。'}</p>
          <Compare draft={draft} other={other} label="磁盘上的版本" />
        </> : <>
          <p className="history-note"><HardDrive size={15} />{enabled ? '保存在本机，重启后仍可查看。每篇保留最近 30 个版本。' : '已暂停记录。可在设置的「本地文件」中重新启用。'}</p>
          {history?.length ? <div className="history-layout">
            <nav aria-label="版本时间线">
              {history.map((item, i) => (
                <button key={item.id} aria-pressed={item === selected} type="button" disabled={busy}
                  onClick={() => { setIndex(i); setError(''); setConfirm(false); }}>
                  <span>{new Date(item.time).toLocaleDateString('zh-CN')} · {(item.size / 1024).toFixed(1)} KB</span>
                  <strong>{new Date(item.time).toLocaleTimeString('zh-CN', { hour12: false })}</strong>
                </button>
              ))}
            </nav>
            <div>{other != null && <Compare draft={draft} other={other} label="选中的版本" />}</div>
          </div> : !error && <p className="history-empty">{history ? '暂无历史版本。修改并保存后，原文会出现在这里。' : '正在读取版本…'}</p>}
        </>}
        {confirm && <p role="alert">{conflict ? '重新载入会放弃当前草稿。确认已保留需要的内容？' : '将永久清除此文档的全部历史版本。当前文档不受影响。'}</p>}
        {error && <p role="alert">{error}</p>}
        <footer>
          {!conflict && history?.length > 0 && <button type="button" className={'dialog-button ' + (confirm ? 'danger' : '')}
            disabled={busy} onClick={() => confirm ? run(clear) : setConfirm(true)}><Trash2 size={15} />{confirm ? '确认清除' : '清除记录'}</button>}
          {conflict && <button type="button" className={'dialog-button ' + (confirm ? 'danger' : '')}
            disabled={busy || other == null} onClick={() => confirm ? run(onReload) : setConfirm(true)}>
            <RefreshCw size={15} />{confirm ? '确认放弃草稿' : '重新载入'}</button>}
          <button type="button" className="dialog-button" onClick={onClose} disabled={busy}>{conflict ? '继续编辑' : '返回'}</button>
          {(conflict || other != null) && <button type="button" className="dialog-button primary"
            disabled={busy} onClick={() => run(() => onCopy(conflict ? draft : other))}>
            <Files size={16} />{conflict ? '另存副本' : '恢复为副本'}</button>}
        </footer>
      </div>
    </Modal>
  );
}
