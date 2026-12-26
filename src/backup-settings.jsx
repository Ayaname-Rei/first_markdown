import React, { useEffect, useState } from 'react';
import { Archive, FolderOpen, Files, RotateCcw, HardDrive, CloudOff } from 'lucide-react';

export function BackupSettings({ preferences, onChange, document, onBackup, onRestore }) {
  const { backupEnabled, backupParent, backupKeep } = preferences;
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const location = backupParent ? backupParent + (backupParent.includes('\\') ? '\\' : '/') + '.inkspace-backups' : '本机应用数据目录 · backups';
  useEffect(() => {
    let active = true;
    setList([]);
    if (!document) return;
    window.inkspace.listBackups(document.root, document.note).then((items) => {
      if (active) setList(items);
    }).catch(() => { if (active) setStatus({ error: true, text: '目录不可用，请检查磁盘或更换备份位置。' }); });
    return () => { active = false; };
  }, [backupParent, document?.root, document?.note]);
  async function run(fn) {
    setBusy(true);
    setStatus(null);
    try { await fn(); }
    catch (error) { setStatus({ error: true, text: error.message.split('Error: ').pop() }); }
    finally { setBusy(false); }
  }
  function choose(reset) {
    run(async () => {
      const next = await window.inkspace.chooseBackup(reset);
      if (next) onChange(next);
    });
  }
  return <div className="backup-settings">
    <div className="backup-rule">
      <label><input type="checkbox" checked={Boolean(backupEnabled)} disabled={busy}
        onChange={(e) => onChange({ backupEnabled: e.target.checked })} />保存时自动备份</label>
      <label>每篇保留<select aria-label="备份保留份数" value={backupKeep || 5} disabled={busy}
        onChange={(e) => onChange({ backupKeep: Number(e.target.value) })}>
        {[3, 5, 10, 20].map((n) => <option key={n} value={n}>{n} 份</option>)}
      </select></label>
    </div>
    <p>修改保存后，额外写入独立的 Markdown 文件。备份未加密，不含图片附件。超出份数后清理最旧的备份。</p>
    <div className="backup-location">
      <strong><HardDrive size={16} />备份位置</strong>
      <span title={location}>{location}</span>
      <div>
        <button disabled={busy} onClick={() => choose(false)}>更换位置</button>
        <button disabled={busy} onClick={() => run(() => window.inkspace.openBackups())}><FolderOpen size={14} />打开目录</button>
        {backupParent && <button disabled={busy} onClick={() => choose(true)}><RotateCcw size={14} />默认位置</button>}
      </div>
    </div>
    {status && <p role={status.error ? 'alert' : 'status'}>{status.text}</p>}
    {document ? <>
      <header><h3 title={document.note}>{document.note}</h3>
        <button className="dialog-button primary" disabled={busy} onClick={() => run(async () => {
          setList(await onBackup());
          setStatus({ text: '已创建备份。' });
        })}><Archive size={15} />立即备份</button>
      </header>
      {list.length ? <div className="backup-list">{list.map(({ id, time, size }) => <div key={id}>
        <span>{new Date(time).toLocaleString('zh-CN', { hour12: false })}</span>
        <small>{(size / 1024).toFixed(1)} KB</small>
        <button disabled={busy} onClick={() => run(async () => {
          const text = await window.inkspace.readBackup(document.root, document.note, id);
          if (await onRestore(text)) setStatus({ text: '已另存为新文件，原文未改动。' });
        })}><Files size={14} />恢复为副本</button>
      </div>)}</div> : <div className="backup-empty"><CloudOff size={17} />当前位置还没有这篇文档的备份</div>}
    </> : <p>打开文档后，可在这里手动备份或恢复为副本。</p>}
    <p>更换位置、重命名或删除原文后，已有备份仍保留在原目录。</p>
  </div>;
}
