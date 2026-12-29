import React, { lazy, Suspense, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Brand, ThemeButton, WelcomeScreen } from './welcome';
import {
  AlignLeft,
  Archive,
  Network,
  FileSymlink,
  Bold,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  Clock3,
  Palette,
  CircleCheck,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  LocateFixed,
  ChevronsDownUp,
  Heading2,
  Highlighter,
  House,
  Italic,
  ImagePlus,
  Link2,
  List,
  ListChecks,
  Minus,
  ListOrdered,
  Menu,
  SquareCode,
  Scan,
  Minimize2,
  Type,
  Link2Off,
  FileClock,
  FileWarning,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  SquarePen,
  Quote,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Sigma,
  Strikethrough,
  Table2,
  Underline,
  Workflow,
  X,
} from 'lucide-react';
import { useDocumentMetrics, usePreviewText } from './use-document-metrics';
import { normalizeViewOverrides, readDocumentView, writeDocumentView } from './document-session';
import { countWords, isLargeNote, preserveLineEndings } from './markdown-meta';
import './styles.css';
import { DocumentAppearanceControls, ExportMenu, FileDialog, LinkDialog, Picker, SearchOverlay, SettingsDialog } from './dialogs';


import './writing-tools.css';
import { RevisionDialog } from './revisions';
import './workspace.css';
import './features.css';
import './studio.css';
import { useAppearance } from './appearance';
import { DiagramDialog } from './diagram-dialog';
import { clearDiagrams, fillDiagrams } from './diagrams';
import { ShortcutContext, useShortcuts } from './shortcuts';
import { bindingsFor, defaults, keyCombo } from './shortcut-map';
import { emptyNavigation, remapNavigation, visitDocument } from './document-navigation';
import { savePayload } from './save-patch';
import { ImageSizeDialog } from './image-size.jsx';
import { sizedReference } from './image-size.js';
import { clearImages, fillImages, usedLocalImages } from './images';
import { DocumentTabs, TabActions, SelectionTools, Inspector } from './workspace-tools';
import { LinkPanel, KnowledgeGraph } from './knowledge';
import { VaultTree } from './vault-tree';
import { workspace } from './workspace';
import { useWorkspaceWatch } from './use-workspace-watch';
import { useLinks } from './use-links';
import { releaseAfterImages, releaseWhenIdle, warmOnVisibleHome } from './home-warmup';
import { markdownTarget } from './wiki';
import { fileErrorMessage, fileStem, pageCandidates, flattenFiles, nameError } from './ui-utils';

// A picker, a recent item and the one-shot idle warmup share one import.
// Keep failures retryable. No editor instance, worker or file read on home.
let editorRuntime, editorLoading, sansReady = false;
function loadEditor() {
  return editorRuntime || (editorLoading ??= import('./editor-runtime')
    .then(module => {
      performance.mark('inkspace-editor-ready');
      return (editorRuntime = module);
    })
    .finally(() => { editorLoading = null; }));
}

const MarkdownPreview = lazy(() => import('./markdown-preview'));
const SourcePane = lazy(() => import('./source-pane'));


const DEFAULT_PREFERENCES = {
  theme: 'light',
  font: 'sans',
  textSize: 'normal',
  lineWidth: 'standard',
  sidebarOpen: true,
  recentVaults: [],
  recentFiles: [],
};

const SLASH_COMMANDS = [
  { id: 'text', label: '文本', detail: '普通段落', icon: AlignLeft },
  { id: 'heading', label: '标题', detail: '二级标题', icon: Heading2 },
  { id: 'bullets', label: '无序列表', detail: '项目列表', icon: List },
  { id: 'numbered', label: '有序列表', detail: '步骤列表', icon: ListOrdered },
  { id: 'tasks', label: '待办清单', detail: '可勾选项目', icon: ListChecks },
  { id: 'quote', label: '引用', detail: '引用内容', icon: Quote },
  { id: 'mermaid', label: '插入图表', detail: 'Mermaid 流程图、时序图等', icon: Workflow },
  { id: 'code', label: '代码块', detail: '代码片段', icon: SquareCode },
  { id: 'inline-code', label: '行内代码', detail: '突出显示一小段代码', icon: Code2 },
  { id: 'math', label: '数学公式', detail: '插入块级 LaTeX 公式', icon: Sigma },
  { id: 'rule', label: '分隔线', detail: '插入一条水平分隔线', icon: Minus },
  { id: 'table', label: '表格', detail: '选择行数和列数', icon: Table2 },
];

const CODE_BLOCK_LANGUAGES = [
  ['', '纯文本'],
  ['javascript', 'JavaScript'],
  ['typescript', 'TypeScript'],
  ['jsx', 'JSX'],
  ['tsx', 'TSX'],
  ['json', 'JSON'],
  ['html', 'HTML'],
  ['css', 'CSS'],
  ['markdown', 'Markdown'],
  ['bash', 'Bash'],
  ['python', 'Python'],
  ['java', 'Java'],
  ['c', 'C'],
  ['cpp', 'C++'],
  ['csharp', 'C#'],
  ['sql', 'SQL'],
  ['go', 'Go'],
  ['rust', 'Rust'],
  ['yaml', 'YAML'],
  ['xml', 'XML'],
  ['mermaid', 'Mermaid'],
  ['latex', 'LaTeX'],
];

const noCatalog = () => null;
const noSubscription = () => () => {};
const desktop = typeof window !== 'undefined' ? window.inkspace : undefined;

function classNames(...values) {
  return values.filter(Boolean).join(' ');
}

function parentPath(relativePath) {
  const parts = (relativePath || '').split('/');
  parts.pop();
  return parts.join('/');
}

function pageChildrenPath(relativePath) {
  const parent = parentPath(relativePath);
  const folder = fileStem(relativePath);
  return parent ? `${parent}/${folder}` : folder;
}

function normalizeName(value, extension = '.md') {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return /\.(md|markdown)$/i.test(trimmed) ? trimmed : trimmed + extension;
}

function pathExtension(relativePath) {
  const match = /\.(md|markdown)$/i.exec(relativePath || '');
  return match ? match[0] : '.md';
}

function effectiveDocumentView(document, preferences) {
  return {
    font: document?.viewOverrides?.font || preferences.font,
    textSize: document?.viewOverrides?.textSize || preferences.textSize,
    lineWidth: document?.viewOverrides?.lineWidth || preferences.lineWidth,
  };
}

function findFirstFile(node) {
  if (!node) return null;
  if (node.kind === 'file') return node;
  for (const child of node.children || []) {
    const found = findFirstFile(child);
    if (found) return found;
  }
  return null;
}

function findTreeNode(node, relativePath) {
  if (!node || !relativePath) return null;
  if (node.relativePath === relativePath) return node;
  for (const child of node.children || []) {
    const found = findTreeNode(child, relativePath);
    if (found) return found;
  }
  return null;
}

function expandAncestors(relativePath) {
  const parts = (relativePath || '').split('/');
  const paths = new Set(['']);
  let current = '';
  parts.slice(0, -1).forEach((part) => {
    current = current ? `${current}/${part}` : part;
    paths.add(current);
  });
  return paths;
}

function filterTree(node, query) {
  if (!node || !query) return node;
  const normalized = query.toLowerCase();
  if (node.kind === 'file') {
    const children = (node.children || []).map((child) => filterTree(child, query)).filter(Boolean);
    return node.name.toLowerCase().includes(normalized) || children.length ? { ...node, children } : null;
  }
  const children = (node.children || []).map((child) => filterTree(child, query)).filter(Boolean);
  if (!node.relativePath || node.name.toLowerCase().includes(normalized) || children.length) {
    return { ...node, children };
  }
  return null;
}

function isLinkTarget(target) {
  return target instanceof Element && Boolean(target.closest('a'));
}

function blockLinkInteraction(event) {
  if (!isLinkTarget(event.target)) return false;
  event.preventDefault();
  return true;
}

function withNonCodeMarkdownParts(markdown, transform) {
  return String(markdown || '').split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g).map((part, index) => (index % 2 ? part : transform(part))).join('');
}

function mathFingerprint(value) {
  // Markdown parsers may consume escapes before punctuation. Compare formulas in that normalized form.
  return String(value || '').replace(/\\\\/g, '\\').replace(/\\_/g, '_').replace(/\\([^\w\s])/g, '$1').replace(/\s+/g, ' ').trim();
}

function preserveUnchangedMath(previousMarkdown, nextMarkdown) {
  if (!previousMarkdown.includes('$')) return nextMarkdown;
  const blockPattern = /\$\$([\s\S]*?)\$\$/g;
  const inlinePattern = /(?<!\\)\$(?!\$)([^\r\n$]+?)(?<!\\)\$(?!\$)/g;
  const originalBlocks = new Map();
  const originalInline = new Map();

  withNonCodeMarkdownParts(previousMarkdown, (part) => {
    for (const match of part.matchAll(blockPattern)) {
      const key = mathFingerprint(match[1]);
      const entries = originalBlocks.get(key) || [];
      entries.push(match[0]);
      originalBlocks.set(key, entries);
    }
    for (const match of part.matchAll(inlinePattern)) {
      const key = mathFingerprint(match[1]);
      const entries = originalInline.get(key) || [];
      entries.push(match[0]);
      originalInline.set(key, entries);
    }
    return part;
  });

  return withNonCodeMarkdownParts(nextMarkdown, (part) => {
    // The Markdown extension represents unsupported display math as a plain paragraph.
    // Restore an unchanged paragraph to its original $$ block before saving.
    const paragraphs = part.split(/(\r?\n[ \t]*\r?\n)/);
    for (let index = 0; index < paragraphs.length; index += 2) {
      const entries = originalBlocks.get(mathFingerprint(paragraphs[index]));
      if (entries?.length) paragraphs[index] = entries.shift();
    }

    return paragraphs.join('').replace(inlinePattern, (source, formula) => {
      const entries = originalInline.get(mathFingerprint(formula));
      return entries?.length ? entries.shift() : source;
    }).replace(blockPattern, (source, formula) => {
      const entries = originalBlocks.get(mathFingerprint(formula));
      return entries?.length ? entries.shift() : source;
    });
  });
}

function currentCodeBlock(editor) {
  const { selection, doc } = editor.state;
  for (let depth = selection.$from.depth; depth > 0; depth -= 1) {
    const node = selection.$from.node(depth);
    if (node.type.name === 'codeBlock') return node;
  }
  const selectedNode = doc.nodeAt(selection.from);
  return selectedNode?.type.name === 'codeBlock' ? selectedNode : null;
}

// Long-lived callbacks must not capture an App render, which also contains
// the outgoing editor and its entire document during a file switch.
const richEditorProps = {
  decorations: state => editorRuntime.initialBlockDecorations(state),
  attributes: { class: 'editor-content', spellcheck: 'true' },
  handleDOMEvents: {
    click: (_view, event) => blockLinkInteraction(event),
    auxclick: (_view, event) => blockLinkInteraction(event),
    contextmenu: (_view, event) => blockLinkInteraction(event),
  },
};

function imageContext(vault, note) {
  return () => vault.current?.singleFile ? null : {
    root: vault.current?.rootPath, note: note.current?.relativePath,
  };
}

// The tree can contain thousands of rows. Keep handlers stable while always
// dispatching through the most recently committed workspace state.
function useTreeActions(actions) {
  const latest = useRef(actions);
  useLayoutEffect(() => { latest.current = actions; });
  const [handlers] = useState(() => Object.fromEntries(Object.keys(actions).map((name) =>
    [name, (...args) => latest.current[name](...args)])));
  return handlers;
}

function launchError({ name, error }) {
  const reason = /\bENOENT\b/.test(error) ? '找不到文件，请检查路径或重新选择文档。' : fileErrorMessage({ message: error });
  return name + ' · ' + reason;
}

function App({ initialPreferences, startupError, launch }) {
  const [launching, setLaunching] = useState(Boolean(launch));
  const {
    TableDialog, TableTools, RichContent, RichSession, prepareRichView, WindowParagraph, WindowListItem, WindowTableRow,
    NoteTasks, NoteTable, ImageReference, MarkdownBlock, MarkdownLiteral, indexedMarkdownBlock, richSnapshot, serializeEdits,
    InlineMath, BlockMath, FormulaDialog, StarterKit, Markdown, Placeholder, Highlight, TableHeader, TableCell,
    CodeFeatures, FindBar, LayoutPage, LongDocument, PagedMarkdown, connectPages, pageController, mayNeedPages,
    BlockLayout, WindowTaskItem, blockLayout, syncBlocks, watchBlocks, ReadingBar, readPosition, restorePosition,
  } = editorRuntime || {};
  const [preferences, setPreferences] = useState(initialPreferences);
  useAppearance(preferences);
  const shortcuts = useMemo(() => bindingsFor(preferences.shortcuts), [preferences.shortcuts]);
  const [vault, setVault] = useState(null);
  const [activeDocument, setActiveDocument] = useState(null);
  const catalog = vault?.catalog;
  const listing = useSyncExternalStore(catalog?.subscribe || noSubscription, catalog?.snapshot || noCatalog);
  const tree = listing?.tree || vault?.tree;
  const [issue, setIssue] = useState(null);
  const [locate, setLocate] = useState(0);
  const [indexPaused, setIndexPaused] = useState(false);
  const [indexRequested, setIndexRequested] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const [wikiPicker, setWikiPicker] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [pageChoices, setPageChoices] = useState(null);
  const [tabs, setTabs] = useState([]);
  const [navigation, setNavigation] = useState(emptyNavigation);
  const backPath = navigation.back.at(-1);
  const forwardPath = navigation.forward.at(-1);
  const positions = useRef(new Map());
  const captureRef = useRef(null);
  const pendingPosition = useRef(null);
  const [currentHeading, setCurrentHeading] = useState(0);
  const contentRef = useRef(null);
  const jumpingToHeading = useRef(false);
  const requestRef = useRef(0);
  const [selectedFolder, setSelectedFolder] = useState('');
  const [expandedFolders, setExpandedFolders] = useState(new Set(['']));
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [mode, setMode] = useState('live');
  const preferredMode = useRef('live');
  const [source, setSource] = useState(null);
  const [syncScroll, setSyncScroll] = useState(true);
  const following = useRef(new WeakMap());
  const headingCache = useRef(new WeakMap());
  const nextFind = useRef(null);
  const pendingHeading = useRef(null);
  const [findRequest, setFindRequest] = useState(null);
  const [focusMode, setFocusMode] = useState(false);
  const [diagramDraft, setDiagramDraft] = useState(null);
  const [imageSizing, setImageSizing] = useState(null);
  const [tableDialog, setTableDialog] = useState(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [nodeMenu, setNodeMenu] = useState(null);
  const [nameDialog, setNameDialog] = useState(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [formulaDialog, setFormulaDialog] = useState(null);
  const [linkDraft, setLinkDraft] = useState(null);
  const [saveState, setSaveState] = useState('idle');
  const [toast, setToast] = useState(startupError);
  const [sourceSelection, setSourceSelection] = useState('');
  const [editorTick, setEditorTick] = useState(0);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const vaultRef = useRef(vault);
  const refreshRef = useRef(null);
  const documentRef = useRef(activeDocument);
  const saveTimerRef = useRef();
  const diskRef = useRef(null);
  const [revisionView, setRevisionView] = useState(null);
  const [conflict, setConflict] = useState(null);
  const saveChainRef = useRef(Promise.resolve());
  const linkSelectionRef = useRef(null);
  const imageInput = useRef(null);
  const richBaseline = useRef(null);
  const openRequestChainRef = useRef(Promise.resolve());
  const closingRef = useRef(false);
  const openingRef = useRef(false);
  const recentSearch = useRef(null);
  const saveAsActiveRef = useRef(false);

  const activeMarkdown = activeDocument?.content || '';
  // Include read-only opens as well. Transitioning the weak snapshot to
  // null on close lets React retire the last rendered document even when
  // there were no edits to flush. An old session must not supply the text.
  const snapshot = useMemo(() => activeDocument && new WeakRef(activeDocument), [activeDocument]);
  const deferredDocument = useDeferredValue(snapshot)?.deref();
  const deferredMarkdown = deferredDocument?.session === activeDocument?.session && !activeDocument?.large
    ? deferredDocument?.content || '' : activeMarkdown;
  const activeView = effectiveDocumentView(activeDocument, preferences);
  const sourceMode = mode === 'edit' || mode === 'split';
  const previewEnabled = mode === 'split' || mode === 'preview';
  const large = Boolean(activeDocument?.large);
  // Keep the undo stack on a round trip through read-only preview. Opening
  // preview directly from source must still skip the rich editor entirely.
  const previewFromRich = useRef(null);
  const mountRich = activeDocument && !sourceMode && (mode === 'live' || previewFromRich.current === activeDocument.session);
  const initialRichText = useMemo(() => mountRich ? String(activeMarkdown) : '', [activeDocument?.session, mountRich]);
  const documentBlocks = useMemo(() => large && mountRich ? indexedMarkdownBlock(initialRichText) : MarkdownBlock,
    [activeDocument?.session, large, mountRich, initialRichText]);
  const paged = useMemo(() => mountRich && (large || mayNeedPages(initialRichText)), [mountRich, large, initialRichText]);
  const previewMarkdown = usePreviewText(activeDocument?.session, previewEnabled ? deferredMarkdown : '', large && mode === 'split');
  const { headings, words, failed: metricsFailed, outdated } = useDocumentMetrics(activeDocument?.session,
    large ? activeMarkdown : deferredMarkdown, large,
    paged && mode === 'live' && vault?.singleFile && !pendingPosition.current);
  const visibleTree = useMemo(() => filterTree(tree, searchQuery.trim()), [tree, searchQuery]);
  const activePageNode = useMemo(() => findTreeNode(tree, activeDocument?.relativePath), [tree, activeDocument?.relativePath]);
  const catalogNeeded = searchOpen || Boolean(searchQuery.trim()) || graphOpen || wikiPicker || indexRequested;
  useEffect(() => {
    void catalog?.ensureExpanded(expandedFolders);
  }, [catalog, expandedFolders]);
  useEffect(() => {
    if (graphOpen) setIndexRequested(true);
    if (catalogNeeded) void catalog?.all();
  }, [catalog, catalogNeeded, graphOpen]);
  // A large workspace should not read thousands of files just to display its first page.
  const autoIndex = useMemo(() => listing?.complete && tree.children.length <= 128 &&
    flattenFiles(tree).length <= 128, [tree, listing?.complete]);
  // Opening or closing the graph must not restart an already requested scan.
  const indexWanted = indexRequested || graphOpen || autoIndex;
  const indexFolder = useMemo(() => {
    if (!catalog || !indexWanted) return null;
    if (!listing.complete && (!listing.failed || listing.scanning)) return null;
    return { rootPath: vault.rootPath, tree, cache: vault.cache };
  }, [vault, tree, catalog, indexWanted, listing]);
  const { network, push: updateLinks } = useLinks(indexFolder, activeDocument, indexPaused, searchOpen);
  useEffect(() => {
    const path = activePageNode?.directory;
    if (!path || activePageNode.children || activePageNode.error) return;
    void catalog.expand(path).catch(error => {
      if (vaultRef.current === vault) setToast(fileErrorMessage(error));
    });
  }, [vault, catalog, activePageNode]);
  const filteredSlashCommands = useMemo(
    () => SLASH_COMMANDS.filter((item) => `${item.id} ${item.label} ${item.detail}`.toLowerCase().includes(slashQuery)),
    [slashQuery],
  );

  // Leave startup and immediate opens alone. Low-memory mode loads on demand.
  useEffect(() => {
    if (launching || vault || editorRuntime || preferences.fastOpen === false) return;
    let cancelled = false;
    let cancelIdle = warmOnVisibleHome(async () => {
      if (vaultRef.current || editorRuntime) return;
      await prepareDocumentFont();
      // Drop transient resource buffers once, keeping the evaluated module
      // and loaded FontFace. Do not interrupt a picker or a document open.
      if (cancelled || vaultRef.current || openingRef.current) return;
      cancelIdle = warmOnVisibleHome(() => {
        if (vaultRef.current || openingRef.current) return;
        try { editorRuntime?.prepareMarkdown(); }
        catch { /* A real open always constructs its own parser. */ }
        desktop.releasePageCache();
      });
    });
    return () => { cancelled = true; cancelIdle(); };
  }, [launching, vault, preferences.fastOpen, preferences.font]);

  function prepareDocumentFont() {
    const font = !sansReady && !vaultRef.current && preferences.font !== 'serif'
      ? document.fonts?.load('16px "Inkspace Sans"').then(faces => { sansReady = faces.length > 0; }) : undefined;
    return Promise.allSettled([loadEditor(), font]);
  }

  // Keep the preferred editing mode independent of rich-text pagination.
  const longLayout = large || (paged && mode === 'live');
  const [richSession, setRichSession] = useState(null);
  const editor = mountRich && richSession?.session === activeDocument.session ? richSession.editor : null;
  const extensions = useMemo(() => !mountRich ? [] : [
      WindowParagraph,
      BlockLayout,
      ...(paged ? [LongDocument, LayoutPage] : []),
      StarterKit.configure({
        document: paged ? false : {},
        paragraph: false,
        listItem: false,
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        codeBlock: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
        // Keep a writable paragraph after atom nodes such as display math.
        trailingNode: paged ? false : { node: 'paragraph' },
      }),
      Placeholder.configure({ placeholder: '开始写作，或输入 / 插入内容…' }),
      Highlight,
      CodeFeatures.configure({ enableTabIndentation: true, tabSize: 2, onEdit: setDiagramDraft }),
      WindowListItem,
      NoteTasks,
      WindowTaskItem.configure({
        nested: true,
        a11y: { checkboxLabel: node => node.firstChild?.textContent || '未命名任务' },
      }),
      NoteTable.configure({ resizable: false, renderWrapper: true }),
      WindowTableRow,
      TableHeader,
      TableCell,
      documentBlocks, MarkdownLiteral,
      ImageReference.configure({
        onResize: setImageSizing,
        context: imageContext(vaultRef, documentRef),
      }),
      InlineMath.configure({ onEdit: setFormulaDialog }),
      BlockMath.configure({ onEdit: setFormulaDialog }),
      (paged ? PagedMarkdown : Markdown).configure({ markedOptions: { gfm: true, breaks: false } }),
    ], [mountRich, paged, large, documentBlocks]);
  const richOptions = {
    extensions,
    content: initialRichText,
    contentType: 'markdown',
    editorProps: richEditorProps,
    onBeforeCreate: prepareRichView,
    onUpdate: ({ editor: updatedEditor, transaction }) => {
      const current = documentRef.current;
      if (!current || current.session !== activeDocument?.session || mode !== 'live') return;
      // Serialization can normalize whitespace and list markers. An undo back
      // to the original tree should restore the original bytes instead.
      if (richBaseline.current?.editor !== updatedEditor) {
        const text = String(current.content);
        richBaseline.current = { editor: updatedEditor, doc: transaction.before, text,
          mapping: updatedEditor.storage.markdownBlock.mapping };
      }
      const baseline = richBaseline.current;
      const { doc } = updatedEditor.state;
      if (current.large) {
        // Preserve the last materialized formula spelling without retaining a
        // chain of draft snapshots. Formula dialog edits are explicit commits.
        const explicit = transaction.getMeta('formulaEdit');
        const previous = typeof current.content === 'string' ? current.content : current.content.formulaSource;
        const draft = richSnapshot(doc, updatedEditor.markdown, baseline, previous, explicit ? null : preserveUnchangedMath);
        changeContent(explicit ? String(draft) : draft);
      } else if (doc.eq(baseline.doc)) {
        changeContent(baseline.text);
      } else {
        const markdown = serializeEdits(doc, updatedEditor.markdown, baseline);
        const next = transaction.getMeta('formulaEdit') ? markdown : preserveUnchangedMath(String(current.content), markdown);
        changeContent(preserveLineEndings(baseline.text, next));
      }
      setEditorTick((tick) => tick + 1);
      if (transaction.getMeta('findReplace')) return;

      const selection = updatedEditor.state.selection;
      const line = selection.$from.parent.textContent.slice(0, selection.$from.parentOffset);
      const match = /\/([a-zA-Z]*)$/.exec(line);
      if (match && !updatedEditor.isActive('codeBlock') && !updatedEditor.isActive('table') && !/\S\/[a-zA-Z]*$/.test(line)) {
        setSlashQuery(match[1].toLowerCase());
        setSlashOpen(true);
      } else {
        setSlashOpen(false);
      }
    },
    onSelectionUpdate: () => setEditorTick((tick) => tick + 1),
  };

  useEffect(() => {
    if (!mountRich) richBaseline.current = null;
  }, [mountRich]);

  useLayoutEffect(() => {
    if (mode === 'live' && paged) return connectPages(editor, contentRef.current);
  }, [editor, mode, paged]);

  useLayoutEffect(() => {
    if (mode !== 'live' || !editor) return;
    const stop = watchBlocks(editor, contentRef.current);
    return () => {
      headingCache.current.delete(editor);
      stop?.();
    };
  }, [editor, mode]);

  captureRef.current = () => {
    if (!contentRef.current || !activeDocument) return;
    const anchor = pendingPosition.current || readPosition(contentRef.current, headings, source);
    positions.current.set(activeDocument.relativePath, anchor);
  };

  function switchMode(next) {
    if (next === mode) return;
    captureRef.current();
    pendingPosition.current = positions.current.get(activeDocument.relativePath);
    if (next !== 'edit' && next !== 'split') setSourceSelection('');
    previewFromRich.current = mode === 'live' && next === 'preview' ? activeDocument.session : null;
    if (!large) preferredMode.current = next;
    setMode(next);
    setSlashOpen(false);
  }

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const anchor = pendingPosition.current;
    if (!anchor) return;
    if (sourceMode && !source) return;
    if (findRequest && root.closest('.writing-area')?.querySelector('.find-field input')?.value) {
      pendingPosition.current = null;
      return;
    }
    let frame;
    let stopped = false;
    const restore = () => {
      if (stopped || pendingPosition.current !== anchor) return;
      const waitingForPreview = anchor.ratio !== 0 && root.querySelector('.markdown-preview[aria-busy="true"]');
      if (waitingForPreview || (mode === 'live' && !root.querySelector('.editor-content'))) {
        frame = requestAnimationFrame(restore);
        return;
      }
      pendingPosition.current = null;
      jumpingToHeading.current = true;
      restorePosition(root, anchor, headings, source);
      setCurrentHeading(Math.max(0, anchor.index));
      frame = requestAnimationFrame(() => { jumpingToHeading.current = false; });
    };
    frame = requestAnimationFrame(restore);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      jumpingToHeading.current = false;
    };
  }, [mode, activeDocument?.session, source, headings]);

  useLayoutEffect(() => {
    setImageSizing(null);
    setFindRequest(nextFind.current);
    nextFind.current = null;
    setSourceSelection('');
    richBaseline.current = null;
    if (!activeDocument) {
      setConflict(null);
      setRevisionView(null);
      clearDiagrams();
      clearImages();
      diskRef.current = null;
      setFocusMode(false);
    }
  }, [activeDocument?.session]);

  function trackReadingPosition(event) {
    const viewport = event.target;
    if (mode === 'live' && viewport === contentRef.current && syncBlocks(editor, viewport, true)) return;
    const pages = paged && mode === 'live' && viewport === contentRef.current && pageController(editor?.view.dom);
    if (pages) {
      pages.sync();
      if (!jumpingToHeading.current) setCurrentHeading(pages.currentHeading());
      return;
    }
    if (jumpingToHeading.current) return;
    const fromSource = viewport.matches('.cm-scroller');
    const fromPreview = viewport.matches('.mode-split .markdown-preview');
    if (mode === 'split' && syncScroll && (fromSource || fromPreview)) {
      const expected = following.current.get(viewport);
      following.current.delete(viewport);
      // Ignore the paired scroll event, including Chromium's sub-pixel rounding.
      if (expected == null || Math.abs(viewport.scrollTop - expected) > 1) {
        const other = contentRef.current.querySelector(fromSource ? '.markdown-preview' : '.cm-scroller');
        const range = viewport.scrollHeight - viewport.clientHeight;
        if (other && range > 0) {
          other.scrollTop = viewport.scrollTop / range * (other.scrollHeight - other.clientHeight);
          following.current.set(other, other.scrollTop);
        }
      }
    }
    if (fromSource) return;
    if (viewport !== contentRef.current && !viewport.matches('.mode-split .markdown-preview')) return;
    if (sourceMode && viewport === contentRef.current) return;
    // Only cache the non-paged live outline. An empty preview may populate
    // asynchronously. Let each new document or block window invalidate it.
    const layout = mode === 'live' && editor && blockLayout(editor);
    const cacheable = layout?.blocks?.length && !pageController(editor.view.dom);
    const cached = cacheable && headingCache.current.get(editor);
    let list;
    if (cached && cached.layout === layout && cached.doc === editor.state.doc &&
        cached.list.every(el => el.isConnected)) {
      list = cached.list;
    } else {
      const surface = cacheable ? editor.view.dom :
        viewport.querySelector('.markdown-preview, .editor-pane:not([hidden]) .editor-content') || viewport;
      list = Array.from(surface.querySelectorAll('h1,h2,h3,h4,h5,h6'));
      if (cacheable) headingCache.current.set(editor, { layout, doc: editor.state.doc, list });
    }
    if (!list.length) return;
    const top = viewport.getBoundingClientRect().top + 48;
    let index = 0;
    let end = list.length;
    while (index + 1 < end) {
      const mid = (index + end) >> 1;
      if (list[mid].getBoundingClientRect().top <= top) index = mid;
      else end = mid;
    }
    if (viewport.scrollTop > 0 && viewport.scrollHeight - viewport.scrollTop <= viewport.clientHeight + 1) index = list.length - 1;
    setCurrentHeading(index);
  }

  function changeContent(content) {
    const current = documentRef.current;
    const currentVault = vaultRef.current;
    if (!current || !currentVault || content === current.content) return;
    const next = { ...current, content, large: current.large || typeof content !== 'string', dirty: true };
    documentRef.current = next;
    setActiveDocument(next);
    setSaveState('pending');
    queueSave(currentVault.rootPath, current.relativePath, content, next.viewOverrides);
  }

  useEffect(() => {
    function dismiss(event) {
      if (!event.target.closest('.export-control')) setExportMenuOpen(false);
      if (!event.target.closest('.appearance-control')) setAppearanceOpen(false);
      if (!event.target.closest('.node-menu, .tree-more')) setNodeMenu(null);
      if (!event.target.closest('.slash-menu')) setSlashOpen(false);
    }
    window.addEventListener('pointerdown', dismiss);
    return () => window.removeEventListener('pointerdown', dismiss);
  }, []);

  useEffect(() => {
    document.title = activeDocument ? fileStem(activeDocument.relativePath) + ' - Inkspace' : 'Inkspace';
  }, [activeDocument?.relativePath]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => () => {
    window.clearTimeout(saveTimerRef.current);
  }, []);

  const handleCommand = useEffectEvent((command) => {
    if (document.querySelector('dialog[open]')) return;
    if (command === 'open-file') openFile();
    if (command === 'open-folder') openVault();
    if (command === 'new-note') openNameDialog('new-file', selectedFolder || parentPath(documentRef.current?.relativePath));
    if (command === 'new-folder') openNameDialog('new-folder', selectedFolder || parentPath(documentRef.current?.relativePath));
    if (command === 'save') saveCurrentDocument();
    if (command === 'save-as') saveDocumentAs();
    if (command === 'reveal-active-document') revealActiveDocument();
    if (command === 'export-markdown') exportActiveDocument('md');
    if (command === 'export-html') exportActiveDocument('html');
    if (command === 'export-pdf') exportActiveDocument('pdf');
    if (command === 'open-default-app-settings') openDefaultAppSettings();
  });
  useEffect(() => desktop?.onCommand?.(handleCommand), []);

  const openFromSystem = useEffectEvent((request) => {
    if (request.error) return setToast(launchError(request));
    return activateOpenedDocument(request);
  });
  useEffect(() => {
    if (!desktop?.onOpenDocument) return undefined;
    function enqueue(request) {
      openRequestChainRef.current = openRequestChainRef.current
        .catch(() => undefined)
        .then(() => openFromSystem(request));
      return openRequestChainRef.current;
    }
    if (launch) enqueue({ ...launch, initialRead: launch.takeRead() })
      .catch(error => setToast(fileErrorMessage(error)))
      .finally(() => setLaunching(false));
    return desktop.onOpenDocument(enqueue);
  }, [launch]);

  useEffect(() => {
    if (!desktop?.onRequestClose) return undefined;
    return desktop.onRequestClose(() => {
      void finishCloseRequest();
    });
  }, []);

  useEffect(() => {
    if (desktop?.signalReady) desktop.signalReady();
  }, []);

  function openFind(replace = false) {
    if (!activeDocument) return;
    const selection = window.getSelection();
    const selected = sourceMode ? source?.selectedText()
      : mode === 'live' && editor ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, '\n')
      : contentRef.current?.contains(selection?.anchorNode) ? selection.toString() : '';
    const seed = selected && selected.length <= 300 && !/[\r\n]/.test(selected) ? selected : '';
    if (replace && mode === 'preview') switchMode('edit');
    setFindRequest({ replace, seed });
    setSlashOpen(false);
    setAppearanceOpen(false);
    setExportMenuOpen(false);
    setNodeMenu(null);
  }

  useEffect(() => {
    function handleShortcut(event) {
      if (event.isComposing || document.querySelector('dialog[open]')) return;
      const combo = keyCombo(event);
      const action = Object.keys(shortcuts).find((name) => shortcuts[name] === combo);
      const rich = mode === 'live' && editor?.isFocused && activeDocument;
      if (!action && rich && [defaults.加粗, defaults.斜体, defaults.下划线].includes(combo)) {
        // Suppress Tiptap's old bindings after remapping a mark.
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        switch (action) {
          case '打开文件': return void openFile();
          case '打开文件夹': return void openVault();
          case '新建文档': return newNote();
          case '新建文件夹': return openNameDialog('new-folder', selectedFolder);
          case '命令面板': return setCommandOpen(true);
          case '设置': return setSettingsOpen(true);
          case '搜索文件':
            if (vault && !vault.singleFile) setSearchOpen(true);
            else if (recentSearch.current) recentSearch.current.select();
            else if (!vault) setToast('打开文档或文件夹后，可在这里搜索最近记录。');
            return;
          case '后退': return navigateHistory('back');
          case '前进': return navigateHistory('forward');
        }
        if (!activeDocument) return;
        switch (action) {
          case '切换标签':
          case '上一标签': {
            const current = tabs.findIndex((tab) => tab.path === activeDocument.relativePath);
            if (tabs.length > 1) openDocument(tabs[(current + (action === '上一标签' ? -1 : 1) + tabs.length) % tabs.length].path);
            return;
          }
          case '关闭标签': return void (vault.singleFile ? goHome() : closeTab(activeDocument.relativePath));
          case '保存': return void saveCurrentDocument();
          case '另存为': return void saveDocumentAs();
          case '导出 Markdown': return void exportActiveDocument('md');
          case '文内查找': return openFind();
          case '查找和替换': return openFind(true);
          case '专注写作': return setFocusMode((value) => !value);
          case '知识图谱': if (!vault.singleFile) setGraphOpen(true); return;
          case '插入双链': if (!vault.singleFile && mode !== 'preview') setWikiPicker(true); return;
          case '历史版本': return showHistory();
          case '插入图表': if (mode === 'live') openDiagram(); return;
          case '插入链接': if (rich) openLinkDialog(); return;
          case '加粗': if (rich) editor.chain().focus().toggleBold().run(); return;
          case '斜体': if (rich) editor.chain().focus().toggleItalic().run(); return;
          case '下划线': if (rich) editor.chain().focus().toggleUnderline().run(); return;
        }
      }
      if (event.key === 'Escape') {
        // The editor can consume Escape before Chromium dismisses the popover.
        const formats = document.querySelector('.format-extras:popover-open');
        if (formats) {
          event.preventDefault();
          event.stopPropagation();
          formats.hidePopover();
          return;
        }
        if (!findRequest && !nodeMenu && !slashOpen && !appearanceOpen && !exportMenuOpen) setFocusMode(false);
        setNodeMenu(null);
        setSlashOpen(false);
        setExportMenuOpen(false);
        setAppearanceOpen(false);
      }
    };
    window.addEventListener('keydown', handleShortcut, true);
    return () => window.removeEventListener('keydown', handleShortcut, true);
  });

  const watchStatus = useWorkspaceWatch(desktop, vault, tree, preferences.watchEnabled !== false, async (batch, alive) => {
    const current = vaultRef.current;
    if (!current) return;
    const note = documentRef.current?.relativePath;
    const paths = new Set(batch.paths);
    const affected = path => batch.unknown || paths.has(path) || batch.paths.some(dir => path.startsWith(dir + '/'));
    if (note && affected(note)) {
      const changed = await checkDisk(current);
      if (!alive()) return;
      // Our own atomic saves also generate rename events. No directory
      // rebuild is necessary when the acknowledged bytes still match.
      if (changed === false && !batch.unknown && paths.size === 1 && paths.has(note) && (current.singleFile || activePageNode)) return;
    }
    if (current.singleFile || !alive()) return;
    const folder = vaultRef.current;
    folder.cache.invalidate(affected);
    if (!batch.structure) return folder.catalog.notify();
    if (!batch.unknown && batch.paths.every(path => /\.(md|markdown)$/i.test(path))) {
      const parents = new Set(batch.paths.map(parentPath));
      if (await folder.catalog.refreshFiles(parents).catch(() => false)) return;
    }
    if (alive()) await refreshVault({ local: true, passive: true });
  });

  async function checkDisk(folder) {
    const disk = diskRef.current;
    const note = documentRef.current?.relativePath;
    if (!folder || !disk || !note) return;
    await saveChainRef.current;
    if (disk !== diskRef.current || note !== documentRef.current?.relativePath) return;
    const revision = disk.revision;
    const latest = await desktop.probeDocument(folder.rootPath, note, revision).catch(() => null);
    const current = documentRef.current;
    if (disk !== diskRef.current || current?.relativePath !== note || revision !== disk.revision) return;
    if (latest?.revision === disk.revision) {
      if (disk.conflict) {
        disk.conflict = disk.prompted = false;
        setConflict(null);
        setRevisionView(null);
        setSaveState(current.dirty ? 'pending' : 'saved');
        if (current.dirty) queueSave(folder.rootPath, note, current.content, current.viewOverrides);
      }
      return false;
    }
    const first = !disk.conflict;
    disk.conflict = true;
    clearTimeout(saveTimerRef.current);
    setConflict({ disk: latest?.content });
    setSaveState('conflict');
    if (first && current.dirty && !document.querySelector('dialog[open]')) {
      disk.prompted = true;
      setRevisionView('conflict');
    }
    return true;
  }

  async function refreshFromDisk() {
    const folder = vaultRef.current;
    await checkDisk(folder);
    if (folder === vaultRef.current) await refreshVault();
  }

  function queueSave(rootPath, relativePath, content, viewOverrides = {}) {
    window.clearTimeout(saveTimerRef.current);
    if (diskRef.current?.conflict) {
      setSaveState('conflict');
      if (!diskRef.current.prompted) {
        diskRef.current.prompted = true;
        setRevisionView('conflict');
      }
      return;
    }
    saveTimerRef.current = window.setTimeout(() => persistDocument(rootPath, relativePath, content, viewOverrides), 650);
  }

  async function persistDocument(rootPath, relativePath, content, viewOverrides = {}) {
    if (!desktop?.writeDocument) return false;
    const disk = diskRef.current;
    const operation = saveChainRef.current.then(async () => {
      if (!disk || disk !== diskRef.current) return false;
      if (disk.conflict) {
        setRevisionView('conflict');
        return false;
      }
      try {
        setSaveState('saving');
        const nextText = writeDocumentView(content, viewOverrides, disk);
        const payload = savePayload(disk.content, nextText);
        const result = await desktop.writeDocument(rootPath, relativePath, payload, disk.revision);
        if (result.conflict) {
          disk.conflict = disk.prompted = true;
          window.clearTimeout(saveTimerRef.current);
          const latest = await desktop.readDocument(rootPath, relativePath).catch(() => null);
          setConflict({ disk: latest?.content });
          setRevisionView('conflict');
          setSaveState('conflict');
          return false;
        }
        if (result.backupIssue || result.historyIssue) setToast(result.backupIssue || result.historyIssue);
        if (vaultRef.current?.rootPath === rootPath) {
          vaultRef.current.cache?.remember(relativePath, nextText);
          updateLinks.current?.(relativePath, String(content));
        }
        disk.content = nextText;
        disk.revision = result.revision;
        const current = documentRef.current;
        if (vaultRef.current?.rootPath === rootPath && current?.relativePath === relativePath && current.content === content && JSON.stringify(current.viewOverrides || {}) === JSON.stringify(normalizeViewOverrides(viewOverrides))) {
          const saved = { ...current, dirty: false, modifiedAt: result.modifiedAt, size: result.size,
            savedBytes: result.incremental ? result.written : undefined };
          documentRef.current = saved;
          setActiveDocument(saved);
          setSaveState('saved');
        }
        return true;
      } catch {
        setSaveState('error');
        setToast('保存失败，编辑内容仍在。请尝试另存为。');
        return false;
      }
    });
    saveChainRef.current = operation.catch(() => false);
    return operation;
  }

  async function saveCurrentDocument() {
    const current = documentRef.current;
    const currentVault = vaultRef.current;
    if (!current || !currentVault || !current.dirty) return true;
    window.clearTimeout(saveTimerRef.current);
    return persistDocument(currentVault.rootPath, current.relativePath, current.content, current.viewOverrides);
  }

  async function flushPendingDocument() {
    while (documentRef.current?.dirty) {
      if (!(await saveCurrentDocument())) return false;
    }
    return true;
  }

  // Local mutations retain cached reads of untouched notes. A user refresh
  // explicitly invalidates them so external edits are picked up as well.
  async function refreshVault({ local = false, include, remap, passive = false } = {}) {
    const current = vaultRef.current;
    if (!current || current.singleFile) return;
    try {
      const info = await desktop.listVault(current.rootPath);
      if (vaultRef.current !== current) return;
      const next = workspace(info, desktop, local ? current.cache : undefined, current.session);
      refreshRef.current?.dispose();
      refreshRef.current = next.catalog;
      const known = current.catalog.loaded();
      if (include) for (const ancestor of expandAncestors(include)) known.add(ancestor);
      await next.catalog.restore(remap ? new Set([...known].map(remap)) : known);
      if (vaultRef.current !== current || refreshRef.current !== next.catalog) { next.catalog.dispose(); return; }
      refreshRef.current = null;
      current.catalog.dispose();
      if (!local) current.cache.clear();
      vaultRef.current = next;
      setVault(next);
      if (!passive) setIssue(null);
      setNodeMenu(null);
    } catch (error) {
      setToast(fileErrorMessage(error));
    }
  }

  function resetWorkspace(next) {
    refreshRef.current?.dispose();
    refreshRef.current = null;
    vaultRef.current?.catalog?.dispose();
    vaultRef.current?.cache?.clear();
    setIndexRequested(false);
    setIndexPaused(false);
    setIssue(null);
    setToast('');
    pendingHeading.current = null;
    linkSelectionRef.current = null;
    positions.current.clear();
    setSource(null);
    setSourceSelection('');
    pendingPosition.current = null;
    setTabs([]);
    setNavigation(emptyNavigation);
    setPageChoices(null);
    setGraphOpen(false);
    setWikiPicker(false);
    diskRef.current = null;
    setConflict(null);
    setRevisionView(null);
    setImageSizing(null);
    setDiagramDraft(null);
    vaultRef.current = next;
    setVault(next);
    setSearchQuery('');
    setExpandedFolders(new Set(['']));
    setSelectedFolder('');
    setNodeMenu(null);
    setNameDialog(null);
    setFormulaDialog(null);
    setTableDialog(null);
    setFocusMode(false);
    setSearchOpen(false);
    setLinkDraft(null);
    setSlashOpen(false);
    setCurrentHeading(0);
    documentRef.current = null;
    setActiveDocument(null);
    setSaveState('idle');
  }

  // After a large session, let Chromium drop unused decoded resources once
  // the replacement page is painted. Cancel if the user immediately reopens.
  const trimClosed = useRef(null);
  useEffect(() => {
    const schedule = trimClosed.current;
    if (!schedule) return;
    trimClosed.current = null;
    const session = activeDocument?.session;
    return schedule(() => {
      if (documentRef.current?.session !== session || openingRef.current) return;
      desktop.releasePageCache();
    });
  }, [vault, activeDocument?.session]);

  async function goHome() {
    if (!(await flushPendingDocument())) return;
    requestRef.current++;
    const pane = contentRef.current;
    if (usedLocalImages()) trimClosed.current = releaseAfterImages;
    else if (vault?.catalog || large || pane?.querySelector('img')) trimClosed.current = releaseWhenIdle;
    resetWorkspace(null);
  }

  async function openVault(recent) {
    if (openingRef.current) return;
    openingRef.current = true;
    try {
      prepareDocumentFont();
      const info = typeof recent === 'string' ? await desktop.openRecentVault(recent) : await desktop.selectVault();
      if (!info) return;
      const next = workspace(info, desktop);
      // Only follow the first branch when the root has no note of its own.
      let branch = next.tree;
      while (!branch.children.some(item => item.kind === 'file') && branch.children.length) {
        const path = branch.children[0].directory;
        try { await next.catalog.expand(path); }
        catch (error) { setToast(fileErrorMessage(error)); break; }
        branch = findTreeNode(next.tree, path);
      }
      setPreferences((prev) => ({
        ...prev,
        recentVaults: [next.rootPath, ...prev.recentVaults.filter((item) => item !== next.rootPath)].slice(0, 8),
      }));
      const first = findFirstFile(next.tree);
      if (first) await openDocument(first.relativePath, next, { entering: true });
      else if (await flushPendingDocument()) {
        requestRef.current++;
        resetWorkspace(next);
      }
    } catch (error) {
      setToast(fileErrorMessage(error));
    } finally {
      openingRef.current = false;
    }
  }

  function navigateHistory(direction) {
    const path = navigation[direction].at(-1);
    if (path) void openDocument(path, vaultRef.current, { direction });
  }

  async function openDocument(relativePath, sourceVault = vaultRef.current, { savedCopy, searchTerm, direction, initialRead, entering } = {}) {
    if (!sourceVault) return false;
    const request = ++requestRef.current;
    const inWorkspace = sourceVault === vaultRef.current;
    if (savedCopy && savedCopy !== documentRef.current) return false;
    if (!savedCopy && !(await flushPendingDocument())) return false;
    if (request !== requestRef.current) return false;
    const previous = documentRef.current;
    // A directory refresh replaces the catalog (and sometimes its cache),
    // but navigation still belongs to this session until the user leaves.
    const stillCurrent = () => request === requestRef.current && documentRef.current === previous &&
      (!inWorkspace || sourceVault === vaultRef.current || (sourceVault.session && sourceVault.session === vaultRef.current?.session));
    let reading = true;
    try {
      // A switch from a live note must read after flushing pending edits.
      const [payload] = await Promise.all([
        (!previous && initialRead) || desktop.readDocument(sourceVault.rootPath, relativePath),
        loadEditor(),
      ]);
      reading = false;
      // Keep the old document paired with its own folder until the read succeeds.
      if (!stillCurrent()) return false;
      if (previous && usedLocalImages()) trimClosed.current = releaseAfterImages;
      if (inWorkspace) {
        sourceVault = vaultRef.current;
        captureRef.current?.();
      } else resetWorkspace(sourceVault);
      pendingPosition.current = searchTerm ? null : positions.current.get(relativePath);
      if (searchTerm) {
        nextFind.current = { seed: searchTerm, replace: false };
      }
      if (!sourceVault.singleFile) {
        setNavigation((history) => visitDocument(history, relativePath, direction));
        setTabs((list) => list.some((tab) => tab.path === relativePath)
          ? list : [...list, { path: relativePath, pinned: false }]);
      }
      clearDiagrams();
      clearImages();
      setConflict(null);
      setRevisionView(null);
      setImageSizing(null);
      setDiagramDraft(null);
      sourceVault.cache?.remember(relativePath, payload.content);
      setIssue(old => old?.path === relativePath ? null : old);
      const parsed = readDocumentView(payload.content);
      diskRef.current = { revision: payload.revision, content: payload.content, bom: parsed.bom, eol: parsed.eol };
      const large = isLargeNote(parsed.content, payload.size);
      setMode(large || searchTerm ? 'edit' : preferredMode.current);
      const next = { session: request, large, relativePath, ...parsed, modifiedAt: payload.modifiedAt, size: payload.size, dirty: false };
      documentRef.current = next;
      setActiveDocument(next);
      setExpandedFolders((previous) => new Set([...previous, ...expandAncestors(relativePath)]));
      setSelectedFolder(parentPath(relativePath));
      setSaveState('saved');
      // Update the shortcut in the same render. Preference I/O is independent
      // of editing, and only a successfully opened standalone file is recorded.
      const file = sourceVault.filePath;
      if (sourceVault.singleFile && file) {
        setPreferences(prev => prev.recentFiles[0] === file ? prev : {
          ...prev, recentFiles: [file, ...prev.recentFiles.filter(item => item !== file)].slice(0, 8),
        });
        desktop.rememberDocument(file).catch(() => setToast('最近文件记录未能保存。'));
      }
      setNodeMenu(null);
      setSlashOpen(false);
      setCurrentHeading(0);
      return true;
    } catch (error) {
      // Only a failed initial read can enter a workspace without a document.
      // A failed save or a new keystroke must leave the original draft intact.
      if (!stillCurrent()) return false;
      if (reading && !sourceVault.singleFile && (entering || inWorkspace)) {
        if (entering) {
          resetWorkspace(sourceVault);
          setExpandedFolders(expandAncestors(relativePath));
        }
        setIssue({ path: relativePath, message: fileErrorMessage(error) });
      }
      if (direction && /\bENOENT\b/.test(error.message)) {
        setNavigation((history) => remapNavigation(history, (path) => path === relativePath ? null : path));
        setToast('找不到该文档，已从浏览记录中移除。');
        return false;
      }
      if (!entering) setToast(relativePath.split('/').pop() + ' · ' + fileErrorMessage(error));
      return false;
    }
  }

  function pinTab(path) {
    setTabs(list => list.map(item => item.path === path ? { ...item, pinned: !item.pinned } : item)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned)));
  }

  async function closeTab(path) {
    const remaining = tabs.filter((tab) => tab.path !== path);
    if (path === activeDocument?.relativePath) {
      const index = tabs.findIndex((tab) => tab.path === path);
      const next = remaining[index] || remaining.at(-1);
      if (next) {
        if (!(await openDocument(next.path))) return;
      } else {
        if (!(await flushPendingDocument())) return;
        captureRef.current();
        requestRef.current++;
        documentRef.current = null;
        diskRef.current = null;
        setNavigation((history) => visitDocument(history, null));
        setFocusMode(false);
        setActiveDocument(null);
      }
    }
    if (path === activeDocument?.relativePath && large) {
      vault?.cache?.releaseText(path);
      trimClosed.current = releaseWhenIdle;
    }
    setTabs((list) => list.filter((tab) => tab.path !== path));
  }

  function navigatePage(path) {
    setGraphOpen(false);
    if (path !== activeDocument?.relativePath) void openDocument(path);
  }

  function handleUnresolved({ target, wiki, ambiguous }) {
    if (ambiguous && wiki) return openLinkedPage(target);
    if (!wiki || target.includes('/') || nameError(target, false)) {
      return setToast('找不到页面「' + target + '」，请检查路径或刷新文件夹。');
    }
    setNameDialog({ type: 'new-file', folderPath: '', node: null, value: target });
  }

  function insertWiki(path) {
    const name = fileStem(path);
    const duplicate = pageCandidates(vault.tree, name).length > 1;
    const target = path.includes('/') ? path.replace(/\.(md|markdown)$/i, '') : duplicate ? '/' + name : name;
    const raw = '[[' + target + (name === target ? '' : '|' + name) + ']]';
    if (sourceMode) source?.insert(raw);
    else if (mode === 'live') editor.chain().focus().insertContent({ type: 'markdownLiteral', attrs: { raw } }).run();
  }

  async function openLinkedPage(value, relative = false) {
    if (vault.catalog) {
      await vault.catalog.all();
      if (vaultRef.current !== vault || documentRef.current?.session !== activeDocument?.session) return;
    }
    if (relative) {
      const target = markdownTarget(activeDocument.relativePath, value);
      if (!target) return;
      const file = flattenFiles(vault.tree).find((item) => item.relativePath === target);
      if (file) return navigatePage(file.relativePath);
      return setToast('找不到文档，请检查相对路径。');
    }
    const matches = pageCandidates(vault.tree, value);
    if (matches.length === 1) {
      if (matches[0].relativePath !== activeDocument.relativePath) openDocument(matches[0].relativePath);
      else contentRef.current.querySelector('.markdown-preview')?.scrollIntoView({ block: 'start' });
    } else if (matches.length) setPageChoices(matches);
    else setToast(vault.singleFile ? '请先打开文件夹，再跳转到其他页面。' : '找不到页面「' + value + '」');
  }

  async function activateOpenedDocument(request) {
    if (!request?.vault?.rootPath || !request.relativePath) return false;
    return openDocument(request.relativePath, request.vault, { initialRead: request.initialRead });
  }

  async function forgetRecent(value, kind) {
    try {
      await desktop.forgetRecent(value, kind);
      const key = kind === 'file' ? 'recentFiles' : 'recentVaults';
      setPreferences(prev => ({ ...prev, [key]: prev[key].filter(item => item !== value) }));
    } catch {
      setToast('无法移除最近记录，请重试。');
    }
  }

  async function openFile(create = false, recent) {
    if (!desktop?.selectDocument) return;
    if (openingRef.current) return;
    openingRef.current = true;
    try {
      prepareDocumentFont();
      const request = recent ? await desktop.openRecentFile(recent)
        : create === true ? await desktop.newDocument() : await desktop.selectDocument(!vaultRef.current);
      if (!request) return;
      await activateOpenedDocument(request);
    } catch (error) {
      setToast(recent && /\bENOENT\b/.test(error.message)
        ? '找不到此文档，可能已移动。可移除记录或重新选择文件。' : fileErrorMessage(error));
    } finally {
      openingRef.current = false;
    }
  }

  function toggleFolder(relativePath, retry) {
    if (searchQuery.trim()) return;
    if (retry || !expandedFolders.has(relativePath)) {
      void vault.catalog.expand(relativePath).catch(error => {
        if (vaultRef.current === vault) setToast(fileErrorMessage(error));
      });
    }
    setExpandedFolders((previous) => {
      const next = new Set(previous);
      if (!retry && next.has(relativePath)) next.delete(relativePath);
      else next.add(relativePath);
      return next;
    });
    setSelectedFolder(relativePath);
  }

  function openNameDialog(type, folderPath = '', node = null) {
    if (!vaultRef.current || vaultRef.current.singleFile) {
      if (type === 'new-file') openFile(true);
      else openVault();
      return;
    }
    setNodeMenu(null);
    setNameDialog({ type, folderPath: folderPath || '', node, value: type === 'rename' ? (node.kind === 'file' ? fileStem(node.name) : node.name) : '' });
  }

  async function submitNameDialog(value, template) {
    const dialog = nameDialog;
    const currentVault = vaultRef.current;
    if (!dialog || !currentVault) return;
    const trimmed = value.trim();
    if (!trimmed) return;

    if (dialog.type === 'new-file' || dialog.type === 'new-subpage') {
      if (!(await flushPendingDocument())) throw new Error('保存失败，请先将文档另存为。');
      const result = await desktop.createDocument(currentVault.rootPath, dialog.folderPath, trimmed, dialog.node?.relativePath, template);
      await refreshVault({ local: true, include: result.relativePath });
      setExpandedFolders((previous) => new Set([...previous, ...expandAncestors(result.relativePath)]));
      await openDocument(result.relativePath);
      setToast(dialog.type === 'new-subpage' ? '已新建子页面' : '已新建文档');
    }
    if (dialog.type === 'new-folder') {
      const result = await desktop.createFolder(currentVault.rootPath, dialog.folderPath, trimmed);
      await refreshVault({ local: true, include: result.relativePath });
      setExpandedFolders((previous) => new Set([...previous, dialog.folderPath, result.relativePath]));
      setSelectedFolder(result.relativePath);
      setToast('已新建文件夹');
    }
    if (dialog.type === 'rename') {
      await renameNodeOnDisk(dialog.node, trimmed);
    }
    setNameDialog(null);
  }

  async function renameNodeOnDisk(node, value) {
    const currentVault = vaultRef.current;
    if (!currentVault || !node || !desktop?.renameNode) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    if (!(await flushPendingDocument())) throw new Error('保存失败，请先将文档另存为。');
    const requestedName = node.kind === 'file' ? normalizeName(trimmed, pathExtension(node.relativePath)) : trimmed;
    if (requestedName === node.name) return;
    const result = await desktop.renameNode(currentVault.rootPath, node.relativePath, requestedName);
    const current = documentRef.current;
    const before = node.kind === 'file' ? pageChildrenPath(node.relativePath) : node.relativePath;
    const after = node.kind === 'file' ? pageChildrenPath(result.relativePath) : result.relativePath;
    const renamed = (path) => path === node.relativePath ? result.relativePath
      : path.startsWith(before + '/') ? after + path.slice(before.length) : path;
    positions.current = new Map([...positions.current].map(([path, pos]) => [renamed(path), pos]));
    setNavigation((history) => remapNavigation(history, renamed));
    setTabs((list) => list.map((tab) => ({ ...tab, path: renamed(tab.path) })));
    if (current?.relativePath === node.relativePath || current?.relativePath.startsWith(before + '/')) {
      const relativePath = current.relativePath === node.relativePath
        ? result.relativePath : after + current.relativePath.slice(before.length);
      const next = { ...current, relativePath };
      documentRef.current = next;
      setActiveDocument(next);
      setSelectedFolder(parentPath(relativePath));
      setExpandedFolders((prev) => new Set([...prev, ...expandAncestors(relativePath)]));
    } else if (selectedFolder === before || selectedFolder.startsWith(before + '/')) {
      setSelectedFolder(after + selectedFolder.slice(before.length));
    }
    currentVault.cache.invalidate(path => renamed(path) !== path);
    setExpandedFolders(prev => new Set([...prev].map(renamed)));
    await refreshVault({ local: true, remap: renamed });
    setToast(result.historyIssue || '已重命名');
  }

  function requestRename(node) {
    openNameDialog('rename', parentPath(node.relativePath), node);
  }

  function requestDelete(node) {
    setNodeMenu(null);
    setNameDialog({ type: 'delete', node });
  }

  async function confirmDelete() {
    const dialog = nameDialog;
    const currentVault = vaultRef.current;
    if (!dialog || !currentVault) return;
    if (!(await flushPendingDocument())) throw new Error('保存失败，请先将文档另存为。');
    const result = await desktop.deleteNode(currentVault.rootPath, dialog.node.relativePath);
    const current = documentRef.current;
    const nestedPath = dialog.node.kind === 'file' ? pageChildrenPath(dialog.node.relativePath) : dialog.node.relativePath;
    const removed = (path) => path === dialog.node.relativePath || path.startsWith(nestedPath + '/');
    setNavigation((history) => remapNavigation(history, (path) => removed(path) ? null : path));
    setTabs((list) => list.filter((tab) => !removed(tab.path)));
    for (const path of positions.current.keys()) if (removed(path)) positions.current.delete(path);
    if (selectedFolder === nestedPath || selectedFolder.startsWith(nestedPath + '/')) setSelectedFolder('');
    if (current && (current.relativePath === dialog.node.relativePath || current.relativePath.startsWith(nestedPath + '/'))) {
      documentRef.current = null;
      setActiveDocument(null);
      setFocusMode(false);
      setSelectedFolder('');
    }
    currentVault.cache.invalidate(removed);
    await refreshVault({ local: true });
    setNameDialog(null);
    setToast(result.historyIssue || '已移至回收站');
  }

  async function exportActiveDocument(format = 'md') {
    const current = documentRef.current;
    if (!current || !desktop?.exportDocument) return;
    try {
      const label = { md: 'Markdown', html: 'HTML', pdf: 'PDF' }[format] || 'document';
      let html = '';
      const folder = vaultRef.current;
      if (format !== 'md') {
        const ensureCurrent = () => {
          if (documentRef.current?.session !== current.session) throw new Error('文档已切换，已取消导出。');
        };
        const { renderMarkdown } = await import('./markdown');
        ensureCurrent();
        const container = document.createElement('article');
        container.innerHTML = renderMarkdown(String(current.content));
        if (!folder.singleFile) await fillImages(container, folder.rootPath, current.relativePath);
        ensureCurrent();
        await fillDiagrams(container);
        ensureCurrent();
        html = container.innerHTML;
      }
      const destination = await desktop.exportDocument({
        format,
        name: current.relativePath.split('/').pop(),
        title: fileStem(current.relativePath),
        markdown: writeDocumentView(current.content, current.viewOverrides, current),
        html,
      });
      if (destination) setToast(`已导出 ${label}`);
    } catch (error) {
      setToast(error.message || '无法导出此文档。');
    } finally {
      setExportMenuOpen(false);
    }
  }

  async function showHistory() {
    if (diskRef.current?.conflict) return setRevisionView('conflict');
    if (await flushPendingDocument()) setRevisionView('history');
  }

  async function backupNow() {
    const session = documentRef.current?.session;
    if (!(await flushPendingDocument()) || session !== documentRef.current?.session || !session) {
      throw new Error('请先处理保存冲突，再备份文档。');
    }
    return desktop.createBackup(vaultRef.current.rootPath, documentRef.current.relativePath, diskRef.current.revision);
  }

  async function saveRevisionCopy(contents) {
    const current = documentRef.current;
    const folder = vaultRef.current;
    if (!diskRef.current.conflict && !(await flushPendingDocument())) return;
    const copy = await desktop.saveDocumentAs(folder.rootPath, current.relativePath, contents, true);
    if (!copy) return;
    if (diskRef.current.conflict && current === documentRef.current) {
      const opened = await openDocument(copy.relativePath, copy.vault, { savedCopy: current });
      if (!opened) throw new Error('副本已写入，未能打开。');
    } else {
      setRevisionView(null);
      await refreshVault();
    }
    setToast('已另存副本 · ' + copy.relativePath);
    return true;
  }

  async function reloadFromDisk() {
    const current = documentRef.current;
    if (!(await openDocument(current.relativePath, vaultRef.current, { savedCopy: current }))) {
      throw new Error('读取失败，已保留当前草稿。');
    }
  }

  async function saveDocumentAs() {
    if (saveAsActiveRef.current || !desktop?.saveDocumentAs) return;
    saveAsActiveRef.current = true;

    try {
      // A copy is also a way to recover edits when normal saving has failed.
      if (!diskRef.current?.conflict) await flushPendingDocument();
      if (diskRef.current?.conflict) {
        setRevisionView('conflict');
        return;
      }
      const current = documentRef.current;
      const currentVault = vaultRef.current;
      if (!current || !currentVault) return;
      setSaveState('saving');
      const request = await desktop.saveDocumentAs(
        currentVault.rootPath,
        current.relativePath,
        writeDocumentView(current.content, current.viewOverrides, current),
      );
      if (!request) {
        setSaveState(current.dirty ? 'error' : 'saved');
        return;
      }
      if (documentRef.current === current) {
        const opened = await openDocument(request.relativePath, request.vault, { savedCopy: current });
        if (opened) setToast('已另存为新文件');
        else setSaveState(current.dirty ? 'error' : 'saved');
      }
    } catch (error) {
      setSaveState(documentRef.current?.dirty ? 'error' : 'saved');
      setToast(error.message || '无法另存为该文件。');
    } finally {
      saveAsActiveRef.current = false;
    }
  }

  async function revealActiveDocument() {
    const current = documentRef.current;
    const currentVault = vaultRef.current;
    if (!current || !currentVault || !desktop?.reveal) return;
    try {
      await desktop.reveal(currentVault.rootPath, current.relativePath);
    } catch (error) {
      setToast(error.message || '无法在资源管理器中显示该文件。');
    }
  }

  async function openDefaultAppSettings() {
    if (!desktop?.openDefaultAppSettings) return;
    try {
      await desktop.openDefaultAppSettings();
      setToast('请在 Windows 设置中将 Inkspace 设为 .md 的默认应用。');
    } catch (error) {
      setToast(error.message || '无法打开 Windows 默认应用设置。');
    }
  }

  async function finishCloseRequest() {
    if (closingRef.current) return;
    closingRef.current = true;
    const saved = await flushPendingDocument();
    if (saved) {
      await desktop?.completeClose?.();
      return;
    }
    closingRef.current = false;
    setToast('保存失败，窗口未关闭。请修正后再试。');
  }

  async function revealNode(node) {
    if (!vaultRef.current) return;
    try {
      await desktop.reveal(vaultRef.current.rootPath, node.relativePath);
    } catch (error) {
      setToast(error.message || '无法显示此项目。');
    }
    setNodeMenu(null);
  }

  function updatePreferences(changes) {
    setPreferences((previous) => ({ ...previous, ...changes }));
    desktop?.savePreferences(changes).catch((error) => setToast(error.message || '无法保存设置。'));
  }

  function updateDocumentView(changes) {
    const current = documentRef.current;
    const currentVault = vaultRef.current;
    if (!current || !currentVault) return;
    const overrides = { ...(current.viewOverrides || {}) };
    for (const [key, value] of Object.entries(changes)) {
      if (preferences[key] === value) delete overrides[key];
      else overrides[key] = value;
    }
    const viewOverrides = normalizeViewOverrides(overrides);
    if (JSON.stringify(current.viewOverrides || {}) === JSON.stringify(viewOverrides)) return;
    const next = { ...current, viewOverrides, dirty: true };
    documentRef.current = next;
    setActiveDocument(next);
    setSaveState('pending');
    queueSave(currentVault.rootPath, next.relativePath, next.content, next.viewOverrides);
  }

  function openDiagram(slash = false) {
    if (!editor || editor.isDestroyed || mode !== 'live') return;
    if (editor.isActive('table')) return setToast('请在表格外插入图表。');
    setSlashOpen(false);
    const { $from, from, to } = editor.state.selection;
    const block = currentCodeBlock(editor);
    if (block) {
      const pos = $from.parent === block ? $from.before() : from;
      const end = pos + block.nodeSize;
      if (editorRuntime.languageName(block.attrs.language) === 'mermaid') {
        setDiagramDraft({ from: pos, to: end, text: block.textContent });
      } else setDiagramDraft({ from: end, to: end });
    } else setDiagramDraft({ from: slash ? from - slashQuery.length - 1 : from, to });
  }

  function applyDiagram(text) {
    const { from, to } = diagramDraft;
    setDiagramDraft(null);
    const attrs = diagramDraft.text != null ? editor.state.doc.nodeAt(from)?.attrs : { language: 'mermaid' };
    editor.chain().focus().insertContentAt({ from, to }, {
      type: 'codeBlock', attrs, content: [{ type: 'text', text }],
    }).run();
  }

  function runSlashCommand(command) {
    if (command.id === 'mermaid') return openDiagram(true);
    if (!editor) return;
    if (command.id === 'table') {
      setSlashOpen(false);
      setTableDialog('slash');
      return;
    }
    if (command.id === 'math') {
      setSlashOpen(false);
      setFormulaDialog({ type: 'blockMath', slash: true });
      return;
    }
    const selection = editor.state.selection;
    const before = selection.$from.parent.textContent.slice(0, selection.$from.parentOffset);
    const slash = /\/[a-zA-Z]*$/.exec(before);
    if (slash) {
      editor.chain().focus().deleteRange({ from: selection.from - slash[0].length, to: selection.from }).run();
    }
    const chain = editor.chain().focus();
    if (command.id === 'text') chain.setParagraph().run();
    if (command.id === 'heading') chain.setNode('heading', { level: 2 }).run();
    if (command.id === 'bullets') chain.toggleBulletList().run();
    if (command.id === 'numbered') chain.toggleOrderedList().run();
    if (command.id === 'tasks') chain.toggleTaskList().run();
    if (command.id === 'quote') chain.toggleBlockquote().run();
    if (command.id === 'code') chain.toggleCodeBlock().run();
    if (command.id === 'inline-code') chain.toggleCode().run();
    if (command.id === 'rule') chain.setHorizontalRule().run();
    setSlashOpen(false);
  }

  async function copyActiveCodeBlock() {
    if (!editor || !editor.isActive('codeBlock')) return;
    const codeBlock = currentCodeBlock(editor);
    if (!codeBlock) return;
    const text = codeBlock.textContent;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const fallback = document.createElement('textarea');
        fallback.value = text;
        fallback.setAttribute('readonly', '');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        document.body.appendChild(fallback);
        fallback.select();
        document.execCommand('copy');
        fallback.remove();
      }
      setToast('代码已复制');
    } catch {
      setToast('复制失败，请使用 Ctrl/Cmd+C');
    }
  }

  function applyTable(rows, cols) {
    const chain = editor.chain().focus();
    if (tableDialog === 'delete') chain.deleteTable().run();
    else {
      if (tableDialog === 'slash') {
        const { from } = editor.state.selection;
        chain.deleteRange({ from: from - slashQuery.length - 1, to: from });
      }
      chain.insertTable({ rows, cols, withHeaderRow: true }).run();
    }
    setTableDialog(null);
  }

  function applyFormula(formula, type) {
    const { pos, slash } = formulaDialog;
    const chain = editor.chain().focus().setMeta('formulaEdit', true);
    if (slash) {
      const { from } = editor.state.selection;
      chain.deleteRange({ from: from - slashQuery.length - 1, to: from });
    }
    if (pos == null) chain.insertContent({ type, attrs: { formula } }).run();
    else chain.setNodeSelection(pos).updateAttributes(type, { formula }).run();
    setFormulaDialog(null);
  }

  function resizeImage(width) {
    const { pos, node } = imageSizing;
    setImageSizing(null);
    if (!editor || editor.isDestroyed || editor.state.doc.nodeAt(pos) !== node) return;
    const { state, view } = editor;
    const location = state.doc.resolve(pos);
    let inTable = false;
    for (let i = location.depth; i > 0; i--) if (location.node(i).type.name === 'table') inTable = true;
    let raw;
    try { raw = sizedReference(node.attrs.raw, width, inTable); }
    catch (error) { setToast(error.message); return; }
    view.dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, width, raw }));
    view.focus();
  }

  function receiveImage(event) {
    const transfer = event.clipboardData ?? event.dataTransfer;
    const image = [...(transfer?.files ?? [])].find((file) => file.type.startsWith('image/'));
    if (!editor || !image) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.type === 'drop' ? editor.view.posAtCoords({ left: event.clientX, top: event.clientY }) : null;
    void insertImage(image, target?.pos);
  }

  async function insertImage(file, position) {
    const current = documentRef.current;
    const folder = vaultRef.current;
    if (!current || !folder || !editor || editor.isDestroyed) return;
    if (folder.singleFile) {
      setToast('请通过「打开文件夹」管理图片附件。');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setToast('图片不能超过 6 MB。');
      return;
    }
    const before = editor.state.doc;
    const { from, to } = editor.state.selection;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const href = await desktop.storeImage(folder.rootPath, current.relativePath, bytes);
      if (current.session !== documentRef.current?.session || editor.isDestroyed || editor.state.doc !== before) {
        setToast('文档已变化，图片已存放在 ' + href);
        return;
      }
      const alt = file.name.replace(/\.\w+$/, '').replace(/[\[\]\\\r\n]/g, '').slice(0, 100) || '图片';
      const raw = '![' + alt + '](' + href + ')';
      editor.chain().focus().insertContentAt(position ?? { from, to }, {
        type: 'imageReference', attrs: { raw, alt, href },
      }).run();
    } catch (error) {
      setToast(error.message || '无法插入图片。');
    }
  }

  function openLinkDialog() {
    if (!editor) return;
    if (editor.state.selection.empty && editor.isActive('link')) editor.commands.extendMarkRange('link');
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, ' ');
    const previousCharacter = from > 0 ? editor.state.doc.textBetween(from - 1, from, '') : '';
    linkSelectionRef.current = {
      from,
      to,
      needsLeadingSpace: from === to && Boolean(previousCharacter) && !/\s/.test(previousCharacter),
    };
    setLinkDraft({ url: editor.getAttributes('link').href || '', text: selectedText });
  }

  function insertLink(href, label) {
    if (!editor) return;
    const selection = linkSelectionRef.current;
    const text = label || href;
    const linkNode = { type: 'text', text, marks: [{ type: 'link', attrs: { href } }] };
    const chain = editor.chain().focus();
    if (selection && selection.from !== selection.to) {
      chain.insertContentAt({ from: selection.from, to: selection.to }, linkNode).run();
    } else {
      const content = selection?.needsLeadingSpace ? [{ type: 'text', text: ' ' }, linkNode] : linkNode;
      chain.insertContent(content).run();
    }
    setLinkDraft(null);
    linkSelectionRef.current = null;
  }

  function removeLink() {
    if (!editor) return;
    const selection = linkSelectionRef.current;
    const chain = editor.chain().focus();
    if (selection) chain.setTextSelection({ from: selection.from, to: selection.to });
    chain.unsetLink().run();
    setLinkDraft(null);
    linkSelectionRef.current = null;
  }

  function resolveHeading() {
    const request = pendingHeading.current;
    if (outdated || !request) return;
    pendingHeading.current = null;
    if (request.session !== activeDocument?.session || request.mode !== mode) return;
    const index = headings[request.index]?.text === request.text ? request.index :
      headings.findIndex((item) => item.text === request.text);
    if (index >= 0) focusHeading(index);
  }
  useLayoutEffect(resolveHeading, [headings, outdated, activeDocument?.session, mode]);

  function focusHeading(index) {
    pendingPosition.current = null;
    if ((outdated && sourceMode) || contentRef.current?.querySelector('.markdown-preview[aria-busy="true"]')) {
      pendingHeading.current = { index, text: headings[index].text, session: activeDocument.session, mode };
      return;
    }
    const root = contentRef.current;
    if (!root) return;
    // An explicit jump has exact positions in both panes. Ignore the proportional scroll handler for this frame.
    jumpingToHeading.current = true;
    requestAnimationFrame(() => { jumpingToHeading.current = false; });
    const container = root.querySelector(previewEnabled ? '.markdown-preview' : '.editor-content');
    const pages = pageController(container);
    const target = pages ? pages.heading(index, true) : container?.querySelectorAll('h1,h2,h3,h4,h5,h6')[index];
    if (target) target.scrollIntoView({ block: 'start' });
    if (sourceMode) source?.select(headings[index].offset);
    setCurrentHeading(index);
  }

  const liveSelection = mode === 'live' && editor && !editor.isDestroyed && !editor.state.selection.empty
    ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ') : '';
  const selectionText = sourceMode ? sourceSelection : liveSelection;
  const selectedWords = useMemo(() => countWords(selectionText), [selectionText]);
  const newNote = () => openNameDialog('new-file', selectedFolder || parentPath(activeDocument?.relativePath));
  const toggleSidebar = () => updatePreferences({ sidebarOpen: !preferences.sidebarOpen });
  const sidebarLabel = preferences.sidebarOpen ? '收起侧栏' : '展开侧栏';
  const saveLabel = { conflict: '保存暂停', pending: '已修改', saving: '保存中', error: '保存失败', saved: '已保存' }[saveState];

  const commandItems = commandOpen ? [
    { label: '打开文件', detail: '选择本地 Markdown 文档', icon: FileText, action: openFile },
    { label: '打开文件夹', detail: '选择本地工作区', icon: FolderOpen, action: openVault },
    ...(vault ? [{ label: '返回首页', detail: '保存并关闭当前工作区', icon: House, action: goHome }] : []),
    ...(backPath ? [{ label: '后退', detail: backPath, icon: ChevronLeft, action: () => navigateHistory('back') }] : []),
    ...(forwardPath ? [{ label: '前进', detail: forwardPath, icon: ChevronRight, action: () => navigateHistory('forward') }] : []),
    { label: '搜索文件', requiresFolder: true, detail: '按文件名或路径查找', icon: Search, action: () => setSearchOpen(true) },
    { label: '新建文档', detail: '创建 Markdown 文件', icon: FilePlus2, action: newNote },
    { label: '新建文件夹', requiresFolder: true, detail: '在工作区创建文件夹', icon: FolderPlus, action: () => openNameDialog('new-folder', selectedFolder || parentPath(activeDocument?.relativePath)) },
    { label: '文内查找', requiresDocument: true, detail: '在当前文档中查找文字', icon: Search, action: () => openFind() },
    { label: '查找和替换', requiresDocument: true, detail: '替换当前文档中的文字', icon: Search, action: () => openFind(true) },
    { label: focusMode ? '退出专注' : '专注写作', requiresDocument: true, detail: '切换两侧面板与格式栏', icon: Scan, action: () => setFocusMode(!focusMode) },
    ...(mode === 'live' ? [{ label: '插入图表', requiresDocument: true, detail: '编辑 Mermaid 图表', icon: Workflow, action: () => openDiagram() }] : []),
    { label: '知识图谱', requiresFolder: true, detail: '查看工作区页面关系', icon: Network, action: () => setGraphOpen(true) },
    ...(activeDocument && mode !== 'preview' ? [{ label: '插入双链', requiresFolder: true, detail: '选择工作区页面', icon: FileSymlink, action: () => setWikiPicker(true) }] : []),
    { label: '自定义主题', detail: '编辑纸张、文字与强调色', icon: Palette, action: () => setSettingsOpen('theme') },
    { label: '自动备份', detail: '管理备份位置与恢复副本', icon: Archive, action: () => setSettingsOpen('backup') },
    { label: '历史版本', requiresDocument: true, detail: '对比或恢复本地历史版本', icon: FileClock, action: showHistory },
    { label: '保存', requiresDocument: true, detail: '保存到本机', icon: Save, action: saveCurrentDocument },
    { label: '另存为', requiresDocument: true, detail: '另存到其他位置', icon: Save, action: saveDocumentAs },
    { label: '在资源管理器中显示', requiresDocument: true, detail: '定位当前文件', icon: Folder, action: revealActiveDocument },
    { label: '导出 Markdown', requiresDocument: true, detail: '保存 Markdown 副本', icon: Download, action: () => exportActiveDocument('md') },
    { label: '导出 HTML', requiresDocument: true, detail: '保存 HTML 文件', icon: Download, action: () => exportActiveDocument('html') },
    { label: '导出 PDF', requiresDocument: true, detail: '保存 PDF 文件', icon: Download, action: () => exportActiveDocument('pdf') },
    { label: '设置', detail: '主题、字体和行宽', icon: Settings2, action: () => setSettingsOpen(true) },
  ].filter((item) => {
    if (item.requiresFolder) return vault && !vault.singleFile;
    return !item.requiresDocument || activeDocument;
  }) : [];

  const treeActions = useTreeActions({
    onToggleFolder: toggleFolder,
    onOpenFile: openDocument,
    onOpenMenu: (node) => setNodeMenu((current) => !node || current?.relativePath === node.relativePath ? null : node),
    onCreateFile: (path) => openNameDialog('new-file', path),
    onCreateFolder: (path) => openNameDialog('new-folder', path),
    onCreateSubpage: (node) => openNameDialog('new-subpage', parentPath(node.relativePath), node),
    onRename: requestRename,
    onDelete: requestDelete,
    onReveal: revealNode,
  });

  if (!desktop?.isDesktop) return <DesktopRequired />;
  if (launching && !vault) {
    return <main className="launch-note" role="status">
      <FileText size={28} aria-hidden="true" />
      <strong>正在打开文档</strong><span dir="auto">{launch.relativePath}</span>
    </main>;
  }
  const destination = nameDialog?.type === 'new-subpage'
    ? pageChildrenPath(nameDialog.node.relativePath) : nameDialog?.folderPath;

  const session = mountRich && <RichSession key={activeDocument.session} session={activeDocument.session} options={richOptions} onReady={setRichSession} />;
  // On the first standalone open the editor reports readiness in a layout
  // effect before paint. Avoid constructing a second, empty workspace first.
  if (mountRich && !editor && vault?.singleFile && !pendingPosition.current && mode === 'live') {
    return <ShortcutContext.Provider value={shortcuts}>{session}</ShortcutContext.Provider>;
  }
  return (
    <ShortcutContext.Provider value={shortcuts}>
    {session}
    <div className={classNames('desktop-app', 'font-' + activeView.font, 'text-' + activeView.textSize, 'width-' + activeView.lineWidth, (!preferences.sidebarOpen || focusMode) && 'sidebar-collapsed', focusMode && 'focus-mode')}>
      {!vault ? (
        <WelcomeScreen preferences={preferences} searchRef={recentSearch} onNew={newNote} onOpenFile={openFile}
          onOpenRecentFile={file => openFile(false, file)} onForgetRecent={forgetRecent}
          onOpenVault={openVault} onOpenRecent={openVault} onOpenDefaultAppSettings={openDefaultAppSettings}
          onPreferences={updatePreferences} onSettings={() => setSettingsOpen(true)} />
      ) : (
        <>
          <aside className="vault-panel" aria-label="工作区">
            <div className="vault-heading">
              <button type="button" className="home-link" onClick={goHome} aria-label="返回首页" title="返回首页"><Brand /></button>
              <IconButton icon={PanelLeftClose} label={sidebarLabel} onClick={toggleSidebar} />
            </div>
            <div className="vault-actions">
              <button className="new-note" type="button" onClick={newNote}>
                <SquarePen size={17} />新建文档<kbd aria-hidden="true">{shortcuts.新建文档}</kbd>
              </button>
              <button type="button" onClick={openFile} title={'打开文件 (' + shortcuts.打开文件 + ')'}><FileText size={17} />打开文件</button>
              <button type="button" onClick={openVault} title={'打开文件夹 (' + shortcuts.打开文件夹 + ')'}><FolderOpen size={17} />打开文件夹</button>
            </div>
            {!vault.singleFile && (
              <div className="file-search">
                <Search size={15} />
                <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="筛选页面" aria-label="筛选页面" />
                {searchQuery && <button type="button" onClick={() => setSearchQuery('')} aria-label="清除筛选"><X size={14} /></button>}
              </div>
            )}
            <div className="vault-label">
              <span title={vault.rootPath}>{vault.singleFile ? '当前文档' : vault.tree.name}</span>
              {!vault.singleFile && <>
                <IconButton icon={Network} label="知识图谱" hint={'知识图谱 (' + shortcuts.知识图谱 + ')'} onClick={() => setGraphOpen(true)} />
                <IconButton icon={Search} label="搜索文件" hint={'搜索文件 (' + shortcuts.搜索文件 + ')'} onClick={() => setSearchOpen(true)} />
                <IconButton icon={FolderPlus} label="新建文件夹" onClick={() => openNameDialog('new-folder', selectedFolder)} />
                <IconButton icon={RefreshCw} label="刷新文件夹" onClick={refreshFromDisk} />
              </>}
            </div>
            {!vault.singleFile && <div className="tree-tools">
              <span role="status">{listing.scanning ? '正在读取目录…' : listing.failed ? listing.failed + ' 个目录未读取'
                : searchQuery.trim() ? '筛选结果' : '页面'}</span>
              <button type="button" className={'live-badge ' + watchStatus} onClick={() => setSettingsOpen('search')}
                title="管理文件监听与搜索索引" aria-label="文件监听与搜索设置">
                <i />{{ live: '监听中', partial: '监听受限', off: '手动刷新', starting: '连接中' }[watchStatus]}
              </button>
              <IconButton icon={LocateFixed} label="定位当前文档" disabled={!activeDocument}
                onClick={() => {
                  setSearchQuery('');
                  setExpandedFolders(prev => new Set([...prev, ...expandAncestors(activeDocument.relativePath)]));
                  setLocate(value => value + 1);
                }} />
              <IconButton icon={ChevronsDownUp} label="折叠全部目录" disabled={expandedFolders.size <= 1 && !searchQuery}
                onClick={() => { setSearchQuery(''); setExpandedFolders(new Set([''])); setSelectedFolder(''); }} />
            </div>}
            <VaultTree node={visibleTree} expandedFolders={expandedFolders} query={searchQuery.trim()}
              activePath={activeDocument?.relativePath} selectedFolder={selectedFolder} nodeMenu={nodeMenu}
              issue={issue} locate={locate} scanning={listing?.scanning}
              {...treeActions} onOpenMenu={vault.singleFile ? null : treeActions.onOpenMenu} />
            <div className="vault-footer">
              <button type="button" onClick={() => setSettingsOpen(true)}><Settings2 size={17} />设置</button>
              <ThemeButton theme={preferences.theme} onChange={updatePreferences} />
              <IconButton icon={Menu} label={'命令面板 (' + shortcuts.命令面板 + ')'} onClick={() => setCommandOpen(true)} />
            </div>
          </aside>
          <main className="editor-workspace">
            <header className="document-topbar">
              {!focusMode && !preferences.sidebarOpen && <>
                <IconButton icon={PanelLeftOpen} label={sidebarLabel} onClick={toggleSidebar} />
                <IconButton icon={House} label="返回首页" onClick={goHome} />
                <ThemeButton theme={preferences.theme} onChange={updatePreferences} />
              </>}
              {!focusMode && !vault.singleFile && (
                <nav className="document-navigation" aria-label="文档导航">
                  <IconButton icon={ChevronLeft} label="后退" disabled={!backPath} onClick={() => navigateHistory('back')}
                    hint={'后退 (' + shortcuts.后退 + ')' + (backPath ? ' · ' + backPath : '')} />
                  <IconButton icon={ChevronRight} label="前进" disabled={!forwardPath} onClick={() => navigateHistory('forward')}
                    hint={'前进 (' + shortcuts.前进 + ')' + (forwardPath ? ' · ' + forwardPath : '')} />
                </nav>
              )}
              <div className="document-crumb">
                <FolderOpen size={16} />
                <span title={vault.rootPath}>{vault.tree.name}</span>
                {activeDocument && <>
                  <ChevronRight size={14} />
                  <button type="button" title={vault.singleFile ? '在资源管理器中显示' : '重命名文档'}
                    onClick={() => vault.singleFile || !activePageNode ? revealActiveDocument() : requestRename(activePageNode)}>
                    {activeDocument.relativePath}
                  </button>
                  {!focusMode && tabs.length === 1 && <TabActions tab={tabs[0]} onClose={closeTab} onPin={pinTab} />}
                </>}
              </div>
              {activeDocument && (
                <div className="document-status">
                  {!focusMode && <ModeSwitch mode={mode} onChange={switchMode} />}
                  <IconButton icon={Search} label="文内查找" hint={'文内查找 (' + shortcuts.文内查找 + ')'} onClick={() => findRequest ? setFindRequest(null) : openFind()} expanded={Boolean(findRequest)} />
                  {focusMode ? (
                    <button type="button" className="exit-focus" title={'退出专注 (' + shortcuts.专注写作 + ')'} onClick={() => setFocusMode(false)}>
                      <Minimize2 size={16} />退出专注 <kbd>Esc</kbd>
                    </button>
                  ) : <>
                    <div className="appearance-control">
                      <IconButton icon={Type} label="页面样式" onClick={() => setAppearanceOpen(!appearanceOpen)} expanded={appearanceOpen} />
                      {appearanceOpen && <DocumentAppearanceControls view={activeView} onChange={updateDocumentView}
                        customized={Boolean(Object.keys(activeDocument.viewOverrides || {}).length)}
                        onReset={() => updateDocumentView(effectiveDocumentView(null, preferences))} />}
                    </div>
                    <IconButton icon={Scan} label="专注写作" hint={'专注写作 (' + shortcuts.专注写作 + ')'} onClick={() => setFocusMode(true)} />
                    <div className="export-control">
                      <button type="button" className="export-button" onClick={() => setExportMenuOpen(!exportMenuOpen)} aria-expanded={exportMenuOpen} aria-label="导出文档">
                        <Download size={16} /><span>导出</span><ChevronDown size={13} />
                      </button>
                      {exportMenuOpen && <ExportMenu onExport={exportActiveDocument} />}
                    </div>
                    <IconButton icon={inspectorOpen ? PanelRightClose : PanelRightOpen}
                      label={inspectorOpen ? '隐藏大纲' : '显示大纲'} onClick={() => setInspectorOpen(!inspectorOpen)} />
                  </>}
                </div>
              )}
            </header>
            {!focusMode && tabs.length > 1 && <DocumentTabs tabs={tabs} active={activeDocument}
              onOpen={openDocument} onClose={closeTab} onPin={pinTab} />}
            {activeDocument ? (
              <>
                <section className={classNames('document-shell', inspectorOpen && !focusMode && 'inspector-visible')} key={activeDocument.session}>
                  <div className="writing-area">
                    {conflict && <div className="conflict-strip" role="alert"><FileWarning size={16} />
                      <span>{conflict.disk == null ? '文件已移动或无法读取，请另存副本' : activeDocument.dirty
                        ? '外部文件已修改，自动保存已暂停' : '磁盘文件已更新，当前内容已保留'}</span>
                      {!activeDocument.dirty && conflict.disk != null && <button type="button"
                        onClick={() => reloadFromDisk().catch(error => setToast(error.message))}>载入更新</button>}
                      <button onClick={() => setRevisionView('conflict')}>查看差异</button>
                    </div>}
                    {mode === 'live' && !focusMode && <EditorToolbar editor={editor} onTable={() => setTableDialog('new')} tick={editorTick} onAddFormula={() => setFormulaDialog({ type: 'inlineMath' })} onAddLink={openLinkDialog}
                      onImage={() => vault.singleFile ? setToast('请通过「打开文件夹」管理图片附件。') : imageInput.current.click()}
                      onDiagram={() => openDiagram()} onCopyCode={copyActiveCodeBlock} />}
                    <input type="file" hidden ref={imageInput} aria-label="选择图片" accept="image/png,image/jpeg,image/gif,image/webp"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) void insertImage(file);
                      }} />
                    {mode === 'live' && !focusMode && editor?.isActive('table') && <TableTools editor={editor} onDelete={() => setTableDialog('delete')} />}
                    {findRequest && <FindBar request={findRequest} mode={mode} editor={editor}
                      markdown={String(activeMarkdown)} source={source} contentRef={contentRef} onMessage={setToast}
                      onClose={() => setFindRequest(null)} />}
                    {(large || (mode === 'live' && Boolean(blockLayout(editor)?.blocks.length))) && !sourceMode && !focusMode && <ReadingBar key={activeDocument.session} mode={mode} editor={editor}
                      contentRef={contentRef} current={currentHeading} headings={headings} jump={focusHeading} />}
                    <div className={classNames('document-content', longLayout && !sourceMode && 'long-scroll')} ref={contentRef} onScrollCapture={trackReadingPosition}>
                      <div className={classNames('document-body', 'mode-' + mode, longLayout && 'long-document')}>
                        {sourceMode && <Suspense fallback={<div className="pane-title">正在加载源码…</div>}>
                          <SourcePane large={large} onReady={setSource} markdown={activeMarkdown} onChange={changeContent}
                          onCursor={(offset, selected) => {
                            setSourceSelection(selected);
                            setCurrentHeading(Math.max(0, headings.findLastIndex((entry) => entry.offset <= offset)));
                          }} />
                        </Suspense>}
                        {(mode === 'live' || paged) && (
                          <div className="editor-pane" hidden={mode !== 'live'} onPasteCapture={receiveImage} onDropCapture={receiveImage}
                            onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}>
                            {editor && <RichContent editor={editor} onKeyDownCapture={(event) => {
                              const page = event.target.closest('[data-wiki-page]')?.dataset.wikiPage;
                              if (page && (event.key === 'Enter' || event.key === ' ')) {
                                event.preventDefault();
                                event.stopPropagation();
                                openLinkedPage(page);
                              }
                            }} onClickCapture={(event) => {
                              const page = event.target.closest('[data-wiki-page]')?.dataset.wikiPage;
                              if (page) { event.preventDefault(); openLinkedPage(page); }
                            }} />}
                            {slashOpen && <SlashMenu key={slashQuery} commands={filteredSlashCommands} onRun={runSlashCommand} editor={editor} />}
                          </div>
                        )}
                        {previewEnabled && <div className="preview-pane">
                          {mode === 'split' && <div className="pane-title"><Eye size={16} />实时预览
                            <button type="button" className="sync-scroll" aria-pressed={syncScroll} aria-label="同步滚动"
                              title={syncScroll ? '关闭同步滚动' : '开启同步滚动'} onClick={() => setSyncScroll(!syncScroll)}>
                              {syncScroll ? <Link2 size={16} /> : <Link2Off size={16} />}同步滚动
                            </button>
                          </div>}
                          <Suspense fallback={<div className="markdown-preview" aria-busy="true">正在加载预览…</div>}>
                            <MarkdownPreview key={activeDocument.session} onReady={resolveHeading} large={large} markdown={String(previewMarkdown)} onPage={openLinkedPage}
                              root={vault.singleFile ? null : vault.rootPath} note={activeDocument.relativePath} />
                          </Suspense>
                        </div>}
                      </div>
                      {!focusMode && !vault.singleFile && <SubpageList key={activeDocument.session} pages={activePageNode?.children?.filter((item) => item.kind === 'file') || []} onOpen={openDocument}
                        onCreate={activePageNode ? () => openNameDialog('new-subpage', parentPath(activeDocument.relativePath), activePageNode) : null} />}
                    </div>
                  </div>
                  {inspectorOpen && !focusMode && <Inspector key={activeDocument.session} headings={headings} pending={words == null && !metricsFailed} current={currentHeading} onFocusHeading={focusHeading} document={activeDocument}>
                    {!vault.singleFile && <LinkPanel network={network} paused={indexPaused} onPause={setIndexPaused}
                      onIndex={!indexRequested && !autoIndex ? () => setIndexRequested(true) : null} path={activeDocument.relativePath} onOpen={navigatePage}
                      onGraph={() => setGraphOpen(true)} onMissing={handleUnresolved}
                      onInsert={mode !== 'preview' && (() => setWikiPicker(true))} />}
                  </Inspector>}
                </section>
                <footer className="status-bar">
                  <button type="button" className={classNames('save-indicator', saveState)} onClick={saveCurrentDocument} title={'立即保存 (' + shortcuts.保存 + ')' +
                    (saveState === 'saved' && activeDocument.savedBytes != null
                      ? ' · 上次增量保存写入 ' + activeDocument.savedBytes.toLocaleString('zh-CN') + ' 字节' : '')}
                    data-incremental-bytes={saveState === 'saved' ? activeDocument.savedBytes : undefined} aria-live="polite">
                    {saveState === 'saved' ? <CircleCheck size={14} /> : saveState === 'conflict' ? <FileWarning size={14} /> : saveState === 'error' ? <X size={14} /> : <RefreshCw size={13} />}{saveLabel}
                  </button>
                  {large && <span className="large-indicator" title="大文档优先使用源码模式。大纲和字数在后台更新，分栏预览在输入暂停后刷新。">大文档</span>}
                  <span>{words == null ? (metricsFailed ? '统计不可用' : '统计中…') : words + ' 字'}</span>
                  {selectedWords > 0 && <span className="selection-count">选中 {selectedWords} 字</span>}
                  {words != null && <span className="reading-time"><Clock3 size={13} />约 {Math.ceil(words / 400)} 分钟</span>}
                  <span className="encoding">UTF-8</span>
                  <button type="button" aria-label="自动备份" className="backup-button" title={preferences.backupEnabled ? '自动备份已开启' : '设置自动备份'} onClick={() => setSettingsOpen('backup')}><Archive size={14} /><span>备份</span></button>
                  <button type="button" onClick={showHistory} title={'查看本地历史版本 (' + shortcuts.历史版本 + ')'}><FileClock size={14} />版本</button>
                  <button type="button" onClick={saveDocumentAs} title={'另存为 (' + shortcuts.另存为 + ')'}><Copy size={13} />另存为</button>
                  <button type="button" onClick={revealActiveDocument} title="在资源管理器中显示"><FolderOpen size={14} />文件位置</button>
                </footer>
              </>
            ) : (
              <div className="empty-workspace">
                <div className="empty-illustration"><FileText size={63} /><FolderOpen size={86} /></div>
                <h2>{vault.tree.name}</h2>
                {issue ? <section className="read-notice" role="alert">
                  <FileWarning size={20} /><strong>{issue.path}</strong>
                  <p>{issue.message}</p><p>你也可以从侧栏打开其他文档。</p>
                  <button type="button" onClick={() => openDocument(issue.path)}>重新读取</button>
                  {!preferences.sidebarOpen && <button type="button" onClick={toggleSidebar}>展开侧栏</button>}
                </section> : <p>{tree.children.length ? '在侧栏选择页面，或新建一篇文档。' : '这里还没有 Markdown 文档。新建一篇，开始记录吧。'}</p>}
                <div className="workspace-actions">
                  <button className="new-note" type="button" onClick={newNote}><Plus size={16} />新建文档</button>
                  {tree.children.length > 0 && <button className="browse-notes" type="button" onClick={() => setSearchOpen(true)}>
                    <Search size={16} />查找其他页面
                  </button>}
                </div>
              </div>
            )}
          </main>
        </>
      )}

      {graphOpen && vault && <KnowledgeGraph network={network} paused={indexPaused} onPause={setIndexPaused} active={activeDocument?.relativePath || network.nodes.keys().next().value}
        onOpen={navigatePage} onRefresh={refreshVault} onClose={() => setGraphOpen(false)} />}
      {wikiPicker && activeDocument && <Picker files heading="插入双链" items={flattenFiles(vault.tree)
        .filter((item) => item.relativePath !== activeDocument.relativePath && !/[\[\]|#]/.test(item.relativePath))
        .map((item) => ({ label: fileStem(item.name), detail: item.relativePath, icon: FileText }))}
        onOpenFile={insertWiki} onClose={() => setWikiPicker(false)} />}
      {pageChoices && <Picker files heading="选择同名页面" items={pageChoices.map((item) => ({
        label: fileStem(item.name), detail: item.relativePath, icon: FileText,
      }))} onOpenFile={openDocument} onClose={() => setPageChoices(null)} />}
      {searchOpen && <SearchOverlay indexEnabled={preferences.searchEnabled !== false} recent={navigation.recent} tree={tree} cache={vault?.cache} listing={listing} rootPath={vault?.rootPath} active={activeDocument}
        onOpenFile={(path, searchTerm) => openDocument(path, vaultRef.current, { searchTerm })} onClose={() => setSearchOpen(false)} />}
      {commandOpen && <Picker items={commandItems} onClose={() => setCommandOpen(false)} />}
      {settingsOpen && <SettingsDialog preferences={preferences} onChange={updatePreferences} initial={settingsOpen}
        document={activeDocument && { root: vault.rootPath, note: activeDocument.relativePath }}
        onBackup={backupNow} onRestore={saveRevisionCopy}
        onDefaults={openDefaultAppSettings} onClose={() => setSettingsOpen(false)} />}
      {nameDialog && vault && <FileDialog dialog={nameDialog} location={[vault.tree.name, destination].filter(Boolean).join(' / ')}
        onSubmit={nameDialog.type === 'delete' ? confirmDelete : submitNameDialog} onClose={() => setNameDialog(null)} />}
      {diagramDraft && <DiagramDialog draft={diagramDraft} onApply={applyDiagram} onClose={() => setDiagramDraft(null)} />}
      {imageSizing && <ImageSizeDialog image={imageSizing} onApply={resizeImage} onClose={() => setImageSizing(null)} />}
      {tableDialog && <TableDialog deleting={tableDialog === 'delete'} onApply={applyTable} onClose={() => setTableDialog(null)} />}
      {formulaDialog && <FormulaDialog initial={formulaDialog} onSubmit={applyFormula} onClose={() => setFormulaDialog(null)} />}
      {linkDraft && <LinkDialog draft={linkDraft} onSubmit={insertLink} onRemove={removeLink}
        onClose={() => { setLinkDraft(null); linkSelectionRef.current = null; }} />}
      {revisionView && activeDocument && <RevisionDialog conflict={conflict}
        path={activeDocument.relativePath} draft={writeDocumentView(activeMarkdown, activeDocument.viewOverrides, activeDocument)}
        root={vault.rootPath} enabled={preferences.historyEnabled !== false}
        onClose={() => { if (diskRef.current?.conflict) diskRef.current.prompted = true; setRevisionView(null); }} onCopy={saveRevisionCopy} onReload={reloadFromDisk} />}
      {toast && <div className='toast' role='status'>{toast}</div>}
    </div>
    </ShortcutContext.Provider>
  );
}

function DesktopRequired() {
  return (
    <main className="welcome-screen desktop-required">
      <section className="welcome-content">
        <h1><Brand /></h1>
        <p>请使用桌面应用打开本地文档。</p>
        <span>从源码启动 <code>npm run desktop</code></span>
      </section>
    </main>
  );
}

function IconButton({ icon: Icon, label, onClick, expanded, hint, disabled }) {
  return (
    <button className="top-icon" type="button" disabled={disabled}
      title={hint || label} aria-label={label} aria-expanded={expanded} onClick={onClick}>
      <Icon size={17} />
    </button>
  );
}

function ModeSwitch({ mode, onChange }) {
  const items = [['live', '编辑'], ['edit', '源码'], ['split', '分栏'], ['preview', '预览']];
  return (
    <div className="mode-switch" role="group" aria-label="编辑模式">
      {items.map(([id, label]) => (
        <button type="button" key={id} className={mode === id ? 'active' : ''} aria-pressed={mode === id}
          onClick={() => onChange(id)} title={label} aria-label={label}>
          {label}
        </button>
      ))}
    </div>
  );
}

const syntaxLabels = {
  ready: ['高亮已开', '暂停当前编辑器中所有长代码块的语法高亮'],
  loading: ['着色中', '正在后台分析完整代码，点击暂停'],
  paused: ['已暂停', '恢复长代码块的语法高亮'],
  plain: ['纯文本', '请先选择支持的代码语言'],
  limit: ['纯文本', '代码超过 419 万个 UTF-16 单元，已跳过着色'],
  error: ['重试高亮', '后台分析失败或超时，点击重试'],
};

function SyntaxControl({ editor }) {
  const [, refresh] = useState(0);
  useEffect(() => {
    if (editor.isDestroyed) return;
    const dom = editor.view.dom;
    const change = () => refresh(n => n + 1);
    dom.addEventListener('syntax-state', change);
    return () => dom.removeEventListener('syntax-state', change);
  }, [editor]);
  if (editor.isDestroyed) return null;
  const node = currentCodeBlock(editor);
  const info = node && editorRuntime.blockIndex(node);
  if (!info || editorRuntime.languageName(node.attrs.language) === 'mermaid') return null;
  const state = editorRuntime.syntaxStatus(editor.view, node);
  const [label, title] = syntaxLabels[state];
  const line = editorRuntime.partAt(info.lines, editor.state.selection.$from.parentOffset) + 1;
  const enabled = state === 'ready' || state === 'loading';
  return <>
    <span className="code-line">第 {line.toLocaleString('zh-CN')} 行</span>
    <button type="button" className="syntax-toggle" title={title} aria-label="后台语法高亮"
      disabled={state === 'plain' || state === 'limit'} aria-pressed={enabled} data-state={state}
      onMouseDown={e => e.preventDefault()} onClick={() => editorRuntime.toggleSyntax(editor.view, node)}>
      {state === 'ready' ? <CircleCheck size={13} /> : <RefreshCw size={13} />}{label}
    </button>
  </>;
}

function EditorToolbar({ editor, tick, onTable, onAddFormula, onAddLink, onImage, onDiagram, onCopyCode }) {
  const shortcuts = useShortcuts();
  if (!editor) return <div className='editor-toolbar' />;
  void tick;
  const codeBlockActive = editor.isActive('codeBlock');
  const activeCodeLanguage = codeBlockActive ? editor.getAttributes('codeBlock').language || '' : '';
  const codeLanguageOptions = CODE_BLOCK_LANGUAGES.some(([value]) => value === activeCodeLanguage)
    ? CODE_BLOCK_LANGUAGES
    : [[activeCodeLanguage, activeCodeLanguage], ...CODE_BLOCK_LANGUAGES];
  const bold = { label: '加粗', icon: Bold, active: editor.isActive('bold'), action: () => editor.chain().focus().toggleBold().run() };
  const italic = { label: '斜体', icon: Italic, active: editor.isActive('italic'), action: () => editor.chain().focus().toggleItalic().run() };
  const strike = { label: '删除线', icon: Strikethrough, active: editor.isActive('strike'), action: () => editor.chain().focus().toggleStrike().run() };
  const underline = { label: '下划线', icon: Underline, active: editor.isActive('underline'), action: () => editor.chain().focus().toggleUnderline().run() };
  const highlight = { label: '高亮', icon: Highlighter, active: editor.isActive('highlight'), action: () => editor.chain().focus().toggleHighlight().run() };
  const inlineCode = { label: '行内代码', icon: Code2, active: editor.isActive('code'), action: () => editor.chain().focus().toggleCode().run() };
  const formula = { label: '插入公式', icon: Sigma, active: editor.isActive('inlineMath') || editor.isActive('blockMath'), action: onAddFormula };
  const link = { label: '插入链接', icon: Link2, active: editor.isActive('link'), action: onAddLink };
  const bullets = { label: '无序列表', icon: List, active: editor.isActive('bulletList'), action: () => editor.chain().focus().toggleBulletList().run() };
  const numbered = { label: '有序列表', icon: ListOrdered, active: editor.isActive('orderedList'), action: () => editor.chain().focus().toggleOrderedList().run() };
  const tasks = { label: '待办清单', icon: ListChecks, active: editor.isActive('taskList'), action: () => editor.chain().focus().toggleTaskList().run() };
  const quote = { label: '引用', icon: Quote, active: editor.isActive('blockquote'), action: () => editor.chain().focus().toggleBlockquote().run() };
  const code = { label: '代码块', icon: SquareCode, active: editor.isActive('codeBlock'), action: () => editor.chain().focus().toggleCodeBlock().run() };
  const rule = { label: '分隔线', icon: Minus, active: false, action: () => editor.chain().focus().setHorizontalRule().run() };
  const diagram = { label: '插入图表', icon: Workflow, action: onDiagram, active: editorRuntime.languageName(activeCodeLanguage) === 'mermaid', disabled: editor.isActive('table') };
  const image = { label: '插入图片', icon: ImagePlus, action: onImage };
  const table = { label: '插入表格', icon: Table2, active: editor.isActive('table'), action: onTable, disabled: editor.isActive('table') };
  const groups = [
    [bold, italic, underline, highlight],
    [link, inlineCode, quote],
    [bullets, numbered, tasks],
    [table, image],
  ];
  const extras = [strike, code, formula, diagram, rule];
  const level = editor.getAttributes('heading').level || 0;
  const hint = (label) => shortcuts[label] ? label + ' (' + shortcuts[label] + ')' : label;
  return (
    <div className="editor-toolbar" role="group" aria-label="格式工具">
      <label className="block-select">
        <select aria-label="段落样式" value={level} onChange={(event) => {
          const next = Number(event.target.value);
          const chain = editor.chain().focus();
          if (next) chain.setHeading({ level: next }).run();
          else chain.setParagraph().run();
        }}>
          <option value="0">正文</option>
          {['一', '二', '三', '四', '五', '六'].map((digit, i) =>
            <option key={digit} value={i + 1}>{digit}级标题</option>)}
        </select>
        <ChevronDown size={14} />
      </label>
      {groups.map(group => (
        <React.Fragment key={group[0].label}>
          <span className="tool-divider" />
          {group.map(({ label, active, action, disabled, icon: Icon }) => (
            <button key={label} className={classNames('tool-button', active && 'active')} type="button"
              onMouseDown={(e) => e.preventDefault()} onClick={action} disabled={disabled}
              data-tip={hint(label)} aria-pressed={active} aria-label={label}><Icon size={17} /></button>
          ))}
        </React.Fragment>
      ))}
      <button type="button" popoverTarget="format-extras" data-tip="更多格式" aria-label="更多格式"
        className={classNames('tool-button', extras.some(item => item.active) && 'active')}
        onMouseDown={e => e.preventDefault()}><MoreHorizontal size={18} /></button>
      <div id="format-extras" className="format-extras" popover="auto">
        {extras.map(({ label, active, action, disabled, icon: Icon }) => (
          <button key={label} type="button" onMouseDown={e => e.preventDefault()} disabled={disabled}
            aria-pressed={active} title={hint(label)} onClick={(e) => {
              e.currentTarget.parentElement.hidePopover();
              action();
            }}><Icon size={16} />{label}</button>
        ))}
      </div>
      {!codeBlockActive && !editor.isActive('markdownBlock') && !editor.state.selection.empty &&
        <SelectionTools editor={editor} tick={tick} tools={[bold, italic, strike, highlight, inlineCode, link]} />}
      {codeBlockActive && <div className='code-block-controls' aria-label='代码块工具'>
        <label title='代码块语言'>
          <Code2 size={14} />
          <select
            value={activeCodeLanguage}
            onChange={(event) => {
              editor.chain().focus().updateAttributes('codeBlock', { language: event.target.value || null }).run();
            }}
            aria-label='代码块语言'
          >
            {codeLanguageOptions.map(([value, label]) => <option key={value || 'plain'} value={value}>{label}</option>)}
          </select>
        </label>
        <SyntaxControl editor={editor} />
        <button type='button' onMouseDown={(event) => event.preventDefault()} onClick={onCopyCode} title='复制代码' aria-label='复制代码'><Copy size={14} /></button>
      </div>}
    </div>
  );
}

function SlashMenu({ commands, onRun, editor }) {
  const menu = useRef(null);
  const [index, setIndex] = useState(0);
  useLayoutEffect(() => {
    if (editor.isDestroyed) return;
    const cursor = editor.view.coordsAtPos(editor.state.selection.from);
    const pane = menu.current.parentElement.getBoundingClientRect();
    const above = cursor.bottom + 310 > window.innerHeight;
    menu.current.style.top = (above ? cursor.top - 6 : cursor.bottom + 6) - pane.top + 'px';
    menu.current.style.transform = above ? 'translateY(-100%)' : '';
  }, [editor, commands]);
  useLayoutEffect(() => {
    menu.current.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  useEffect(() => {
    function handleKey(event) {
      if (!commands.length || event.isComposing || !editor.isFocused || document.querySelector('dialog[open]')) return;
      if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Enter') onRun(commands[index]);
      else setIndex((index + (event.key === 'ArrowDown' ? 1 : -1) + commands.length) % commands.length);
    }
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [commands, index, editor, onRun]);

  return (
    <div className="slash-menu" ref={menu} role="menu" aria-label="插入内容块">
      {commands.map((command, i) => {
        const Icon = command.icon;
        return <button key={command.id} role="menuitem" type="button" className={index === i ? 'selected' : ''}
          onMouseMove={() => setIndex(i)} onMouseDown={(event) => event.preventDefault()} onClick={() => onRun(command)}>
          <Icon size={17} /><span><strong>{command.label}</strong><small>{command.detail}</small></span>
          <kbd>/{command.id}</kbd>
        </button>;
      })}
      {!commands.length && <p>没有匹配的内容块</p>}
    </div>
  );
}

function SubpageList({ pages, onOpen, onCreate }) {
  const [page, setPage] = useState(0);
  const total = Math.ceil(pages.length / 20);
  const index = Math.max(0, Math.min(page, total - 1));
  if (!pages.length && !onCreate) return null;
  return (
    <section className='subpage-section' aria-label='子页面'>
      <div className='subpage-heading'><span>子页面</span>{total > 1 &&
        <div className="subpage-pager">
          <button aria-label="上一组子页面" disabled={!index} onClick={() => setPage(index - 1)}><ChevronLeft size={15} /></button>
          {index + 1} / {total}
          <button aria-label="下一组子页面" disabled={index + 1 >= total} onClick={() => setPage(index + 1)}><ChevronRight size={15} /></button>
        </div>}{onCreate && <button className='subpage-create' type='button' onClick={onCreate}><FilePlus2 size={15} /> 新建子页面</button>}</div>
      {pages.length > 0 && <div className='subpage-list'>{pages.slice(index * 20, index * 20 + 20).map((page) => <button className='subpage-card' key={page.relativePath} type='button' onClick={() => onOpen(page.relativePath)}><FileText size={18} /><span><strong>{fileStem(page.name)}</strong><small>{page.children?.length ? `${page.children.length} 个子页面` : '点击打开'}</small></span><ChevronRight size={16} /></button>)}</div>}
    </section>
  );
}

// Load preferences before the first paint so reopening a dark workspace
// doesn't briefly render the light welcome screen.
async function start() {
  let initialPreferences = DEFAULT_PREFERENCES;
  let startupError = '', launch;
  if (desktop?.isDesktop) {
    try {
      const { preferences, request } = await desktop.startup();
      initialPreferences = { ...DEFAULT_PREFERENCES, ...preferences };
      if (request?.error) startupError = launchError(request);
      else if (request) {
        // Only prefetch the first validated path. Later requests still
        // wait for pending edits to save. Drop the read from the root props
        // as soon as the launch effect consumes it, even for a failed read.
        let pending = desktop.readDocument(request.vault.rootPath, request.relativePath);
        pending.catch(() => {}); // openDocument reports the original rejection.
        launch = { ...request, takeRead() {
          const task = pending;
          pending = null;
          return task;
        } };
        Promise.resolve(loadEditor()).catch(() => {});
      }
    } catch (error) {
      startupError = error.message;
    }
  }
  createRoot(document.getElementById('root')).render(
    <App initialPreferences={initialPreferences} startupError={startupError} launch={launch} />,
  );
}
start();
