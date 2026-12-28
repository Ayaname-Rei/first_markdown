import React, { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getSchema } from '@tiptap/core';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history } from '@tiptap/pm/history';
import { ListItem } from '@tiptap/extension-list';
import { createContentComponent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import { analyzeMarkdown } from './markdown-meta.js';
import Placeholder from '@tiptap/extension-placeholder';
import Highlight from '@tiptap/extension-highlight';
import { spanningCell } from './table-spans';
import { TableCell as Cell, TableHeader as Header, TableRow } from '@tiptap/extension-table';
import { NoteTasks, NoteTable, ImageParagraph, ImageReference, MarkdownBlock, MarkdownLiteral, indexedMarkdownBlock, richSnapshot, serializeEdits } from './rich-markdown';
import { BlockMath, InlineMath, FormulaDialog } from './live-math';
import { FindBar } from './find-bar';
import { CodeFeatures } from './code-blocks';
import { mayNeedPages } from './page-model';
import { LayoutPage, LongDocument, PagedMarkdown, connectPages, pageController } from './virtual-pages';
import { BlockLayout, initialBlockDecorations, windowedChild, WindowTaskItem, blockLayout, syncBlocks, watchBlocks } from './block-layout';
import { ReadingBar } from './reading-bar';
import { readPosition, restorePosition } from './reading-position';

export { blockIndex, partAt } from './block-index';
export { TableDialog, TableTools } from './table-tools';
export { languageName } from './syntax-common.js';
export { syntaxStatus, toggleSyntax } from './code-paint';

const WindowParagraph = windowedChild(ImageParagraph);
const WindowListItem = windowedChild(ListItem);
const TableCell = spanningCell(Cell);
const TableHeader = spanningCell(Header);
const WindowTableRow = windowedChild(TableRow);

// Prime the lexer and Unicode word rules on a short built-in fragment.
// No Editor, DOM, file access or retained parser on the welcome screen.
export function prepareMarkdown() {
  const sample = '# 笔记\n\n一段 **Markdown** 和 *文字*。\n\n- [ ] 待办\n- [x] 已完成';
  // Exercise schema resolution and JSON decoding once as well. The schema
  // is local and contains no callbacks bound to a workspace or a document.
  const extensions = [StarterKit, NoteTasks, WindowTaskItem];
  const parser = new MarkdownManager({ extensions });
  getSchema(extensions).nodeFromJSON(parser.parse(sample));
  analyzeMarkdown(sample);
}

// prosemirror-history 1.5 caches the last edited state's plugin array,
// which includes closures pointing back to the whole editor. Replace that
// reference with the plugins of a tiny detached state on final teardown.
// Never dispatch to a real editor or reuse a document's schema here.
let emptyHistory;
function releaseHistoryCache() {
  emptyHistory ??= EditorState.create({
    schema: new Schema({ nodes: { doc: { content: 'text*' }, text: {} } }),
    plugins: [history()],
  });
  emptyHistory.apply(emptyHistory.tr.insertText(' '));
}

// Give React node views (formulas) their portal store before Tiptap creates
// the view. The desktop editor can then attach the original DOM, without
// EditorContent reinstalling every node view and discarding the first tree.
function prepareRichView({ editor }) {
  editor.contentComponent = createContentComponent();
  editor.on('destroy', releaseHistoryCache);
}

function RichContent({ editor, ...handlers }) {
  const container = useRef(null);
  const store = editor.contentComponent;
  const portals = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useLayoutEffect(() => {
    const { dom } = editor.view;
    container.current.append(dom);
    editor.view.updateRoot();
    editor.isEditorContentInitialized = true;
    return () => {
      editor.isEditorContentInitialized = false;
      dom.remove();
    };
  }, [editor]);
  return <div ref={container} {...handlers}>{Object.values(portals)}</div>;
}

// Mount Tiptap only for a real rich-text session. A source-only or empty
// workspace should not allocate an editor, its plugins or an undo history.
function RichSession({ options, session, onReady }) {
  // The session key owns content. Avoid reapplying the original Markdown
  // string to the already-parsed editor on every toolbar or outline update.
  const editor = useEditor(options, [options.extensions]);
  useLayoutEffect(() => {
    onReady({ editor, session });
    return () => onReady(null);
  }, [editor, session, onReady]);
  return null;
}

export {
  RichContent, RichSession, prepareRichView, WindowParagraph, WindowListItem, WindowTableRow,
  NoteTasks, NoteTable, ImageReference, MarkdownBlock, MarkdownLiteral, indexedMarkdownBlock, richSnapshot, serializeEdits,
  InlineMath, BlockMath, FormulaDialog, StarterKit, Markdown, Placeholder, Highlight, TableHeader, TableCell,
  CodeFeatures, FindBar, LayoutPage, LongDocument, PagedMarkdown, connectPages, pageController, mayNeedPages,
  BlockLayout, initialBlockDecorations, WindowTaskItem, blockLayout, syncBlocks, watchBlocks, ReadingBar, readPosition, restorePosition,
};
