import React, { useMemo, useState, useRef } from 'react';
import { ArrowDownLeft, ArrowUpRight, CornerDownRight, FileText, Focus, Link2, Maximize2,
  Minus, Network, Plus, RotateCcw, Search, Unlink, Workflow } from 'lucide-react';
import { fileStem } from './ui-utils';
import { Modal, ModalHeading } from './modal';

function Related({ title, links, icon: Icon, onClick }) {
  const [limit, setLimit] = useState(8);
  return <div className="related">
    <strong><Icon size={14} />{title}<small>{links.length}</small></strong>
    {links.length === 0 && <span>暂无{title}</span>}
    {links.slice(0, limit).map((path) => <button type="button" key={path} title={path}
      onClick={() => onClick(path)}><FileText size={13} /><span>{path.replace(/\.(md|markdown)$/i, '')}</span></button>)}
    {links.length > limit && <button onClick={() => setLimit(limit + 20)}>再显示 {Math.min(20, links.length - limit)} 项</button>}
  </div>;
}

export function LinkPanel({ network, onIndex, path, onOpen, onGraph, onInsert, onMissing }) {
  const node = network.nodes.get(path);
  return <section className="link-panel">
    <div className="inspector-title"><Link2 size={16} /><h2>双向链接</h2>
      <button title="查看知识图谱" aria-label="查看知识图谱" onClick={onGraph}><Network size={15} /></button>
    </div>
    {onIndex ? <button type="button" className="add-wiki load-links" onClick={onIndex}>
      <Workflow size={14} />加载双向链接</button> :
      network.pending && <small role="status">正在索引工作区{network.nodes.size ? ' · ' + network.processed + ' / ' + network.nodes.size : '…'}</small>}
    {network.failed > 0 && <small>有 {network.failed} 篇未能索引</small>}
    {node && <>
      <Related title="反向链接" icon={ArrowDownLeft} links={node.incoming} onClick={onOpen} />
      <Related title="出站链接" icon={ArrowUpRight} links={node.outgoing} onClick={onOpen} />
      {node.unresolved.length > 0 && <div className="related unresolved">
        <strong><Unlink size={14} />待处理<small>{node.unresolved.length}</small></strong>
        {node.unresolved.map((item) => <button key={item.wiki + item.target} title={item.target} onClick={() => onMissing(item)}>
          <span>{item.target}</span><small>{item.ambiguous ? '重名' : '缺失'}</small>
        </button>)}
      </div>}
    </>}
    {onInsert && <button type="button" onClick={onInsert} className="add-wiki"><Plus size={14} />插入双链</button>}
  </section>;
}

const width = 760;
const height = 500;
const maxShown = 72;
const degree = (node) => node.incoming.length + node.outgoing.length;

// A deterministic small force layout. Only simulate the visible subset, and
// keep positions stable while highlighting nodes or panning.
function layout(nodes, edges, current) {
  const points = nodes.map((node, i) => {
    const angle = i * 2.399963;
    const radius = i === 0 && node.path === current ? 0 : 80 + 110 * Math.sqrt(i / nodes.length);
    return { ...node, x: 380 + Math.cos(angle) * radius * 1.45, y: 250 + Math.sin(angle) * radius,
      r: node.path === current ? 16 : Math.min(14, 6 + Math.sqrt(degree(node)) * 2.5) };
  });
  const byPath = new Map(points.map((p) => [p.path, p]));
  const lines = edges.filter(([a, b]) => byPath.has(a) && byPath.has(b)).map(([a,b]) => [byPath.get(a), byPath.get(b)]);
  for (let t = 0; t < 110; t++) {
    const step = (1 - t / 115) * .8;
    for (const p of points) {
      p.dx = (380 - p.x) * .022;
      p.dy = (250 - p.y) * .045;
    }
    function move(a, b, force) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const delta = force(d) / d;
      a.dx += delta * dx; a.dy += delta * dy;
      b.dx -= delta * dx; b.dy -= delta * dy;
    }
    points.forEach((a, i) => {
      for (let j = i + 1; j < points.length; j++) move(a, points[j], (d) => -60000 / (d * d + 100));
    });
    for (const [a, b] of lines) move(a, b, (d) => (d - (points.length < 18 ? 152 : 98)) * .08);
    for (const p of points) {
      if (p.path === current) continue;
      p.x = Math.min(692, Math.max(68, p.x + step * Math.max(-14, Math.min(14, p.dx))));
      p.y = Math.min(450, Math.max(42, p.y + step * Math.max(-14, Math.min(14, p.dy))));
    }
  }
  return { points, lines };
}

export function KnowledgeGraph({ network, active, onOpen, onClose, onRefresh }) {
  const [selection, setSelected] = useState(active);
  const selected = network.nodes.has(selection) ? selection : active;
  const [local, setLocal] = useState(false);
  const [term, setTerm] = useState('');
  const [isolates, setIsolates] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef(null);
  const center = local ? selected : active;
  const { points, lines, total } = useMemo(() => {
    const node = network.nodes.get(center);
    const neighbors = new Set([center, ...node?.incoming || [], ...node?.outgoing || []]);
    const matches = [...network.nodes.values()].filter((entry) =>
      (!local || neighbors.has(entry.path)) && (isolates || degree(entry)) &&
      entry.path.toLowerCase().includes(term.trim().toLowerCase()));
    matches.sort((a, b) => Number(b.path === center) - Number(a.path === center) ||
      Number(neighbors.has(b.path)) - Number(neighbors.has(a.path)) || degree(b) - degree(a));
    return { ...layout(matches.slice(0, maxShown), network.edges, center), total: matches.length };
  }, [network, center, local, isolates, term]);
  const chosen = network.nodes.get(selected);
  const near = new Set([selected, ...chosen?.incoming || [], ...chosen?.outgoing || []]);
  function reset() { setZoom(1); setPan({ x: 0, y: 0 }); }
  function focus(path) { setTerm(''); setSelected(path); setLocal(true); setIsolates(true); reset(); }
  function scale(ratio) { setZoom((z) => Math.min(3, Math.max(.55, z * ratio))); }
  return <Modal className="graph-dialog" title="知识图谱" onClose={onClose}>
    <ModalHeading icon={Network} title="知识图谱" onClose={onClose} />
    <div className="graph-bar">
      <div className="choice-buttons">
        <button className={!local ? 'active' : ''} onClick={() => { setLocal(false); reset(); }}>全部页面</button>
        <button className={local ? 'active' : ''} disabled={!chosen} onClick={() => focus(selected)}>局部关系</button>
      </div>
      <label className="graph-search"><Search size={15} /><input type="search" placeholder="搜索页面或路径" aria-label="搜索图谱"
        value={term} onChange={(event) => { setTerm(event.target.value); reset(); }} /></label>
      <label><input type="checkbox" checked={isolates} onChange={(e) => setIsolates(e.target.checked)} />显示孤立页面</label>
      <button aria-label="刷新图谱" title="重新读取工作区" onClick={onRefresh}><RotateCcw size={16} /></button>
    </div>
    <div className="graph-content">
      <div className="graph-map">
        <svg viewBox={'0 0 ' + width + ' ' + height} aria-label="页面关系" onWheel={(e) => scale(e.deltaY < 0 ? 1.12 : 1/1.12)}
          onPointerDown={(e) => {
            if (e.target.closest('.graph-point')) return;
            const svg = e.currentTarget;
            svg.setPointerCapture(e.pointerId);
            drag.current = { ...pan, left: e.clientX, top: e.clientY, ratio: 1 / svg.getScreenCTM().a };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) setPan({ x: d.x + (e.clientX - d.left) * d.ratio, y: d.y + (e.clientY - d.top) * d.ratio });
          }} onLostPointerCapture={() => { drag.current = null; }}>
          <defs><marker id="edge-tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0 0L6 3L0 6Z" fill="var(--subtle)" /></marker></defs>
          <g transform={'translate(' + (380 + pan.x) + ' ' + (250 + pan.y) + ') scale(' + zoom + ') translate(-380 -250)'}>
            {lines.map(([a,b]) => {
              const r = (b.r + 5) / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
              return <line key={a.path + ':' + b.path} x1={a.x} y1={a.y} x2={b.x + (a.x-b.x)*r} y2={b.y + (a.y-b.y)*r}
                className={a.path === selected || b.path === selected ? 'near' : ''} markerEnd="url(#edge-tip)" />;
            })}
            {points.map((node) => {
              const { x, y, r, path } = node;
              const label = fileStem(path);
              return <g key={path} transform={'translate(' + x + ',' + y + ')'} tabIndex={0} role="button" aria-label={'选择节点 ' + path}
                className={'graph-point ' + (path === selected ? 'selected' : !degree(node) ? 'alone' : near.has(path) ? 'connected' : '')}
                onClick={() => { setSelected(path); if (local) reset(); }} onDoubleClick={() => onOpen(path)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(path); } }}>
                <title>{path}</title>
                <circle r={r + 7} className="halo" /><circle r={r} />
                <text textAnchor="middle" y={r + 22}>{label.length > 10 ? label.slice(0, 9) + '…' : label}</text>
              </g>;
            })}
          </g>
        </svg>
        {!points.length && <p>{network.pending ? '正在索引工作区…' : '没有匹配的页面'}</p>}
        <div className="graph-zoom">
          <button onClick={() => scale(.8)} aria-label="缩小图谱"><Minus size={15} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button onClick={() => scale(1.25)} aria-label="放大图谱"><Plus size={15} /></button>
          <button onClick={reset} aria-label="重置视图"><Maximize2 size={15} /></button>
        </div>
      </div>
      <div className="graph-details">
        {chosen && <>
          <small><Focus size={15} />已选页面</small>
          <h3>{fileStem(selected)}</h3><p>{selected}</p>
          <button className="dialog-button primary" onClick={() => onOpen(selected)}>打开页面<ArrowUpRight size={15} /></button>
          <Related key={'in:' + selected} title="反向链接" icon={ArrowDownLeft} links={chosen.incoming} onClick={focus} />
          <Related key={'out:' + selected} title="出站链接" icon={ArrowUpRight} links={chosen.outgoing} onClick={focus} />
          {chosen.unresolved.length > 0 && <p>{chosen.unresolved.length} 条链接需要处理</p>}
        </>}
      </div>
    </div>
    <footer><Workflow size={15} />{network.nodes.size} 个页面 · {network.edges.length} 条连接
      {network.pending && ' · 索引中 ' + (network.processed ?? 0) + ' / ' + network.nodes.size}{network.failed > 0 && ' · 跳过 ' + network.failed + ' 篇'}
      <span><CornerDownRight size={14} />{total > maxShown ? '当前显示前 72 项，可搜索或查看局部关系' : '滚轮缩放，拖动画布，双击节点打开页面'}</span>
    </footer>
  </Modal>;
}
