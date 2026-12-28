import React, { useEffect, useMemo, useState, useRef } from 'react';
import { ArrowDownLeft, ArrowUpRight, CornerDownRight, FileText, Focus, Link2, Maximize2,
  Minus, Network, Pause, Play, Plus, RotateCcw, Search, Unlink, Workflow } from 'lucide-react';
import { fileStem } from './ui-utils';
import { width, height, maxShown, degree, createLayout, placeLabels, edgeLayers } from './graph-layout.js';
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

function MissingLinks({ items, onMissing }) {
  const [limit, setLimit] = useState(8);
  return <div className="related unresolved">
    <strong><Unlink size={14} />待处理<small>{items.length}</small></strong>
    {items.slice(0, limit).map(item => <button key={item.wiki + item.target} title={item.target} onClick={() => onMissing(item)}>
      <span>{item.target}</span><small>{item.ambiguous ? '重名' : '缺失'}</small>
    </button>)}
    {items.length > limit && <button onClick={() => setLimit(limit + 20)}>再显示 {Math.min(20, items.length - limit)} 项</button>}
  </div>;
}

function IndexProgress({ network, paused, onPause }) {
  const total = network.nodes.size;
  const done = network.processed || 0;
  const Icon = paused ? Play : Pause;
  if (!total) return <small role="status">正在读取目录…</small>;
  return <div className="link-progress">
    <div>
      <small role="status">{paused ? '已暂停' : '索引中'} · {done} / {total}</small>
      <progress aria-label="双链索引进度" max={total} value={done} />
    </div>
    <button type="button" aria-label={paused ? '继续索引' : '暂停索引'}
      title={paused ? '从当前进度继续' : '暂停读取新笔记'} onClick={() => onPause(!paused)}>
      <Icon size={13} />{paused ? '继续' : '暂停'}</button>
  </div>;
}

export function LinkPanel({ network, paused, onPause, onIndex, path, onOpen, onGraph, onInsert, onMissing }) {
  const node = network.nodes.get(path);
  return <section className="link-panel">
    <div className="inspector-title"><Link2 size={16} /><h2>双向链接</h2>
      <button title="查看知识图谱" aria-label="查看知识图谱" onClick={onGraph}><Network size={15} /></button>
    </div>
    {onIndex ? <button type="button" className="add-wiki load-links" onClick={onIndex}>
      <Workflow size={14} />加载双向链接</button> :
      network.pending && <IndexProgress network={network} paused={paused} onPause={onPause} />}
    {network.failed > 0 && <small>有 {network.failed} 篇未能索引</small>}
    {node && <>
      <Related title="反向链接" icon={ArrowDownLeft} links={node.incoming} onClick={onOpen} />
      <Related title="出站链接" icon={ArrowUpRight} links={node.outgoing} onClick={onOpen} />
      {node.unresolved.length > 0 && <MissingLinks key={path} items={node.unresolved} onMissing={onMissing} />}
    </>}
    {onInsert && <button type="button" onClick={onInsert} className="add-wiki"><Plus size={14} />插入双链</button>}
  </section>;
}

export function KnowledgeGraph({ network: latestNetwork, paused, onPause, active, onOpen, onClose, onRefresh }) {
  // While a scan is publishing new edges, keep the current geometry under
  // the pointer. On release jump directly to the latest published snapshot.
  const [heldNetwork, holdNetwork] = useState(null);
  const network = heldNetwork ?? latestNetwork;
  const [selection, setSelected] = useState(active);
  const selected = network.nodes.has(selection) ? selection : active;
  const [local, setLocal] = useState(false);
  const [term, setTerm] = useState('');
  const [isolates, setIsolates] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [focusLinks, setFocusLinks] = useState(null);
  const pan = useRef({ x: 0, y: 0 });
  const layer = useRef(null);
  // Translate an HTML layer in CSS pixels. Transforming the SVG itself
  // would cause Chromium to lay out the drawing on every pointer move.
  function moveTo(x, y) {
    pan.current = { x, y };
    if (layer.current) layer.current.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
  }
  const drag = useRef(null);
  useEffect(() => () => {
    drag.current?.abort();
    drag.current = null;
  }, []);
  function startDrag(event) {
    if (event.button || drag.current || event.target.closest('.graph-point, button')) return;
    const map = event.currentTarget;
    const id = event.pointerId;
    const x = pan.current.x - event.clientX;
    const y = pan.current.y - event.clientY;
    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    map.setPointerCapture(id);
    drag.current = controller;
    map.dataset.panning = '';
    if (network.pending) holdNetwork(network);
    const density = window.devicePixelRatio || 1;
    // Raw events can arrive before the frame-aligned pointermove. Write
    // the transform immediately, without a React update or a second frame.
    let latest = -Infinity;
    function move(e) {
      // Chromium may emit a raw sample after capture was released but
      // before delivering lostpointercapture for the next pointermove.
      if (e.pointerId !== id || e.timeStamp < latest) return;
      latest = e.timeStamp;
      let left = x + e.clientX, top = y + e.clientY;
      // Avoid resampling the entire text layer at fractional device pixels.
      // The release position stays exact, including high-DPI input.
      if (e.type !== 'pointerup') {
        left = Math.round(left * density) / density;
        top = Math.round(top * density) / density;
      }
      if (left === pan.current.x && top === pan.current.y) return;
      if (map.hasPointerCapture(id)) moveTo(left, top);
    }
    function finish(e) {
      if (e.type !== 'blur' && e.pointerId !== id) return;
      if (e.type === 'pointerup') move(e);
      controller.abort();
      delete map.dataset.panning;
      if (network.pending) holdNetwork(null);
      drag.current = null;
      if (map.hasPointerCapture(id)) map.releasePointerCapture(id);
    }
    // Some devices only emit pointermove. Ignore duplicate coordinates
    // and stale coalesced samples when both event streams are available.
    map.addEventListener('pointerrawupdate', move, options);
    map.addEventListener('pointermove', move, options);
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) map.addEventListener(name, finish, options);
    window.addEventListener('blur', finish, options);
  }
  const center = local ? selected : active;
  const draw = useMemo(createLayout, []);
  const { points, lines, dense, total } = useMemo(() => {
    const node = network.nodes.get(center);
    const neighbors = new Set([center, ...node?.incoming || [], ...node?.outgoing || []]);
    const query = term.trim().toLowerCase();
    const matches = [...network.nodes.values()].filter((entry) =>
      (!local || neighbors.has(entry.path)) && (isolates || degree(entry)) &&
      (!query || entry.path.toLowerCase().includes(query)));
    matches.sort((a, b) => Number(b.path === center) - Number(a.path === center) ||
      Number(neighbors.has(b.path)) - Number(neighbors.has(a.path)) || degree(b) - degree(a));
    return { ...draw(matches.slice(0, maxShown), center), total: matches.length };
  }, [network.nodes, draw, center, local, isolates, term]);
  const selectedPoint = points.find(p => p.path === selected);
  const focused = (focusLinks ?? dense) && Boolean(selectedPoint);
  const { arrows, background } = useMemo(() => edgeLayers(lines, selected, dense, focused),
    [lines, selected, dense, focused]);
  const mutual = useMemo(() => arrows.filter(pair => pair[2]).map(([a, b]) =>
    'M' + a.x + ',' + a.y + 'L' + b.x + ',' + b.y).join(''), [arrows]);
  const labels = useMemo(() => placeLabels(points, selected, zoom), [points, selected, zoom]);
  const chosen = network.nodes.get(selected);
  const near = useMemo(() => new Set([selected, ...chosen?.incoming || [], ...chosen?.outgoing || []]), [selected, chosen]);
  function centerSelected() {
    if (!selectedPoint || !layer.current) return;
    const scale = zoom * (layer.current.querySelector('.graph-nodes').getScreenCTM()?.a || 1);
    moveTo((width / 2 - selectedPoint.x) * scale, (height / 2 - selectedPoint.y) * scale);
  }
  function reset() { setZoom(1); moveTo(0, 0); }
  function clearFilters() {
    setTerm('');
    setLocal(false);
    setIsolates(true);
    reset();
  }
  function focus(path) { setTerm(''); setSelected(path); setLocal(true); setIsolates(true); reset(); }
  function scale(ratio, event) {
    if (drag.current) return;
    const next = Math.min(3, Math.max(.55, Math.round(zoom * ratio * 1e6) / 1e6));
    if (next === zoom) return;
    const rect = event?.currentTarget.getBoundingClientRect();
    const x = rect ? event.clientX - rect.left - rect.width / 2 : 0;
    const y = rect ? event.clientY - rect.top - rect.height / 2 : 0;
    // Keep the point under the cursor stationary across wheel zooms.
    moveTo(x + (pan.current.x - x) * next / zoom, y + (pan.current.y - y) * next / zoom);
    setZoom(next);
  }
  return <Modal className="graph-dialog" title="知识图谱" onClose={onClose}>
    <ModalHeading icon={Network} title="知识图谱" onClose={onClose} />
    <div className="graph-bar">
      <div className="choice-buttons">
        <button className={!local ? 'active' : ''} onClick={() => { setLocal(false); reset(); }}>全部页面</button>
        <button className={local ? 'active' : ''} disabled={!chosen} onClick={() => focus(selected)}>局部关系</button>
      </div>
      <div className="graph-zoom">
        <button disabled={zoom <= .55} onClick={() => scale(.8)} aria-label="缩小图谱" title="缩小 (−)"><Minus size={15} /></button>
        <button className="graph-percent" onClick={() => scale(1 / zoom)} aria-label="还原图谱缩放" title="恢复 100%，保留中心位置 (0)">{Math.round(zoom * 100)}%</button>
        <button disabled={zoom >= 3} onClick={() => scale(1.25)} aria-label="放大图谱" title="放大 (+)"><Plus size={15} /></button>
        <button onClick={reset} aria-label="重置视图" title="重置缩放与位置 (Home)"><Maximize2 size={15} /></button>
      </div>
      <button className="focus-links" type="button" aria-pressed={focused}
        disabled={!selectedPoint} aria-label="聚焦选中页面的连线"
        title={focused ? '显示所有可见页面之间的连线' : '只显示与选中页面有关的连线'}
        onClick={() => setFocusLinks(!focused)}><Focus size={15} />聚焦连线</button>
      <label className="graph-search"><Search size={15} /><input type="search" placeholder="搜索页面或路径" aria-label="搜索图谱"
        value={term} onChange={(event) => { setTerm(event.target.value); reset(); }} /></label>
      <label><input type="checkbox" checked={isolates} onChange={(e) => setIsolates(e.target.checked)} />显示孤立页面</label>
      <button aria-label="刷新图谱" title="重新读取工作区" onClick={onRefresh}><RotateCcw size={16} /></button>
    </div>
    <div className="graph-content">
      <div className="graph-map" tabIndex={0} role="group" aria-label="图谱画布，方向键平移，加减键缩放，0 恢复原始比例，End 居中选中页面，Home 重置"
        onWheel={e => e.deltaY && scale(e.deltaY < 0 ? 1.12 : 1 / 1.12, e)}
        onKeyDown={e => {
          if (e.ctrlKey || e.metaKey || e.altKey || drag.current) return;
          if (e.key === '0' || e.key === 'End') {
            e.preventDefault();
            if (e.key === '0') scale(1 / zoom);
            else centerSelected();
            return;
          }
          if (['+', '=', '-'].includes(e.key)) {
            e.preventDefault();
            scale(e.key === '-' ? .8 : 1.25);
            return;
          }
          const offset = { ArrowLeft: [-48,0], ArrowRight: [48,0], ArrowUp: [0,-48], ArrowDown: [0,48] }[e.key];
          if (!offset && e.key !== 'Home') return;
          e.preventDefault();
          if (offset) moveTo(pan.current.x + offset[0], pan.current.y + offset[1]);
          else reset();
        }}
        onPointerDown={startDrag}>
        <div ref={layer} className="graph-pan">
          {/* Size this layer at the requested zoom so the compositor can
              reuse a sharp background during pan. Scaling an existing bitmap
              makes faint edges bleed into one another at high zoom. */}
          {background && <svg className="graph-background" aria-hidden="true"
            viewBox={'0 0 ' + width + ' ' + height}
            style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
            <path className="graph-context-lines" d={background}
              style={{ strokeWidth: .7 / Math.max(1, zoom) }} />
          </svg>}
          <svg className="graph-nodes" viewBox={'0 0 ' + width + ' ' + height} aria-label="页面关系">
            <defs><marker id="edge-tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0 0L6 3L0 6Z" fill="var(--subtle)" /></marker></defs>
            <g transform={'translate(380 250) scale(' + zoom + ') translate(-380 -250)'}>
              {mutual && <path className="mutual" d={mutual} />}
              {arrows.map(([a,b,both]) => {
                if (both) return null;
                const r = (b.r + 5) / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
                return <line key={a.path + ':' + b.path} x1={a.x} y1={a.y} x2={b.x + (a.x-b.x)*r} y2={b.y + (a.y-b.y)*r}
                  className={a.path === selected || b.path === selected ? 'near' : ''} markerEnd="url(#edge-tip)" />;
              })}
              {points.map((node) => {
                const { x, y, r, path } = node;
                const label = labels.get(path);
                return <g key={path} transform={'translate(' + x + ',' + y + ')'} tabIndex={0} role="button" aria-label={'选择节点 ' + path}
                  className={'graph-point ' + (path === selected ? 'selected' : !degree(node) ? 'alone' : near.has(path) ? 'connected' : '')}
                  onClick={() => { setSelected(path); if (local) reset(); }} onDoubleClick={() => onOpen(path)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(path); if (local) reset(); } }}>
                  <title>{path}</title>
                  <circle r={r + 7} className="halo" /><circle r={dense && selected === path ? 14 : r} />
                  {label && <text textAnchor="middle" dominantBaseline="central" x={label.x} y={label.y}
                    style={{ fontSize: label.size }}>{label.text}</text>}
                </g>;
              })}
            </g>
          </svg>
        </div>
        {term.trim() && <span className="graph-result" role="status">匹配 {total} 个页面{total > maxShown && ' · 显示前 ' + maxShown + ' 个'}</span>}
        {!points.length && <div className="graph-empty" role="status">
          <Network size={30} aria-hidden="true" />
          <strong>{network.pending ? '正在索引工作区…' : '没有匹配的页面'}</strong>
          {(term.trim() || local || !isolates) && <button type="button" onClick={clearFilters}>
            <RotateCcw size={14} />清除筛选</button>}
        </div>}
      </div>
      <div className="graph-details">
        {chosen && <>
          <div className="graph-selected">
            <small>已选页面</small>
            {selectedPoint ? <button type="button" onClick={centerSelected} aria-label="居中选中页面"
              title="将选中页面移至画布中心，保留缩放比例 (End)"><Focus size={14} />居中</button> :
              <button type="button" onClick={() => focus(selected)} title="清除筛选并查看此页面的局部关系">
                <Focus size={14} />显示已选页面</button>}
          </div>
          <h3>{fileStem(selected)}</h3><p>{selected}</p>
          {mutual && <div className="mutual-key"><i />双向引用</div>}
          <button className="dialog-button primary" onClick={() => onOpen(selected)}>打开页面<ArrowUpRight size={15} /></button>
          <Related key={'in:' + selected} title="反向链接" icon={ArrowDownLeft} links={chosen.incoming} onClick={focus} />
          <Related key={'out:' + selected} title="出站链接" icon={ArrowUpRight} links={chosen.outgoing} onClick={focus} />
          {chosen.unresolved.length > 0 && <p>{chosen.unresolved.length} 条链接需要处理</p>}
        </>}
      </div>
    </div>
    <footer><Workflow size={15} />{network.nodes.size} 个页面 · {network.edges.length} 条连接
      {network.failed > 0 && ' · 跳过 ' + network.failed + ' 篇'}
      {latestNetwork.pending ? <IndexProgress network={latestNetwork} paused={paused} onPause={onPause} /> :
      <span><CornerDownRight size={14} />{focused ? '仅显示选中页面的连线，点击其他节点可切换' :
        total > maxShown ? '当前显示前 72 项，可搜索或查看局部关系' : '滚轮以指针为中心缩放，拖动平移，双击打开'}</span>}
    </footer>
  </Modal>;
}
