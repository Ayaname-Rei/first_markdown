import React, { useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Columns3, Rows3, Table2, Trash2 } from 'lucide-react';
import { TableMap } from '@tiptap/pm/tables';
import { Fragment } from '@tiptap/pm/model';
import { blockIndex, tableCellAt, tableColumn } from './block-index';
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
  const cellIndex = $from.index(depth + 1);
  const selected = table.maybeChild(row)?.maybeChild(cellIndex);
  if (!selected) return null;
  const windowed = blockIndex(table);
  const block = windowed && { node: table, info: windowed };
  const grid = block ? null : TableMap.get(table);
  const width = grid?.width ?? windowed.columns;
  const column = grid ? grid.colCount($from.posAtIndex(cellIndex, depth + 1) - $from.start(depth)) : tableColumn(block, row, cellIndex);
  const header = grid ? table.nodeAt(grid.map[column]) : tableCellAt(block, 0, column).cell;
  const label = header?.textContent.trim() || '第 ' + (column + 1) + ' 列';

  function alignColumn(align) {
    // One size-preserving replacement avoids building a transaction with
    // tens of thousands of steps. A spanning cell is updated only once.
    editor.chain().focus().command(({ tr }) => {
      const bookmark = tr.selection.getBookmark();
      const rows = [];
      table.forEach((line, offset, index) => {
        let target = column;
        if (windowed?.merged) target = tableCellAt(block, index, column).index ?? -1;
        else if (grid) {
          const pos = grid.map[index * width + column] - offset - 1;
          target = pos < 0 ? -1 : line.content.findIndex(pos).index;
        }
        const cell = line.maybeChild(target);
        if (!cell || cell.attrs.align === align) rows.push(line);
        else {
          const next = cell.type.create({ ...cell.attrs, align }, cell.content, cell.marks);
          rows.push(line.copy(line.content.replaceChild(target, next)));
        }
      });
      tr.replaceWith($from.before(depth), $from.after(depth), table.copy(Fragment.fromArray(rows)));
      tr.setSelection(bookmark.resolve(tr.doc));
      return true;
    }).run();
  }

  return (
    <div className="table-tools" role="group" aria-label="表格工具" onMouseDown={(event) => event.preventDefault()}>
      {windowed ? <span className="table-location" title={'第 ' + (row + 1) + ' 行 · ' + label}>
        第 {(row + 1).toLocaleString('zh-CN')} 行 · {label}
      </span> : <span>{table.childCount} 行 × {width} 列</span>}
      <button type="button" title="在下方添加一行" onClick={() => editor.chain().focus().addRowAfter().run()}><Rows3 size={15} />加行</button>
      <button type="button" title="在右侧添加一列" onClick={() => editor.chain().focus().addColumnAfter().run()}><Columns3 size={15} />加列</button>
      <span className="tool-divider" />
      {[['left', AlignLeft, '左对齐'], ['center', AlignCenter, '居中对齐'], ['right', AlignRight, '右对齐']].map(([align, Icon, label]) =>
        <button key={align} type="button" aria-label={label} title={'整列' + label} aria-pressed={(selected.attrs.align || 'left') === align}
          onClick={() => alignColumn(align)}><Icon size={16} /></button>)}
      <span className="tool-divider" />
      <button type="button" title={row === 0 ? '表头需要保留' : '删除当前行'} disabled={row === 0 || table.childCount <= 2}
        onClick={() => editor.chain().focus().deleteRow().run()}>删行</button>
      <button type="button" title="删除当前列" disabled={width <= 1}
        onClick={() => editor.chain().focus().deleteColumn().run()}>删列</button>
      <button type="button" title="删除整个表格" aria-label="删除整个表格" onClick={onDelete}><Trash2 size={16} /></button>
    </div>
  );
}
