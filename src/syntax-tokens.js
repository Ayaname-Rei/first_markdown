import hljs from 'highlight.js/lib/core';
import { registerLanguages, languageName } from './highlight.js';

export const syntaxNames = ['key', 'name', 'string', 'number', 'comment'];
const scopes = [
  'keyword selector-tag meta doctag section',
  'title name built_in attr attribute type selector-class',
  'string regexp addition symbol template-tag',
  'number literal deletion variable bullet',
  'comment quote',
];
export const syntaxClasses = scopes.map(group => 'hljs-' + group.split(' ')[0]);
const types = new Map(scopes.flatMap((group, i) => group.split(' ').map(scope => [scope, i])));

// Highlight.js calls this emitter in the worker. Keep original UTF-16
// offsets, including escaped HTML and embedded languages, without building
// either HTML or a detached DOM. Unstyled child scopes inherit their parent.
class RangeEmitter {
  offset = 0;
  stack = [];
  data = [];
  openNode(scope) { this.stack.push(types.get(scope.split('.')[0]) ?? this.stack.at(-1)); }
  closeNode() { this.stack.pop(); }
  startScope(scope) { this.openNode(scope); }
  endScope() { this.closeNode(); }
  range(from, to, group) {
    if (group == null || from >= to) return;
    const n = this.data.length;
    if (n && this.data[n-2] === from && this.data[n-1] === group) this.data[n-2] = to;
    else this.data.push(from, to, group);
  }
  addText(text) {
    this.range(this.offset, this.offset + text.length, this.stack.at(-1));
    this.offset += text.length;
  }
  __addSublanguage(child) {
    for (let i = 0; i < child.data.length; i += 3) {
      this.range(this.offset + child.data[i], this.offset + child.data[i+1], child.data[i+2]);
    }
    this.offset += child.offset;
  }
  finalize() { return true; }
  toHTML() { return ''; }
}

let engine;
export function syntaxTokens(text, info) {
  const language = languageName(info);
  if (!engine) {
    engine = hljs.newInstance();
    registerLanguages(engine);
    engine.configure({ __emitter: RangeEmitter });
  }
  if (!language || !engine.getLanguage(language)) return null;
  const result = engine.highlight(text, { language, ignoreIllegals: true });
  if (result.errorRaised || result._emitter?.offset !== text.length) throw new Error('Incomplete code tokenization');
  return Uint32Array.from(result._emitter.data);
}

// Clip a token spanning a hidden region instead of retokenizing the visible
// suffix without the preceding comment/string opener.
export function visitTokens(data, start, end, visit) {
  let left = 0;
  let right = data.length / 3;
  while (left < right) {
    const mid = (left + right) >> 1;
    if (data[mid * 3 + 1] <= start) left = mid + 1;
    else right = mid;
  }
  for (let i = left * 3; i < data.length && data[i] < end; i += 3) {
    visit(Math.max(data[i], start), Math.min(data[i + 1], end), data[i + 2]);
  }
}
