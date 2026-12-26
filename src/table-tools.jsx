import React, { useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Columns3, Rows3, Table2, Trash2 } from 'lucide-react';
import { blockIndex } from './block-index';
import { Modal, ModalHeading } from './modal';

export function TableDialog({ deleting, onApply, onClose }) {
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [hover, setHover] = useState(null);
  const title = deleting ? '删除整个表格？' : '插入表格';
  return (
    <Modal className={deleting ? 'confirm-dialog' : 'table-dialog'} title={title} onClose={onClose}>
      <ModalHeading title={title} icon={deleting ? Trash2 : Table2} onClose={onClose} />
      <form onSubmit={(event) => { event.preventDefault(); onApply(Number(rows), Number(cols)); }}>
        {deleting ? <p>表格和单元格中的内容将一起删除。可在正文中按 Ctrl+Z 撤销。</p> : <>
          <div className="table-grid" aria-hidden="true" onMouseLeave={() => setHover(null)}>
            {Array.from({ length: 56 }, (_, i) => {
              const row = Math.floor(i / 8) + 1;
              const col = i % 8 + 1;
              return <button key={i} type="button" tabIndex={-1} disabled={row === 1} className={row <= (hover?.row ?? rows) && col <= (hover?.col ?? cols) ? 'chosen' : ''}
                onMouseEnter={() => setHover({ row, col })}
                onClick={() => onApply(row, col)} />;
            })}
          </div>
          <div className="table-size">
            <label>行数<input type="number" value={hover?.row ?? rows} min="2" max="100" required onChange={(event) => setRows(event.target.value)} /></label>
            <label>列数<input type="number" value={hover?.col ?? cols} min="1" max="30" required onChange={(event) => setCols(event.target.value)} /></label>
          </div>
          <p>第一行是表头。可点击网格快速插入，也可输入行数和列数。</p>
        </>}
        <footer>
          <button type="button" className="dialog-button" data-initial={deleting || undefined} onClick={onClose}>取消</button>
          <button type="submit" className={'dialog-button ' + (deleting ? 'danger' : 'primary')}>{deleting ? '删除表格' : '插入'}</button>
        </footer>
      </form>
    </Modal>
  );
}

export function TableTools({ editor, onDelete }) {
  const { $from, $to } = editor.state.selection;
  let depth = $from.depth;
  while (depth && $from.node(depth).type.name !== 'table') depth--;
  if (!depth || $from.sharedDepth($to.pos) < depth) return null;
  const table = $from.node(depth);
  const row = $from.index(depth);
  const column = $from.index(depth + 1);
  const selected = table.child(row).maybeChild(column);
  if (!selected) return null;
  const windowed = blockIndex(table);
  const label = table.firstChild.maybeChild(column)?.textContent.trim() || '第 ' + (column + 1) + ' 列';

  function alignColumn(align) {
    const start = $from.start(depth);
    editor.chain().focus().command(({ tr }) => {
      table.forEach((line, offset) => {
        line.forEach((cell, cellOffset, i) => {
          if (i === column) tr.setNodeMarkup(start + offset + 1 + cellOffset, null, { ...cell.attrs, align });
        });
      });
      return true;
    }).run();
  }

  return (
    <div className="table-tools" role="group" aria-label="表格工具" onMouseDown={(event) => event.preventDefault()}>
      {windowed ? <span className="table-location" title={'第 ' + (row + 1) + ' 行 · ' + label}>
        第 {(row + 1).toLocaleString('zh-CN')} 行 · {label}
      </span> : <span>{table.childCount} 行 × {table.firstChild.childCount} 列</span>}
      <button type="button" title="在下方添加一行" onClick={() => editor.chain().focus().addRowAfter().run()}><Rows3 size={15} />加行</button>
      <button type="button" title="在右侧添加一列" onClick={() => editor.chain().focus().addColumnAfter().run()}><Columns3 size={15} />加列</button>
      <span className="tool-divider" />
      {[['left', AlignLeft, '左对齐'], ['center', AlignCenter, '居中对齐'], ['right', AlignRight, '右对齐']].map(([align, Icon, label]) =>
        <button key={align} type="button" aria-label={label} title={'整列' + label} aria-pressed={(selected.attrs.align || 'left') === align}
          onClick={() => alignColumn(align)}><Icon size={16} /></button>)}
      <span className="tool-divider" />
      <button type="button" title={row === 0 ? '表头需要保留' : '删除当前行'} disabled={row === 0 || table.childCount <= 2}
        onClick={() => editor.chain().focus().deleteRow().run()}>删行</button>
      <button type="button" title="删除当前列" disabled={table.firstChild.childCount <= 1}
        onClick={() => editor.chain().focus().deleteColumn().run()}>删列</button>
      <button type="button" title="删除整个表格" aria-label="删除整个表格" onClick={onDelete}><Trash2 size={16} /></button>
    </div>
  );
}
