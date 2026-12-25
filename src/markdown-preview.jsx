import React, { useEffect, useMemo, useRef } from 'react';
import { fillImages } from './images';
import { renderMarkdown } from './markdown';

export default function MarkdownPreview({ markdown, onPage, root, note }) {
  const article = useRef(null);
  const html = useMemo(() => ({ __html: renderMarkdown(markdown) }), [markdown]);
  useEffect(() => {
    void fillImages(article.current, root, note);
  }, [html, root, note]);
  function link(event) {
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
    }
  }
  return <article ref={article} className="markdown-preview" dangerouslySetInnerHTML={html}
    onClick={link} onAuxClick={link} onContextMenu={link} onDragStart={link} />;
}
