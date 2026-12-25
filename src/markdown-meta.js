import { marked } from 'marked';

// Keep source positions for the raw editor, including repeated headings.
// CodeMirror positions and Marked both use LF line endings.
export function extractHeadings(markdown) {
  const headings = [];
  const source = (markdown || '').replace(/\r\n?/g, '\n');
  const metadata = /^\uFEFF?---\n[\s\S]*?\n---(?:\n|$)/.exec(source);
  let offset = metadata?.[0].length || 0;
  for (const block of marked.lexer(source.slice(offset))) {
    // Reference definitions are recorded as links and omitted from the token list.
    const rawOffset = source.indexOf(block.raw, offset);
    if (rawOffset >= 0) offset = rawOffset;
    marked.walkTokens([block], (token) => {
      if (token.type === 'heading') {
        headings.push({
          level: token.depth,
          text: token.text.replace(/(\*\*|__|~~|`)/g, ''),
          offset: offset + Math.max(0, block.raw.indexOf(token.raw)),
        });
      }
    });
    offset += block.raw.length;
  }
  return headings;
}

export function countWords(markdown) {
  const plain = (markdown || '')
    .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\s*$/gm, '')
    .replace(/\[([^\]]*)\]\([^)]+\)/g, '$1');
  return plain.replace(/\p{Script=Han}/gu, ' $& ').match(/[\p{L}\p{N}]+/gu)?.length || 0;
}

export function preserveLineEndings(original, markdown) {
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const text = markdown.replace(/\r\n?/g, '\n').replaceAll('\n', eol);
  return original.endsWith('\n') && text && !text.endsWith('\n') ? text + eol : text;
}
