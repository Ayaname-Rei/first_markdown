import React, { useState } from 'react';
import { Scaling, RotateCcw } from 'lucide-react';
import { Modal, ModalHeading } from './modal';

export function ImageSizeDialog({ image, onApply, onClose }) {
  const { src, natural, height, alt, width } = image;
  const [draft, setDraft] = useState(width || '');
  const px = Number(draft) || natural;
  const issue = draft !== '' && (!Number.isInteger(Number(draft)) || Number(draft) < 1 || Number(draft) > 8192);
  const scale = Math.min(100, px / Math.min(800, natural) * 100) + '%';
  return <Modal className="image-size-dialog" title="调整图片尺寸" onClose={onClose}>
    <ModalHeading title="调整图片尺寸" icon={Scaling} onClose={onClose} />
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!issue) onApply(draft === '' ? null : px);
    }}>
      <div className="image-sample"><img src={src} alt={alt} style={{ width: scale, maxHeight: scale }} /></div>
      <div className="size-facts"><span>原图 {natural} × {height}</span><strong>{issue ? '宽度无效' : px + ' × ' + Math.round(px * height / natural) + ' px'}</strong></div>
      <div className="image-input">
        <input type="range" min="1" max={Math.min(8192, Math.max(1200, natural))} value={px}
          aria-label="拖动调整宽度" onChange={(e) => setDraft(e.target.value)} />
        <input type="number" step="1" min="1" max="8192" data-initial value={draft} placeholder={String(natural)}
          aria-label="图片宽度" onChange={(e) => setDraft(e.target.value)} /> px
      </div>
      <div className="choice-buttons">
        {[25, 50, 75, 100].map((percent) => {
          const value = Math.max(1, Math.round(natural * percent / 100));
          return <button key={percent} type="button" className={px === value ? 'active' : ''} disabled={value > 8192}
            onClick={() => setDraft(value)}>{percent}%</button>;
        })}
      </div>
      <p>{issue ? '请输入 1 到 8192 之间的整数。' : '保持原图比例，超出页面宽度时自动缩小。留空可恢复原图。'}</p>
      <footer>
        <button type="button" className="remove-link" onClick={() => setDraft('')}><RotateCcw size={14} />恢复原图</button>
        <button type="button" className="dialog-button" onClick={onClose}>取消</button>
        <button type="submit" className="dialog-button primary" disabled={issue}>应用尺寸</button>
      </footer>
    </form>
  </Modal>;
}
