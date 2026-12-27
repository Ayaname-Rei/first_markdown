import React, { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, CodeXml, Table2, Text, X, List, ListOrdered, ListChecks, Quote } from 'lucide-react';
import { blockLayout, jumpInBlock } from './block-layout';
import { partAt } from './block-index';

const kinds = {
  bulletList: ['列表', '项', List],
  orderedList: ['有序列表', '项', ListOrdered],
  taskList: ['任务清单', '项', ListChecks],
  blockquote: ['引用', '段', Quote],
  paragraph: ['长段落', '字符', Text],
  table: ['表格', '行', Table2],
  codeBlock: ['代码块', '行', CodeXml],
};

export function BlockJump({ editor }) {
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState(null);
  const [column, setColumn] = useState(0);
  const group = useRef(null);
  const trigger = useRef(null);
  const input = useRef(null);
  const open = draft !== null;
  useLayoutEffect(() => {
    if (!open) return;
    input.current?.select();
    function outside(event) {
      if (!group.current?.contains(event.target)) setDraft(null);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const blocks = blockLayout(editor)?.blocks;
  if (!blocks?.length) return null;
  const head = editor.state.selection.$head;
  const current = blocks.findLastIndex(({ pos, node }) => pos < head.pos && head.pos < pos + node.nodeSize);
  const active = !open && current >= 0 ? current : Math.min(index, blocks.length - 1);
  const block = blocks[active];
  const { info, node } = block;
  const [name, unit, Icon] = kinds[info.type];
  const valid = Number.isInteger(+draft) && +draft > 0 && +draft <= info.count;
  const total = info.count.toLocaleString('zh-CN');
  const target = info.heights ? name + '序号' : info.type === 'table' ? '表格行号' : info.lines ? '代码行号' : '段内字符位置';
  const table = info.type === 'table';
  function go(number) {
    setDraft(null);
    jumpInBlock(editor, block, number, column);
  }
  function close() {
    setDraft(null);
    trigger.current.focus();
  }
  function toggle() {
    if (open) return close();
    const offset = current < 0 ? 0 : head.pos - block.pos - 1;
    const position = table || info.heights ? partAt(info.starts, offset) : info.lines ? partAt(info.lines, offset) : offset;
    setIndex(active);
    setColumn(table && current >= 0 && head.depth >= 3 ? head.index(head.depth - 2) : 0);
    setDraft(String(Math.min(position + 1, info.count)));
  }
  return <div className="paragraph-jump block-jump" ref={group} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); close(); }
  }}>
    <button type="button" className="paragraph-trigger" ref={trigger} onClick={toggle}
      title={'定位到' + name + '中的指定' + unit} aria-label="块内定位" aria-expanded={open}>
      <Icon size={15} /><span>{name} · {total} {unit}</span><ChevronDown size={13} />
    </button>
    {open && <form className="paragraph-popover block-popover" onSubmit={event => {
      event.preventDefault();
      if (valid) go(+draft);
    }}>
      <header><strong>{info.heights ? '定位' + name : table ? '定位单元格' : info.lines ? '跳转到代码行' : '定位段内字符'}</strong>
        <button type="button" aria-label="关闭块内定位" onClick={close}><X size={15} /></button></header>
      {blocks.length > 1 && <select aria-label="选择内容块" value={active} onChange={event => {
        setIndex(+event.target.value); setDraft('1'); setColumn(0);
      }}>{blocks.map(({ info }, i) => <option key={i} value={i}>{i + 1} · {kinds[info.type][0]}（{info.count.toLocaleString('zh-CN')} {kinds[info.type][1]}）</option>)}</select>}
      {table && <select aria-label="选择表格列" value={column} onChange={event => setColumn(+event.target.value)}>
        {node.firstChild.content.content.map((cell,i) =>
          <option key={i} value={i}>第 {i+1} 列　{cell.textContent.slice(0, 40)}</option>)}
      </select>}
      <label>第<input ref={input} inputMode="numeric" aria-label={target}
        value={draft} aria-invalid={!valid} onChange={e => setDraft(e.target.value.replace(/[^0-9]/g, ''))} />
        {unit}<button type="submit" disabled={!valid}>前往</button></label>
      {table && <div className="table-shortcuts" role="group" aria-label="按所选列快速定位">
        <button type="button" onClick={() => go(1)}>表头</button>
        <button type="button" onClick={() => go(Math.ceil(info.count / 2))}>中间行</button>
        <button type="button" onClick={() => go(info.count)}>末行</button>
      </div>}
      <small aria-live="polite">{!valid ? '请输入 1 至 ' + total + ' 的整数。'
        : info.heights ? '共 ' + total + ' ' + unit + '，按出现顺序从 1 开始。' : table ? '共 ' + total + ' 行，表头为第 1 行。' : info.lines ? '共 ' + total + ' 行，围栏不计入行号。'
          : '共 ' + total + ' 个位置，按 UTF-16 计数。'}</small>
    </form>}
  </div>;
}
