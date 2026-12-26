import React, { useEffect, useState } from 'react';
import { Workflow, Code2, Eye, ZoomIn, ZoomOut } from 'lucide-react';
import { diagramImage } from './diagrams';
import { Modal, ModalHeading } from './modal';

const examples = {
  流程图: 'flowchart TD\n  A[整理资料] --> B{审核通过？}\n  B -->|是| C[发布]\n  B -->|否| D[修订]\n  D --> B',
  时序图: 'sequenceDiagram\n  作者->>编辑器: 打开文档\n  编辑器-->>作者: 展示内容\n  作者->>编辑器: 修改文字\n  编辑器-->>作者: 自动保存',
  状态图: 'stateDiagram-v2\n  [*] --> 草稿\n  草稿 --> 审核\n  审核 --> 已发布\n  审核 --> 草稿\n  已发布 --> [*]',
  思维导图: 'mindmap\n  root((写作计划))\n    准备\n      选题\n      资料\n    写作\n      初稿\n      修订',
};

export function DiagramDialog({ draft, onApply, onClose }) {
  const editing = draft.text != null;
  const [source, setSource] = useState(draft.text ?? examples.流程图);
  const [result, setResult] = useState({});
  const [zoom, setZoom] = useState(false);
  const current = result.source === source ? result : {};
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      diagramImage(source).then((src) => {
        if (active) setResult({ source, src });
      }).catch((error) => {
        if (active) setResult({ source, error: error.message });
      });
    }, 260);
    return () => { active = false; clearTimeout(timer); };
  }, [source]);
  const title = editing ? '编辑 Mermaid 图表' : '插入 Mermaid 图表';
  return <Modal className="diagram-dialog" title={title} onClose={onClose}>
    <ModalHeading title={title} icon={Workflow} onClose={onClose} />
    <form onSubmit={(event) => { event.preventDefault(); if (current.src) onApply(source); }}>
      <div className="diagram-templates">
        <span>示例</span>
        {Object.entries(examples).map(([label, text]) =>
          <button key={label} type="button" aria-pressed={text === source} onClick={() => setSource(text)}>{label}</button>)}
        {editing && <button type="button" onClick={() => setSource(draft.text)}>还原代码</button>}
      </div>
      <div className="diagram-split">
        <section>
          <header><Code2 size={16} />Mermaid 源码</header>
          <textarea aria-label="Mermaid 源码" spellCheck={false} value={source}
            onChange={(event) => setSource(event.target.value)} />
        </section>
        <section>
          <header><Eye size={16} />实时预览
            <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
              {zoom ? <ZoomOut size={15} /> : <ZoomIn size={15} />}{zoom ? '适应窗口' : '原始大小'}
            </button>
          </header>
          <div className={'diagram-stage' + (zoom ? ' zoom' : '')} aria-live="polite">
            {current.src ? <img src={current.src} alt="Mermaid 图表预览" /> : current.error
              ? <div className="diagram-error">请检查图表语法{'\n'}{current.error}</div> : '正在绘制图表…'}
          </div>
        </section>
      </div>
      <footer>
        <p>本机渲染 · Markdown 文件中保留可编辑的源码</p>
        <button type="button" className="dialog-button" onClick={onClose}>取消</button>
        <button type="submit" className="dialog-button primary" disabled={!current.src}>{editing ? '更新图表' : '插入图表'}</button>
      </footer>
    </form>
  </Modal>;
}
