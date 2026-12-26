import { Marked } from 'marked';
import { markdownTarget, wikiToken } from './wiki.js';

const parser = new Marked({
  gfm: true,
  extensions: [{ name: 'pageLink', level: 'inline', start: (src) => src.indexOf('[['), tokenizer: wikiToken }],
});

export function extractLinks(path, markdown) {
  if (!markdown.includes('[')) return [];
  const source = markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  const links = new Map();
  parser.walkTokens(parser.lexer(source), (token) => {
    if (token.type === 'pageLink') links.set('wiki:' + token.page, { wiki: true, target: token.page });
    if (token.type === 'link') {
      const target = markdownTarget(path, token.href);
      if (target) links.set('md:' + target, { wiki: false, target });
    }
  });
  return [...links.values()];
}
