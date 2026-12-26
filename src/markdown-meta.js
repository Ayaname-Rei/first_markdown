import { marked } from 'marked';

export function isLargeNote(text, bytes = 0) {
  if (bytes >= 512 * 1024 || text.length >= 200000) return true;
  let lines = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
    if (++lines >= 4000) return true;
  }
  return false;
}

// Match the editor's LF offsets. Avoid running a second full Markdown lexer
// on ordinary headings while Tiptap is building the initial editable tree.
const word = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}]|['’](?=(?!\p{Script=Han})\p{L}))*/gu;

export function analyzeMarkdown(markdown = '', outline = true) {
  const source = markdown.replace(/\r\n?/g, '\n');
  const start = /^\uFEFF?---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(source)?.[0].length || 0;
  const headings = [];
  let words = 0;
  let complex = false;
  let fence;
  let math = false;
  const mathRanges = [];
  for (let offset = start, end; offset < source.length; offset = end + 1) {
    end = source.indexOf('\n', offset);
    if (end < 0) end = source.length;
    const line = source.slice(offset, end);
    if (fence) {
      if (fence.test(line)) fence = null;
      continue;
    }
    if (/^ {0,3}\$\$[ \t]*$/.test(line)) {
      if (math) mathRanges.at(-1)[1] = end;
      else mathRanges.push([offset, source.length]);
      math = !math;
      continue;
    }
    if (math) continue;
    const opening = /^ {0,3}(`{3,}(?!`)(?=[^`]*$)|~{3,})/.exec(line);
    if (opening) {
      const marker = opening[1];
      fence = new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}[ \\t]*$');
      continue;
    }
    if (outline && !complex) {
      // Setext, raw HTML, indentation and containers need the full grammar.
      complex = /^(?: {4}|\t| {0,3}(?:[><]|(?:=+|-+)[ \t]*$|(?:[-*+]|\d+[.)])\s+[#>]))/.test(line);
      const title = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/.exec(line);
      if (title) headings.push({ level: title[1].length, offset,
        text: (title[2] || '').replace(/(?:^|\s)#+\s*$/, '').trim().replace(/(\*\*|__|~~|`)/g, '') });
    }
    const plain = line.includes('](') ? line.replace(/\[([^\]]*)\]\([^)]+\)/g, '$1') : line;
    while (word.test(plain)) words++;
  }
  if (!complex) return { headings, words };
  // Preserve offsets when hiding formula contents from Marked.
  let body = '';
  let cursor = start;
  for (const [from, to] of mathRanges) {
    body += source.slice(cursor, from) + '\n'.repeat(to - from);
    cursor = to;
  }
  body += source.slice(cursor);
  headings.length = 0;
  let offset = 0;
  for (const block of marked.lexer(body)) {
    const rawOffset = body.indexOf(block.raw, offset);
    if (rawOffset >= 0) offset = rawOffset;
    marked.walkTokens([block], token => {
      if (token.type === 'heading') headings.push({
        level: token.depth, text: token.text.replace(/(\*\*|__|~~|`)/g, ''),
        offset: start + offset + Math.max(0, block.raw.indexOf(token.raw)),
      });
    });
    offset += block.raw.length;
  }
  return { headings, words };
}

export const extractHeadings = markdown => analyzeMarkdown(markdown).headings;
export const countWords = markdown => analyzeMarkdown(markdown, false).words;

export function preserveLineEndings(original, markdown) {
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const text = markdown.replace(/\r\n?/g, '\n').replaceAll('\n', eol);
  return original.endsWith('\n') && text && !text.endsWith('\n') ? text + eol : text;
}
