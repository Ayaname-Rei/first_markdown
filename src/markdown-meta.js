import { marked } from 'marked';

// Keep source positions for the raw editor, including repeated headings.
// Textarea selection offsets and Marked both use LF line endings.
export function extractHeadings(markdown) {
  const headings = [];
  const source = (markdown || '').replace(/\r\n?/g, '\n');
  const metadata = /^\uFEFF?---\n[\s\S]*?\n---(?:\n|$)/.exec(source);
  let offset = metadata?.[0].length || 0;
  for (const block of marked.lexer(source.slice(offset))) {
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
