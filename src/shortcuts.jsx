import React, { createContext, useContext, useState } from 'react';
import { Keyboard, RotateCcw, Search } from 'lucide-react';
import { defaults, keyCombo, keyIssue } from './shortcut-map';

export const ShortcutContext = createContext(defaults);
export const useShortcuts = () => useContext(ShortcutContext);

export function ShortcutSettings({ onChange }) {
  const bindings = useShortcuts();
  const [listening, setListening] = useState('');
  const [message, setMessage] = useState('');
  const [issue, setIssue] = useState(false);
  const [term, setTerm] = useState('');
  const matches = Object.entries(bindings).filter(([name, combo]) =>
    (name + combo).toLowerCase().includes(term.trim().toLowerCase()));
  function update(name, combo) {
    const problem = keyIssue(combo, name, bindings);
    setIssue(Boolean(problem));
    if (problem) { setMessage(problem); return; }
    const next = { ...bindings, [name]: combo };
    onChange({ shortcuts: Object.fromEntries(Object.entries(next).filter(([id, value]) => defaults[id] !== value)) });
    setListening('');
    setMessage('已更新「' + name + '」');
  }
  function record(event, name) {
    if (listening !== name) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { setListening(''); setMessage(''); return; }
    const combo = keyCombo(event.nativeEvent);
    if (combo) update(name, combo);
  }
  return <>
    <div className="binding-bar">
      <label><Search size={16} /><input type="search" aria-label="搜索快捷键" placeholder="搜索操作或按键"
        value={term} onChange={(e) => setTerm(e.target.value)} /></label>
      <button type="button" onClick={() => { setIssue(false); onChange({ shortcuts: {} }); setMessage('已恢复默认快捷键'); }}>
        <RotateCcw size={15} />恢复全部默认</button>
    </div>
    <p aria-live="polite" className="binding-message" role={issue && message ? 'alert' : 'status'}>{message || '点击按键后直接录入新组合，按 Esc 取消。'}</p>
    <div className="binding-list">
      {matches.map(([name, value]) => (
        <div key={name} className={listening === name ? 'recording' : ''}>
          <span>{name}</span>
          <button type="button" aria-label={'修改快捷键 ' + name} onKeyDown={(e) => record(e, name)}
            onClick={() => { setMessage(''); setListening(name); }}
            onBlur={() => setListening('')}>
            {listening === name ? <><Keyboard size={15} />请按新组合</> : <kbd>{value}</kbd>}
          </button>
          <button type="button" aria-label={'重置快捷键 ' + name} disabled={value === defaults[name]} title="恢复默认"
            onClick={() => update(name, defaults[name])}><RotateCcw size={14} /></button>
        </div>
      ))}
      {!matches.length && <p>没有匹配的操作</p>}
    </div>
  </>;
}
