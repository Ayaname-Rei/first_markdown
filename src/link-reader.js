import { Marked } from 'marked';
import { markdownTarget, wikiToken } from './wiki.js';

const options = {
  gfm: true,
  extensions: [{ name: 'pageLink', level: 'inline', start: (src) => src.indexOf('[['), tokenizer: wikiToken }],
};

// Workers may reuse their private parser for a batch. A one-off foreground
// read must drop its lexer (and the last note) immediately afterwards.
export function linkParser() { return new Marked(options); }

export function extractLinks(path, markdown, parser = linkParser()) {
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
