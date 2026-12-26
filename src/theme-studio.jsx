import React, { useState } from 'react';
import { Check, Plus, Trash2, Palette, Paintbrush, Bookmark, List } from 'lucide-react';
import { contrast, paletteIssue, paletteStyle, presets } from './palette';

const starters = presets.map((preset) => {
  const { paper, ink, accent } = preset[preset.original || 'light'];
  return { name: preset.name, paper, ink, accent };
});

export function ThemeStudio({ preferences, onChange }) {
  const saved = preferences.palettes || [];
  const current = saved.find((p) => p.id === preferences.paletteId);
  const [draft, setDraft] = useState(current || starters[presets.findIndex((p) => p.id === preferences.paletteId)] || starters[0]);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState('');
  const style = paletteStyle(draft);
  const issue = paletteIssue(draft) || (!draft.id && saved.length >= 12 ? '最多保存 12 个主题，请先移除旧主题。' :
    saved.some((p) => p.id !== draft.id && p.name === draft.name.trim()) ? '这个主题名已存在。' : '');
  function edit(next) { setDraft(next); setConfirm(false); setMessage(''); }
  function apply() {
    const item = { ...draft, name: draft.name.trim(), id: draft.id || crypto.randomUUID() };
    const palettes = draft.id ? saved.map((p) => p.id === item.id ? item : p) : [...saved, item];
    const sameBase = current?.id === item.id && current.paper === item.paper;
    onChange({ palettes, paletteId: item.id, theme: sameBase ? preferences.theme : style.theme });
    edit(item);
    setMessage('已应用「' + item.name + '」');
  }
  function remove() {
    if (!confirm) { setConfirm(true); return; }
    onChange({ palettes: saved.filter((p) => p.id !== draft.id), paletteId: draft.id === current?.id ? '' : preferences.paletteId });
    edit(starters[0]);
  }
  return <div className="theme-studio">
    <div className="palette-list">
      <h3>我的主题</h3>
      {saved.map((item) => <button type="button" key={item.id} aria-pressed={draft.id === item.id}
        onClick={() => edit(item)}><i style={{ background: item.accent }} />{item.name}
        {current === item && <Check size={14} />}</button>)}
      <button type="button" onClick={() => edit({ ...draft, id: undefined, name: '' })}><Plus size={14} />新主题</button>
    </div>
    <div className="palette-preview" style={style.vars}>
      <div><span><Bookmark size={14} />灵感手记</span><span><List size={14} />阅读清单</span></div>
      <div><b>山居小记</b><span>落日照进书房，风吹动了窗前的竹叶。</span><em>继续阅读 →</em>
        <code className="palette-code"><span className="sample-key">const</span> <span className="sample-name">note</span> = <span className="sample-string">"山居"</span> + <span className="sample-number">7</span> <span className="sample-comment">// 标题</span></code>
      </div>
    </div>
    <div className="starter-list"><Paintbrush size={15} />预设
      {starters.map((item) => <button type="button" key={item.name} onClick={() => edit(item)}>
        <i style={{ background: item.accent }} />{item.name}
      </button>)}
    </div>
    <label className="palette-name">主题名称<input maxLength={18} value={draft.name} placeholder="给主题取名"
      onChange={(e) => edit({ ...draft, name: e.target.value })} /></label>
    <div className="color-fields">
      {[['paper','纸张'], ['ink','文字'], ['accent','强调色']].map(([key, label]) => <label key={key}>
        <input type="color" aria-label={key === 'accent' ? '强调色' : label + '颜色'} value={draft[key]} onChange={(e) => edit({ ...draft, [key]: e.target.value })} />
        <span>{label}<code>{draft[key].toUpperCase()}</code></span>
      </label>)}
    </div>
    <p role={issue ? 'alert' : 'status'}>{issue || message || '正文对比度 ' + contrast(draft.ink, draft.paper).toFixed(1) + ':1 · 按钮和辅助文字会自动调整亮度。'}</p>
    <footer>{draft.id && <button className="remove-link" onClick={remove}><Trash2 size={14} />{confirm ? '确认删除主题' : '删除主题'}</button>}
      <button className="dialog-button primary" disabled={Boolean(issue)} onClick={apply}><Palette size={15} />保存并应用</button>
    </footer>
  </div>;
}
