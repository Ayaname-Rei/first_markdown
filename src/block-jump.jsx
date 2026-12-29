import React, { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CodeXml, Table2, Text, X, List, ListOrdered, ListChecks, Quote } from 'lucide-react';
import { blockLayout, jumpInBlock } from './block-layout';
import { partAt, tableCellAt, tableColumn } from './block-index';

const kinds = {
  bulletList: ['列表', '项', List],
  orderedList: ['有序列表', '项', ListOrdered],
  taskList: ['任务清单', '项', ListChecks],
  blockquote: ['引用', '段', Quote],
  paragraph: ['长段落', '字符', Text],
  table: ['表格', '行', Table2],
  codeBlock: ['代码块', '行', CodeXml],
};

function cellExcerpt(cell) {
  if (!cell) return '';
  const size = Math.min(cell.content.size, 120);
  const text = cell.textBetween(0, size, ' · ', part =>
    part.type.name === 'hardBreak' ? ' · ' : part.attrs.formula || part.attrs.alt || part.attrs.raw || '…');
  return text.trim() ? text + (size < cell.content.size ? '…' : '') : '空单元格';
}

export function BlockJump({ editor }) {
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState(null);
  const [chosenColumn, setColumn] = useState(0);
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
  const { info } = block;
  const [name, unit, Icon] = kinds[info.type];
  const valid = /^\d+$/.test(draft) && +draft > 0 && +draft <= info.count;
  const total = info.count.toLocaleString('zh-CN');
  const target = info.heights ? name + '序号' : info.type === 'table' ? '表格行号' : info.lines ? '代码行号' : '段内字符位置';
  const table = info.type === 'table';
  const column = table ? Math.min(chosenColumn, info.columns - 1) : 0;
  function stepColumn(delta) {
    setColumn(Math.max(0, Math.min(info.columns - 1, column + delta)));
  }
  const slot = table && valid && open ? tableCellAt(block, +draft - 1, column) : null;
  const targetCell = slot?.cell;
  const span = targetCell?.attrs;
  const merged = span && (span.colspan > 1 || span.rowspan > 1);
  const excerpt = cellExcerpt(targetCell);
  function step(delta) {
    if (!valid) return;
    setDraft(String(Math.max(1, Math.min(info.count, +draft + delta))));
  }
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
    // When reading away from the caret, start at the row under the
    // viewport center instead of jumping back to an off-screen selection.
    const { view } = editor;
    const pane = view.dom.closest('.document-content');
    if (pane && blocks.some(b => b.info.type === 'table')) {
      const box = pane.getBoundingClientRect();
      const y = box.top + box.height / 2;
      const hit = document.elementFromPoint(box.left + box.width / 2, y);
      const row = hit?.closest('.window-table tr');
      if (row && !row.classList.contains('folded-row')) {
        const visible = blocks.findIndex(b => b.info.type === 'table' && view.nodeDOM(b.pos)?.contains(row));
        if (visible >= 0) {
          const selected = current === visible && head.depth >= 3 && view.domAtPos(head.pos).node;
          const rect = selected && (selected.nodeType === 1 ? selected : selected.parentElement).getBoundingClientRect();
          if (!rect || rect.bottom < box.top || rect.top > box.bottom) {
            setIndex(visible);
            const index = Number(row.dataset.row ?? row.rowIndex);
            const cell = hit.closest('td,th');
            const ownIndex = cell ? [...row.cells].filter(c => !c.hasAttribute('data-continuation')).indexOf(cell) : 0;
            setColumn(cell?.hasAttribute('data-continuation') ? Number(cell.dataset.continuation)
              : tableColumn(blocks[visible], index, ownIndex));
            // The hit belongs to the first row of a rowspan. Keep its
            // logical column, but start the picker on the row in view.
            let physical = row;
            if (cell?.rowSpan > 1) {
              while (physical.getBoundingClientRect().bottom <= y &&
                physical.nextElementSibling?.matches('tr:not(.folded-row)')) {
                physical = physical.nextElementSibling;
              }
            }
            setDraft(String(Number(physical.dataset.row ?? physical.rowIndex) + 1));
            return;
          }
        }
      }
    }
    const offset = current < 0 ? 0 : head.pos - block.pos - 1;
    const position = table || info.heights ? partAt(info.starts, offset) : info.lines ? partAt(info.lines, offset) : offset;
    setIndex(active);
    setColumn(table && current >= 0 && head.depth >= 3 ? tableColumn(block, position, head.index(head.depth - 2)) : 0);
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
      {table && <div className="cell-columns">
        <button type="button" title="上一列（Shift + Page Up）" aria-label="预览上一列"
          disabled={!column} onClick={() => stepColumn(-1)}><ChevronLeft size={15} /></button>
        <select aria-label="选择表格列" value={column} onChange={event => setColumn(+event.target.value)}>
        {Array.from({ length: info.columns }, (_, i) =>
          <option key={i} value={i}>第 {i+1} 列　{tableCellAt(block, 0, i).cell?.textContent.slice(0, 40)}</option>)}
        </select>
        <button type="button" title="下一列（Shift + Page Down）" aria-label="预览下一列"
          disabled={column >= info.columns - 1} onClick={() => stepColumn(1)}><ChevronRight size={15} /></button>
      </div>}
      <label>第<input ref={input} inputMode="numeric" aria-label={target}
        onKeyDown={event => {
          if (!table || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.shiftKey) {
            if (event.key !== 'PageUp' && event.key !== 'PageDown') return;
            event.preventDefault();
            event.stopPropagation();
            stepColumn(event.key === 'PageUp' ? -1 : 1);
            return;
          }
          const delta = { ArrowUp: -1, ArrowDown: 1, PageUp: -10, PageDown: 10 }[event.key];
          if (!delta) return;
          event.preventDefault();
          event.stopPropagation();
          step(delta);
        }}
        value={draft} aria-invalid={!valid} onChange={e => setDraft(e.target.value.trim().replace(/[０-９]/g, c => String(c.charCodeAt(0) - 0xff10)))} />
        {unit}<button type="submit" disabled={!valid}>前往</button></label>
      {table && <div className="cell-excerpt">
        <div className="cell-preview-heading">
          <span>{merged ? <b>合并 · {span.rowspan} 行 × {span.colspan} 列</b> : valid
            ? '第 ' + Number(draft).toLocaleString('zh-CN') + ' 行 · 第 ' + (column + 1) + ' 列' : '内容预览'}</span>
          <div role="group" aria-label="逐行预览">
            <button type="button" aria-label="预览上一行" title="上一行（↑）" disabled={!valid || +draft === 1}
              onClick={() => step(-1)}><ChevronUp size={14} /></button>
            <button type="button" aria-label="预览下一行" title="下一行（↓）" disabled={!valid || +draft === info.count}
              onClick={() => step(1)}><ChevronDown size={14} /></button>
          </div>
        </div>
        <output aria-label="单元格内容预览" dir="auto" title={excerpt}>{excerpt || '输入有效行号查看内容'}</output>
        {merged && <span className="cell-origin" aria-live="polite">
          合并起点 · 第 {slot.origin + 1} 行 · 第 {slot.column + 1} 列
        </span>}
      </div>}
      {table && <div className="table-shortcuts" role="group" aria-label="按所选列快速定位">
        <button type="button" onClick={() => go(1)}>表头</button>
        <button type="button" onClick={() => go(Math.ceil(info.count / 2))}>中间行</button>
        <button type="button" onClick={() => go(info.count)}>末行</button>
      </div>}
      <small aria-live="polite">{!valid ? '请输入 1 至 ' + total + ' 的整数。'
        : info.heights ? '共 ' + total + ' ' + unit + '，按出现顺序从 1 开始。' : table ? <>共 {total} 行 × {info.columns} 列，首行为表头。<br />↑ ↓ 逐行，PgUp / PgDn 移动 10 行。<br />Shift + PgUp / PgDn 切换列。</> : info.lines ? '共 ' + total + ' 行，围栏不计入行号。'
          : '共 ' + total + ' 个位置，按 UTF-16 计数。'}</small>
    </form>}
  </div>;
}
