import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, ZoomIn, ZoomOut } from 'lucide-react';
import { Modal, ModalHeading } from './modal';
import { markdownTarget } from './wiki';
import { fillDiagrams } from './diagrams';
import { fillImages } from './images';
import { renderMarkdown } from './markdown';

function MediaViewer({ image, onClose }) {
  const { naturalWidth, naturalHeight, alt, src } = image;
  const fit = Math.min(1, (Math.min(window.innerWidth * .94, 1180) - 80) / naturalWidth,
    (window.innerHeight * .74 - 36) / naturalHeight);
  const [scale, setScale] = useState(fit);
  return <Modal className="media-viewer" title="查看大图" onClose={onClose}>
    <ModalHeading title={alt || '图片'} icon={ImageIcon} onClose={onClose} />
    <div className="diagram-stage zoom" tabIndex={0}>
      <img src={src} alt={alt} style={{ width: Math.round(naturalWidth * scale) }} />
    </div>
    <footer>
      <button type="button" onClick={() => setScale(fit)}>适应窗口</button>
      <button type="button" aria-label="缩小" disabled={scale <= fit / 2}
        onClick={() => setScale(Math.max(fit / 2, scale / 1.25))}><ZoomOut size={17} /></button>
      <span>{Math.round(scale * 100)}%</span>
      <button type="button" aria-label="放大" disabled={scale >= 4}
        onClick={() => setScale(Math.min(4, scale * 1.25))}><ZoomIn size={17} /></button>
      <button type="button" onClick={() => setScale(1)}>原始大小</button>
    </footer>
  </Modal>;
}

export default function MarkdownPreview({ markdown, onPage, root, note }) {
  const article = useRef(null);
  const [viewing, setViewing] = useState(null);
  const html = useMemo(() => ({ __html: renderMarkdown(markdown) }), [markdown]);
  useEffect(() => {
    const container = article.current;
    for (const anchor of container.querySelectorAll('a[href]')) {
      if (root && markdownTarget(note, anchor.getAttribute('href'))) anchor.classList.add('local-note-link');
    }
    function enableViewer() {
      for (const img of container.querySelectorAll('img')) {
        img.tabIndex = 0;
        img.setAttribute('role', 'button');
        img.setAttribute('aria-label', '查看大图 · ' + img.alt);
        img.title = '点击放大';
      }
    }
    void fillDiagrams(container).then(enableViewer);
    void fillImages(container, root, note).then(enableViewer);
  }, [html, root, note]);
  function link(event) {
    if (event.target.matches('img') && (event.type === 'click' ||
      (event.type === 'keydown' && ['Enter', ' '].includes(event.key)))) {
      event.preventDefault();
      setViewing(event.target);
      return;
    }
    if (event.type === 'keydown') return;
    const anchor = event.target.closest('a');
    if (!anchor) return;
    event.preventDefault();
    if (event.type !== 'click') return;
    const href = anchor.getAttribute('href') || '';
    if (/^#(?:fn|ref)-[0-9]+$/.test(href)) {
      const target = event.currentTarget.querySelector(href);
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
    } else if (href.startsWith('#page-')) {
      try { onPage(decodeURIComponent(href.slice(6))); } catch { /* Invalid fragment. */ }
    } else if (/\.(md|markdown)([?#]|$)/i.test(href)) onPage(href, true);
  }
  return <><article ref={article} className="markdown-preview" dangerouslySetInnerHTML={html}
    onKeyDown={link} onClick={link} onAuxClick={link} onContextMenu={link} onDragStart={link} />
    {viewing && <MediaViewer image={viewing} onClose={() => setViewing(null)} />}
  </>;
}
