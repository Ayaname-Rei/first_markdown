import React, { useEffect, useState } from 'react';
import { Database, Zap, Radio, Trash2 } from 'lucide-react';

export function SearchSettings({ preferences, onChange }) {
  const [stats, setStats] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const fast = preferences.fastOpen !== false;
  const watching = preferences.watchEnabled !== false;
  const enabled = preferences.searchEnabled !== false;
  useEffect(() => {
    let mounted = true;
    window.inkspace.indexStats().then(value => {
      if (mounted) setStats(value);
    }).catch(() => { if (mounted) setStats({ unavailable: true }); });
    return () => { mounted = false; };
  }, []);
  async function clear() {
    setBusy(true);
    try {
      await window.inkspace.clearIndex();
      setStats({ count: 0, bytes: 0 });
      setMessage('索引已清除，笔记和历史版本均已保留。');
    } catch { setMessage('清除失败，请检查应用数据目录的写入权限。'); }
    finally { setBusy(false); }
  }
  return <div className="search-settings">
    <div className="sync-option">
      <div><Radio size={18} /><h3>监听文件变化</h3>
        <button role="switch" aria-label="监听文件变化" type="button" aria-checked={watching}
          onClick={() => onChange({ watchEnabled: !watching })}><i /></button></div>
      <p>自动更新已加载的目录。当前文档有外部变动时，会保留编辑内容并提示你查看差异。</p>
      <small>最多监听 512 个目录。网络盘或监听受限时可手动刷新文件夹。</small>
    </div>
    <div className="sync-option">
      <div><Database size={18} /><h3>持久化全文索引</h3>
        <button role="switch" aria-label="持久化全文索引" type="button" aria-checked={enabled}
          onClick={() => { setMessage(''); onChange({ searchEnabled: !enabled }); }}><i /></button></div>
      <p>在本机保存搜索和双链读取过的笔记特征，下次搜索可跳过无关文件。关闭后仍能搜索，已有索引可单独清除。</p>
      <small>不保存正文或明文路径。特征数据未加密，可能反映某些字词是否出现。单篇超过 256 KiB 时直接搜索原文。</small>
      <div className="index-summary">
        <span>{!stats ? '正在统计…' : stats.unavailable ? '索引不可用，已切换到逐篇搜索'
          : stats.count.toLocaleString('zh-CN') + ' 条记录 · 约 ' + (stats.bytes / 1048576).toFixed(2) + ' / 32 MiB'}</span>
        <button type="button" onClick={clear} disabled={busy || !stats || stats.count === 0}>
          <Trash2 size={14} />清除索引</button>
      </div>
      <div role="status">{message}</div>
    </div>
    <div className="sync-option">
      <div><Zap size={18} /><h3>快速打开文档</h3>
        <button role="switch" aria-label="快速打开文档" type="button" aria-checked={fast}
          onClick={() => onChange({ fastOpen: !fast })}><i /></button></div>
      <p>首页空闲时只预加载编辑器代码。悬停或聚焦打开按钮时再准备正文字体，不预读笔记。关闭后下次启动按需加载，减少首页内存占用。</p>
    </div>
  </div>;
}
