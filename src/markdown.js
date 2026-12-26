import DOMPurify from 'dompurify';
import { markdownChunks } from './markdown-render.js';

export function renderMarkdown(markdown) {
  return sanitizeMarkdown(markdownChunks(markdown).next().value.html);
}

export function sanitizeMarkdown(raw, fragment = false) {
  return DOMPurify.sanitize(raw, {
    RETURN_DOM_FRAGMENT: fragment,
    ALLOWED_TAGS: [
      'a', 'annotation', 'aside', 'b', 'blockquote', 'br', 'code', 'del', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
      'i', 'input', 'kbd', 'li', 'mark', 'math', 'menclose', 'mfrac', 'mi', 'mmultiscripts', 'mn', 'mo', 'mover', 'mpadded', 'mroot', 'mrow', 'ms', 'mspace', 'msqrt', 'mstyle', 'msub', 'msubsup', 'msup', 'mtable', 'mtd', 'mtext', 'mtr', 'munder', 'munderover', 'none', 'ol', 'p', 'pre', 's', 'section', 'semantics', 'span', 'strong', 'sup',
      'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul',
    ],
    ALLOWED_ATTR: ['accent', 'accentunder', 'aria-label', 'align', 'checked', 'class', 'colspan', 'data-callout', 'display', 'disabled', 'encoding', 'href', 'id', 'mathvariant', 'rowspan', 'separator', 'start', 'stretchy', 'title', 'type', 'xmlns'],
    FORBID_ATTR: ['background', 'src', 'srcset', 'style'],
  });
}
