import React, { useState } from 'react';
import { FileClock, FileWarning, Files, RefreshCw } from 'lucide-react';
import { Modal, ModalHeading } from './modal';

// Keep snapshots in memory only and discard them when the workspace changes.
export function rememberRevision(history, path, content) {
  if (content.length > 2_000_000) return;
  const last = history.find((item) => item.path === path);
  if (last?.content === content) return;
  history.unshift({ path, content, time: Date.now() });
  let chars = 0;
  const limit = history.findIndex((item, i) => (chars += item.content.length) > 4_000_000 || i >= 30);
  if (limit !== -1) history.splice(limit);
}

function Compare({ draft, other, label }) {
  const a = draft.split(/\r?\n/);
  const b = other?.split(/\r?\n/);
  let offset = 0;
  while (b && offset < a.length && a[offset] === b[offset]) offset++;
  const changed = b && (offset < a.length || offset < b.length);
  return <>
    <div className="compare-grid">
      {[a, b].map((lines, i) => (
        <section key={i}>
          <strong>{i ? label : '当前编辑内容'}</strong>
          <pre ref={(el) => { if (el) el.scrollTop = Math.max(0, (offset - 3) * 22); }}>
            {lines ? lines.map((line, n) => <span key={n} className={b && a[n] !== b[n] ? 'changed' : ''}>{line}{'\n'}</span>)
              : '无法读取磁盘文件，请先保留副本。'}
          </pre>
        </section>
      ))}
    </div>
    {b && <p>{changed ? '从第 ' + (offset + 1) + ' 行开始不同，按行号标出了差异。' :
      draft === other ? '两个版本内容相同。' : '两个版本的换行格式不同。'}</p>}
  </>;
}

export function RevisionDialog({ conflict, history, path, draft, onCopy, onReload, onClose }) {
  const [index, setIndex] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = conflict ? '文件已在其他位置修改' : '本次工作区的版本记录';
  const other = conflict ? conflict.disk : history[index]?.content;
  async function run(action) {
    setBusy(true);
    setError('');
    try { await action(); } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={title} className="revision-dialog" busy={busy} onClose={onClose}>
      <ModalHeading title={title} icon={conflict ? FileWarning : FileClock} onClose={onClose} busy={busy} />
      <div className="revision-body">
        <b>{path}</b>
        <p>{conflict ? '自动保存已暂停。另存副本可保留两份内容，继续编辑不会覆盖磁盘文件。'
          : '显示此工作区内最近保存前的内容。关闭工作区后清除，恢复时另存为新文件。'}</p>
        {!conflict && (history.length ? <select aria-label="选择历史版本" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
          {history.map(({ time, content }, i) => <option key={i} value={i}>
            {new Date(time).toLocaleString('zh-CN')} · {content.length} 个字符
          </option>)}
        </select> : <p>尚无历史版本。修改文档并保存后可在这里查看旧版本。</p>)}
        {(conflict || history.length > 0) && <Compare draft={draft} other={other} label={conflict ? '磁盘上的版本' : '历史版本'} />}
        {confirm && <p role="alert">重新载入会放弃当前草稿。确认已保留需要的内容？</p>}
        {error && <p role="alert">{error}</p>}
        <footer>
          {conflict && <button type="button" className={'dialog-button ' + (confirm ? 'danger' : '')}
            disabled={busy || other == null} onClick={() => confirm ? run(onReload) : setConfirm(true)}>
            <RefreshCw size={15} />{confirm ? '确认放弃草稿' : '重新载入'}</button>}
          <button type="button" className="dialog-button" onClick={onClose} disabled={busy}>{conflict ? '继续编辑' : '返回'}</button>
          {(conflict || history.length > 0) && <button type="button" className="dialog-button primary"
            disabled={busy} onClick={() => run(() => onCopy(conflict ? draft : other))}>
            <Files size={16} />{conflict ? '另存副本' : '恢复为副本'}</button>}
        </footer>
      </div>
    </Modal>
  );
}
