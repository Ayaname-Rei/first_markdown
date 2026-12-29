import React, { useLayoutEffect, useRef, useState } from 'react';
import { Image as ImageIcon, ZoomIn, ZoomOut } from 'lucide-react';
import { Modal, ModalHeading } from './modal';
import { markdownTarget } from './wiki';
import { fillDiagrams } from './diagrams';
import { fillImages } from './images';
import { renderMarkdown, sanitizeMarkdown } from './markdown';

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

function loadMedia(container, root, note, signal) {
  function enableViewer() {
    if (signal.aborted) return;
    for (const img of container.querySelectorAll('img')) {
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-label', '查看大图 · ' + img.alt);
      img.title = '点击放大';
    }
  }
  void fillDiagrams(container).then(enableViewer);
  void fillImages(container, root, note, { signal }).then(enableViewer);
}

function localLinks(container, root, note) {
  if (!root) return;
  for (const anchor of container.querySelectorAll('a[href]')) {
    if (markdownTarget(note, anchor.getAttribute('href'))) anchor.classList.add('local-note-link');
  }
}

function followFootnote(container, href) {
  const target = container.querySelector(href);
  target?.scrollIntoView({ block: 'center' });
  target?.focus({ preventScroll: true });
  return Boolean(target);
}

export default function MarkdownPreview({ markdown, onPage, root, note, large, onReady }) {
  const article = useRef(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const pending = useRef(null);
  const [viewing, setViewing] = useState(null);
  useLayoutEffect(() => {
    const container = article.current;
    pending.current = null;
    const media = new AbortController();
    let worker;
    function finish() {
      container.removeAttribute('aria-busy');
      container.removeAttribute('data-progress');
      ready.current?.();
      if (pending.current) followFootnote(container, pending.current);
    }
    function renderWhole() {
      container.innerHTML = renderMarkdown(markdown);
      localLinks(container, root, note);
      loadMedia(container, root, note, media.signal);
      finish();
    }
    if (!large) { renderWhole(); return () => media.abort(); }

    // Split view keeps the previous snapshot and scroll position until all
    // replacements are ready. A newly opened preview can be read immediately.
    const staging = container.childElementCount ? document.createDocumentFragment() : container;
    container.setAttribute('aria-busy', 'true');
    container.dataset.progress = '0';
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        loadMedia(entry.target, root, note, media.signal);
      }
    }, { rootMargin: '800px 0px' });
    function fallback() {
      worker?.terminate();
      observer.disconnect();
      try { renderWhole(); } catch {
        container.textContent = '预览生成失败，请切回源码检查文档。';
        finish();
      }
    }
    try {
      worker = new Worker(new URL('./preview-worker.js', import.meta.url), { type: 'module' });
      worker.onerror = (event) => { event.preventDefault(); fallback(); };
      worker.onmessage = ({ data: { html, progress } }) => {
        if (html) {
          const group = document.createElement('div');
          group.className = 'preview-batch';
          try { group.append(sanitizeMarkdown(html, true)); }
          catch { fallback(); return; }
          localLinks(group, root, note);
          group.style.setProperty('--block-count', group.childElementCount);
          staging.append(group);
          if (group.querySelector('.image-ref, code.language-mermaid')) observer.observe(group);
        }
        if (progress < 1) {
          container.dataset.progress = String(Math.floor(progress * 100));
          return;
        }
        worker.terminate();
        if (staging !== container) container.replaceChildren(staging);
        finish();
      };
      worker.postMessage(markdown);
    } catch { fallback(); }
    return () => {
      media.abort();
      if (worker) { worker.onmessage = null; worker.onerror = null; worker.terminate(); }
      observer.disconnect();
      if (staging === container && container.hasAttribute('aria-busy')) container.replaceChildren();
    };
  }, [markdown, large, root, note]);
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
      if (!followFootnote(article.current, href) && article.current.hasAttribute('aria-busy')) pending.current = href;
    } else if (href.startsWith('#page-')) {
      try { onPage(decodeURIComponent(href.slice(6))); } catch { /* Invalid fragment. */ }
    } else if (/\.(md|markdown)([?#]|$)/i.test(href)) onPage(href, true);
  }
  return <><article ref={article} className="markdown-preview"
    onKeyDown={link} onClick={link} onAuxClick={link} onContextMenu={link} onDragStart={link} />
    {viewing && <MediaViewer image={viewing} onClose={() => setViewing(null)} />}
  </>;
}
