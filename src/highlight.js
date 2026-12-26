import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import json from 'highlight.js/lib/languages/json';
import css from 'highlight.js/lib/languages/css';
import markdown from 'highlight.js/lib/languages/markdown';
import bash from 'highlight.js/lib/languages/bash';
import python from 'highlight.js/lib/languages/python';
import java from 'highlight.js/lib/languages/java';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import latex from 'highlight.js/lib/languages/latex';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';

export function registerLanguages(core) {
  for (const [name, module] of Object.entries({ javascript, typescript, xml, json, css, markdown, bash, python, java, c, cpp, csharp, sql, yaml, latex, go, rust })) {
    core.registerLanguage(name, module);
  }
  core.registerAliases('tsx', { languageName: 'typescript' });
  core.registerAliases('jsx', { languageName: 'javascript' });
}

// Token workers register their own instance with a custom emitter.
let initialized = false;

export function languageName(value) {
  const name = value?.trim().split(/\s+/)[0].toLowerCase();
  return /^[a-z0-9_#+.-]{1,40}$/.test(name || '') ? name : '';
}

export function highlightCode(text, info) {
  const language = languageName(info);
  if (!text || text.length > 100000 || !language) return null;
  if (!initialized) {
    registerLanguages(hljs);
    initialized = true;
  }
  if (!hljs.getLanguage(language)) return null;
  try { return hljs.highlight(text, { language, ignoreIllegals: true }).value; }
  catch { return null; }
}

// Both editors decorate the original text, without changing the document,
// cursor positions, clipboard text or Markdown serialization.
export function colorRanges(text, info) {
  const html = highlightCode(text, info);
  if (!html) return [];
  const template = document.createElement('template');
  template.innerHTML = html;
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const ranges = [];
  let from = 0;
  for (let token = walker.nextNode(); token; token = walker.nextNode()) {
    const to = from + token.length;
    const name = token.parentElement?.className;
    if (name && to > from) ranges.push({ from, to, name });
    from = to;
  }
  return from === text.length ? ranges : [];
}
