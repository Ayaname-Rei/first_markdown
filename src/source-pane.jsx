import React, { useLayoutEffect, useRef, useState } from 'react';
import { FileCode2, WrapText } from 'lucide-react';
import { Compartment, Prec, EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { sourceSnapshot } from './source-text';
import { colorRanges } from './highlight';
import { HighlightStyle, syntaxTree, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import './source-pane.css';

const markdownStyle = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--accent)', fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.quote, tags.comment], color: 'var(--muted)' },
  { tag: [tags.link, tags.url], color: 'var(--source-link)', textDecoration: 'underline' },
  { tag: [tags.monospace, tags.string], color: 'var(--source-code)' },
  { tag: [tags.processingInstruction, tags.meta], color: 'var(--source-marker)', fontWeight: '600' },
]);

// Use CodeMirror's own Markdown grammar so inline code and fenced examples
// stay distinct. Only tokenize blocks visible in the source viewport.
function codeMarks(view) {
  const { state, viewport } = view;
  const marks = [];
  syntaxTree(state).iterate({
    from: viewport.from, to: viewport.to,
    enter(ref) {
      if (ref.name !== 'FencedCode') return;
      const info = ref.node.getChild('CodeInfo');
      if (!info) return false;
      const language = state.sliceDoc(info.from, info.to);
      for (const block of ref.node.getChildren('CodeText')) {
        if (block.to - block.from > 100000) continue;
        for (const { from, to, name } of colorRanges(state.sliceDoc(block.from, block.to), language)) {
          marks.push(Decoration.mark({ class: name }).range(block.from + from, block.from + to));
        }
      }
      return false;
    },
  });
  return Decoration.set(marks, true);
}

const codeColors = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = codeMarks(view); }
  update(update) {
    if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = codeMarks(update.view);
    }
  }
}, { decorations: (plugin) => plugin.decorations });

const markMatches = StateEffect.define();
const matchField = StateField.define({
  create: () => Decoration.none,
  update(previous, tr) {
    const effect = tr.effects.find((item) => item.is(markMatches));
    if (!effect) return tr.docChanged ? Decoration.none : previous;
    const { matches, index } = effect.value;
    return Decoration.set(matches.map(({ from, to }, i) =>
      Decoration.mark({ class: i === index ? 'find-current' : 'find-other' }).range(from, to)));
  },
  provide: (field) => EditorView.decorations.from(field),
});

function sourceActions(view) {
  return {
    blockTop(offset) {
      return view.lineBlockAt(Math.min(offset, view.state.doc.length)).top + view.documentPadding.top;
    },
    insert(text) {
      view.dispatch({ ...view.state.replaceSelection(text), annotations: isolateHistory.of('full'), userEvent: 'input' });
      view.focus();
    },
    selectedText() {
      const { from, to } = view.state.selection.main;
      return view.state.sliceDoc(from, to);
    },
    select(from, to = from) {
      const end = view.state.doc.length;
      view.dispatch({
        selection: { anchor: Math.min(from, end), head: Math.min(to, end) },
        effects: EditorView.scrollIntoView(Math.min(from, end), { y: 'start', yMargin: 20 }),
      });
      view.focus();
    },
    highlight(matches, index) {
      if (!view.dom.isConnected) return;
      const effects = [markMatches.of({ matches, index })];
      if (matches[index]) effects.push(EditorView.scrollIntoView(matches[index].from, { y: 'nearest', yMargin: 40 }));
      view.dispatch({ effects });
    },
    replace(matches, insert) {
      view.dispatch({
        changes: matches.map(({ from, to }) => ({ from, to, insert })),
        annotations: isolateHistory.of('full'),
        userEvent: 'input.replace',
      });
    },
    focus() { view.focus(); },
  };
}

// The surrounding document shell is keyed by session. Keep one view and undo
// history when switching between source and split views of the same document.
export default function SourcePane({ markdown: content, large, onChange, onCursor, onReady }) {
  const host = useRef(null);
  const viewRef = useRef(null);
  const handlers = useRef({ onChange, onCursor });
  handlers.current = { onChange, onCursor };
  const [position, setPosition] = useState({ line: 1, column: 1 });
  const [wrap, setWrap] = useState(true);
  const [wrapping] = useState(() => new Compartment());

  useLayoutEffect(() => {
    const initialText = String(content);
    const crlf = initialText.includes('\r\n');
    const view = new EditorView({
      parent: host.current,
      doc: initialText,
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(),
        EditorState.tabSize.of(2), wrapping.of(EditorView.lineWrapping),
        markdown({ base: markdownLanguage, addKeymap: true }), syntaxHighlighting(markdownStyle),
        history(), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        matchField, Prec.highest(codeColors), placeholder('输入 Markdown 内容…'),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 源码', spellcheck: 'false' }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged && !update.selectionSet) return;
          const { doc, selection } = update.state;
          const offset = selection.main.head;
          const line = doc.lineAt(offset);
          setPosition({ line: line.number, column: offset - line.from + 1 });
          if (update.docChanged) {
            const separator = crlf ? '\r\n' : '\n';
            handlers.current.onChange(large || doc.length >= 200000 || doc.lines >= 4000
              ? sourceSnapshot(doc, separator) : doc.sliceString(0, doc.length, separator));
          }
          handlers.current.onCursor(offset, update.state.sliceDoc(selection.main.from, selection.main.to));
        }),
      ],
    });
    viewRef.current = view;
    onReady(sourceActions(view));
    return () => {
      onReady(null);
      viewRef.current = null;
      view.destroy();
    };
  }, [wrapping, onReady]);

  function toggleWrap() {
    viewRef.current.dispatch({ effects: wrapping.reconfigure(wrap ? [] : EditorView.lineWrapping) });
    setWrap(!wrap);
  }

  return (
    <div className="source-pane">
      <div className="pane-title">
        <FileCode2 size={16} />源码
        <span>行 {position.line}，列 {position.column}</span>
        <button type="button" onClick={toggleWrap} aria-label="自动换行" title="自动换行" aria-pressed={wrap}>
          <WrapText size={16} /><b>换行</b>
        </button>
      </div>
      <div ref={host} className="markdown-source" />
    </div>
  );
}
