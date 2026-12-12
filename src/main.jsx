import React, { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import Placeholder from '@tiptap/extension-placeholder';
import Highlight from '@tiptap/extension-highlight';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import {
  AlignLeft,
  Bold,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  Download,
  Eye,
  File,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  Minus,
  ListOrdered,
  Menu,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Sigma,
  SlidersHorizontal,
  Strikethrough,
  Sun,
  Table2,
  Trash2,
  Underline,
  X,
} from 'lucide-react';
import { analyzeMarkdown, splitFrontmatter } from './markdown-meta';
import { createDocumentSaver, normalizeViewOverrides, openSnapshot, serializeDocument, relocatedPath } from './document-session';
import { BlockMath, InlineMath } from './live-math';
import './styles.css';

const LazyMarkdownPreview = lazy(() => import('./markdown-preview'));

const DEFAULT_PREFERENCES = {
  theme: 'dark',
  font: 'sans',
  textSize: 'normal',
  lineWidth: 'standard',
  sidebarOpen: true,
  recentVaults: [],
};

const SLASH_COMMANDS = [
  { id: 'text', label: '文本', detail: '普通段落', icon: AlignLeft },
  { id: 'heading', label: '标题', detail: '二级标题', icon: Heading2 },
  { id: 'bullets', label: '无序列表', detail: '项目列表', icon: List },
  { id: 'numbered', label: '有序列表', detail: '步骤列表', icon: ListOrdered },
  { id: 'tasks', label: '待办清单', detail: '可勾选项目', icon: ListChecks },
  { id: 'quote', label: '引用', detail: '引用内容', icon: Quote },
  { id: 'code', label: '代码块', detail: '代码片段', icon: Code2 },
  { id: 'inline-code', label: '行内代码', detail: '突出显示一小段代码', icon: Code2 },
  { id: 'math', label: '数学公式', detail: '插入块级 LaTeX 公式', icon: Sigma },
  { id: 'rule', label: '分隔线', detail: '插入一条水平分隔线', icon: Minus },
  { id: 'table', label: '表格', detail: '三列三行表格', icon: Table2 },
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
  ['yaml', 'YAML'],
  ['xml', 'XML'],
  ['mermaid', 'Mermaid'],
  ['latex', 'LaTeX'],
];

const desktop = typeof window !== 'undefined' ? window.inkspace : undefined;

function classNames(...values) {
  return values.filter(Boolean).join(' ');
}

function fileStem(relativePath) {
  const leaf = (relativePath || '').split('/').pop() || 'Untitled';
  return leaf.replace(/\.(md|markdown)$/i, '');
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

const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function formatDate(value) {
  return value ? dateFormat.format(value) : '尚未保存';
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
  const children = (node.children || []).map((child) => filterTree(child, query)).filter(Boolean);
  if (!node.relativePath || node.name.toLowerCase().includes(query) || children.length) return { ...node, children };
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

function currentCodeBlock(editor) {
  const { selection, doc } = editor.state;
  for (let depth = selection.$from.depth; depth > 0; depth -= 1) {
    const node = selection.$from.node(depth);
    if (node.type.name === 'codeBlock') return node;
  }
  const selectedNode = doc.nodeAt(selection.from);
  return selectedNode?.type.name === 'codeBlock' ? selectedNode : null;
}

function App() {
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
  const [vault, setVault] = useState(null);
  const [activeDocument, setActiveDocument] = useState(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('');
  const [expandedFolders, setExpandedFolders] = useState(new Set(['']));
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [mode, setMode] = useState('live');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [nodeMenu, setNodeMenu] = useState(null);
  const [nameDialog, setNameDialog] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState({ url: '', text: '' });
  const [saveState, setSaveState] = useState('idle');
  const [toast, setToast] = useState('');
  const [editorTick, setEditorTick] = useState(0);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const vaultRef = useRef(vault);
  const documentRef = useRef(activeDocument);
  const openIdRef = useRef(0);
  const sourceRef = useRef(null);
  const previewRef = useRef(null);
  const [saver] = useState(() => createDocumentSaver({
    current: () => documentRef.current,
    update: showDocument,
    write: (...args) => desktop.writeDocument(...args),
    setState: setSaveState,
    onError: (error) => setToast(error.message || '保存失败，请另存为副本。'),
  }));
  const linkSelectionRef = useRef(null);
  const titleInputRef = useRef(null);
  const openRequestChainRef = useRef(Promise.resolve());
  const closingRef = useRef(false);
  const fileDialogOpenRef = useRef(false);
  const vaultDialogOpenRef = useRef(false);
  const saveAsActiveRef = useRef(false);

  const activeMarkdown = activeDocument?.content || '';
  const deferredMarkdown = useDeferredValue(activeMarkdown);
  const activeView = effectiveDocumentView(activeDocument, preferences);
  const previewEnabled = mode === 'split' || mode === 'preview';
  const previewMarkdown = previewEnabled ? deferredMarkdown : '';
  const { headings, words } = useMemo(() => analyzeMarkdown(deferredMarkdown), [deferredMarkdown]);
  const sourceMode = mode === 'source';
  const { frontmatter, body } = useMemo(() => splitFrontmatter(activeMarkdown), [activeMarkdown]);
  const visibleTree = useMemo(() => filterTree(vault?.tree, searchQuery.trim().toLowerCase()), [vault, searchQuery]);
  const activePageNode = useMemo(() => findTreeNode(vault?.tree, activeDocument?.relativePath), [vault, activeDocument?.relativePath]);
  const filteredSlashCommands = useMemo(
    () => SLASH_COMMANDS.filter((item) => `${item.id} ${item.label} ${item.detail}`.toLowerCase().includes(slashQuery)),
    [slashQuery],
  );

  // A new editor on each file or source-mode transition keeps undo histories separate.
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        codeBlock: { enableTabIndentation: true, tabSize: 2 },
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
        // Keep a writable paragraph after atom nodes such as display math.
        trailingNode: { node: 'paragraph' },
      }),
      Placeholder.configure({ placeholder: '开始写作，或输入 / 选择内容块…' }),
      Highlight,
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      InlineMath,
      BlockMath,
      Markdown.configure({ markedOptions: { gfm: true, breaks: false } }),
    ],
    content: sourceMode ? '' : body,
    contentType: 'markdown',
    editorProps: {
      attributes: { class: 'editor-content', spellcheck: 'true' },
      handleDOMEvents: {
        click: (_view, event) => blockLinkInteraction(event),
        auxclick: (_view, event) => blockLinkInteraction(event),
        contextmenu: (_view, event) => blockLinkInteraction(event),
      },
    },
    onUpdate: ({ editor: updatedEditor }) => {
      if (sourceMode || documentRef.current?.id !== activeDocument?.id) return;
      const separator = frontmatter && !frontmatter.endsWith('\n') ? '\n' : '';
      updateContent(frontmatter + separator + updatedEditor.getMarkdown());
      setEditorTick((tick) => tick + 1);

      const selection = updatedEditor.state.selection;
      const line = selection.$from.parent.textContent.slice(0, selection.$from.parentOffset);
      const match = /\/([a-zA-Z]*)$/.exec(line);
      if (match && !updatedEditor.isActive('codeBlock') && match.index === 0) {
        setSlashQuery(match[1].toLowerCase());
        setSlashOpen(true);
      } else {
        setSlashOpen(false);
      }
    },
    onSelectionUpdate: () => setEditorTick((tick) => tick + 1),
  }, [activeDocument?.id, sourceMode]);

  function showDocument(next) {
    documentRef.current = next;
    setActiveDocument(next);
  }

  function updateContent(content) {
    const current = documentRef.current;
    if (!current || current.content === content) return;
    showDocument({ ...current, content, dirty: true });
    saver.schedule();
  }

  useEffect(() => {
    if (!desktop?.isDesktop) return;
    desktop.getPreferences().then((next) => setPreferences({ ...DEFAULT_PREFERENCES, ...next })).catch((error) => setToast(error.message));
  }, []);

  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      document.documentElement.dataset.theme = preferences.theme === 'system'
        ? (system.matches ? 'dark' : 'light') : preferences.theme;
    };
    applyTheme();
    system.addEventListener('change', applyTheme);
    return () => system.removeEventListener('change', applyTheme);
  }, [preferences.theme]);

  useEffect(() => {
    document.title = activeDocument ? `${fileStem(activeDocument.relativePath)} - Inkspace` : 'Inkspace';
  }, [activeDocument?.relativePath]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => saver.cancelTimer, [saver]);

  useEffect(() => {
    if (!desktop?.onCommand) return undefined;
    return desktop.onCommand((command, payload) => {
      if (command === 'open-file') openFile();
      if (command === 'open-folder') openVault();
      if (command === 'new-note') openNameDialog('new-file', selectedFolder || parentPath(documentRef.current?.relativePath));
      if (command === 'new-folder') openNameDialog('new-folder', selectedFolder || parentPath(documentRef.current?.relativePath));
      if (command === 'save') saveCurrentDocument();
      if (command === 'reload') saveCurrentDocument().then((saved) => { if (saved) window.location.reload(); });
      if (command === 'save-as') saveDocumentAs();
      if (command === 'reveal-active-document') revealActiveDocument();
      if (command === 'export-markdown') exportActiveDocument('md');
      if (command === 'export-html') exportActiveDocument('html');
      if (command === 'export-pdf') exportActiveDocument('pdf');
      if (command === 'open-default-app-settings') openDefaultAppSettings();
      if (command === 'open-document-error') setToast(payload || '无法打开此 Markdown 文件。');
    });
  }, [vault, selectedFolder]);

  useEffect(() => {
    if (!desktop?.onOpenDocument) return undefined;
    return desktop.onOpenDocument((request) => {
      openRequestChainRef.current = openRequestChainRef.current
        .catch(() => undefined)
        .then(() => activateOpenedDocument(request));
    });
  }, []);

  useEffect(() => {
    if (!desktop?.onRequestClose) return undefined;
    return desktop.onRequestClose(() => {
      void finishCloseRequest();
    });
  }, []);

  useEffect(() => {
    if (desktop?.signalReady) desktop.signalReady();
  }, []);

  useEffect(() => {
    const handleShortcut = (event) => {
      if (event.isComposing) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (modifier && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setCommandOpen(true);
        setCommandQuery('');
      }
      if (modifier && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        if (event.shiftKey) openVault();
        else openFile();
        return;
      }
      if (modifier && event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveDocumentAs();
        return;
      }
      if (modifier && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveCurrentDocument();
      }
      if (event.key === 'Escape') {
        setSearchOpen(false);
        setNameDialog(null);
        setConfirmDialog(null);
        setSettingsOpen(false);
        setNodeMenu(null);
        setSlashOpen(false);
        setCommandOpen(false);
        setExportMenuOpen(false);
        setLinkDialogOpen(false);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  function saveCurrentDocument() {
    return saver.flush();
  }

  async function refreshVault() {
    const currentVault = vaultRef.current;
    if (!currentVault || !desktop?.listVault) return;
    try {
      const next = await desktop.listVault(currentVault.rootPath);
      if (currentVault !== vaultRef.current) return;
      vaultRef.current = next;
      setVault(next);
    } catch (error) {
      setToast(error.message || '无法刷新文件夹。');
    }
  }

  async function openVault(rootPath) {
    if (!desktop?.selectVault || vaultDialogOpenRef.current) return;
    vaultDialogOpenRef.current = true;
    try {
      const next = typeof rootPath === 'string' ? await desktop.openRecentVault(rootPath) : await desktop.selectVault();
      if (next) await openDocument(findFirstFile(next.tree)?.relativePath, next, { replaceVault: true });
    } catch (error) {
      setToast(error.message || '无法打开文件夹。');
    } finally {
      vaultDialogOpenRef.current = false;
    }
  }

  async function openDocument(relativePath, sourceVault = vaultRef.current, options = {}) {
    if (!sourceVault || !desktop?.readDocument) return false;
    const requestId = ++openIdRef.current;
    if (!options.skipSave && !(await saveCurrentDocument())) return false;
    if (requestId !== openIdRef.current) return false;
    const current = documentRef.current;
    try {
      const payload = relativePath ? await desktop.readDocument(sourceVault.rootPath, relativePath) : null;
      if (requestId !== openIdRef.current) return false;
      if (documentRef.current !== current) {
        setToast('读取期间文档有新的修改，请再次打开目标页面。');
        return false;
      }

      // Never point the editor at another folder until the new file was actually read.
      const next = payload ? openSnapshot(sourceVault.rootPath, relativePath, payload) : null;
      if (options.replaceVault) {
        vaultRef.current = sourceVault;
        setVault(sourceVault);
        setSearchQuery('');
      }
      showDocument(next);
      setTitleDraft(next ? fileStem(relativePath) : '');
      setExpandedFolders((previous) => new Set([...(options.replaceVault ? [] : previous), ...expandAncestors(relativePath)]));
      setSelectedFolder(parentPath(relativePath));
      setSaveState(next ? 'saved' : 'idle');
      setSlashOpen(false);
      setNodeMenu(null);
      setLinkDialogOpen(false);
      setConfirmDialog(null);
      setNameDialog(null);
      return true;
    } catch (error) {
      if (requestId === openIdRef.current) setToast(error.message || '无法读取文件。');
      return false;
    }
  }

  function activateOpenedDocument(request, options = {}) {
    if (!request?.vault?.rootPath || !request?.relativePath) return false;
    return openDocument(request.relativePath, request.vault, { ...options, replaceVault: true });
  }

  async function openFile() {
    if (!desktop?.selectDocument) return;
    if (fileDialogOpenRef.current) return;
    fileDialogOpenRef.current = true;
    try {
      const request = await desktop.selectDocument();
      if (!request) return;
      await activateOpenedDocument(request);
    } catch (error) {
      setToast(error.message || '无法打开此 Markdown 文件。');
    } finally {
      fileDialogOpenRef.current = false;
    }
  }

  function toggleFolder(relativePath) {
    setExpandedFolders((previous) => {
      const next = new Set(previous);
      if (next.has(relativePath)) next.delete(relativePath);
      else next.add(relativePath);
      return next;
    });
    setSelectedFolder(relativePath);
  }

  function openNameDialog(type, folderPath = '', node = null) {
    if (!vaultRef.current) {
      openVault();
      return;
    }
    setNodeMenu(null);
    setNameDialog({ type, folderPath: folderPath || '', node, value: node?.name || '' });
  }

  async function submitNameDialog(value) {
    const dialog = nameDialog;
    const currentVault = vaultRef.current;
    if (!dialog || !currentVault) return;
    const trimmed = value.trim();
    if (!trimmed) return;

    try {
      if (dialog.type === 'new-file') {
        const result = await desktop.createDocument(currentVault.rootPath, dialog.folderPath, trimmed);
        await refreshVault();
        setExpandedFolders((previous) => new Set([...previous, ...expandAncestors(result.relativePath)]));
        await openDocument(result.relativePath);
        setToast('已新建页面');
      }
      if (dialog.type === 'new-subpage') {
        const result = await desktop.createDocument(currentVault.rootPath, dialog.folderPath, trimmed, dialog.node.relativePath);
        await refreshVault();
        setExpandedFolders((previous) => new Set([...previous, ...expandAncestors(result.relativePath)]));
        await openDocument(result.relativePath);
        setToast('已新建子页面');
      }
      if (dialog.type === 'new-folder') {
        const result = await desktop.createFolder(currentVault.rootPath, dialog.folderPath, trimmed);
        await refreshVault();
        setExpandedFolders((previous) => new Set([...previous, dialog.folderPath, result.relativePath]));
        setSelectedFolder(result.relativePath);
        setToast('已新建文件夹');
      }
      if (dialog.type === 'rename') {
        await renameNodeOnDisk(dialog.node, trimmed);
      }
      setNameDialog(null);
    } catch (error) {
      setToast(error.message || 'That name cannot be used.');
    }
  }

  async function renameFromTitle() {
    const current = documentRef.current;
    if (!current || current.id !== activeDocument?.id) return;
    if (!titleDraft.trim()) {
      setTitleDraft(fileStem(current.relativePath));
      return;
    }
    const extension = /\.(md|markdown)$/i.exec(current.relativePath)?.[0] || '.md';
    const expectedName = normalizeName(titleDraft, extension);
    const currentName = current.relativePath.split('/').pop();
    if (expectedName === currentName) return;
    try {
      await renameNodeOnDisk({ kind: 'file', relativePath: current.relativePath, name: currentName }, titleDraft);
    } catch (error) {
      if (documentRef.current?.id === current.id) setTitleDraft(fileStem(current.relativePath));
      setToast(error.message || '重命名失败。');
    }
  }

  async function renameNodeOnDisk(node, value) {
    const currentVault = vaultRef.current;
    if (!currentVault || !node || !desktop?.renameNode) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    const current = documentRef.current;
    const extension = pathExtension(node.relativePath);
    const requestedName = node.kind === 'file' ? normalizeName(trimmed, extension) : trimmed;
    const currentName = node.relativePath.split('/').pop();
    if (requestedName === currentName) {
      if (current?.relativePath === node.relativePath) setTitleDraft(fileStem(node.relativePath));
      return;
    }
    if (!(await saveCurrentDocument())) {
      if (current?.relativePath === node.relativePath) setTitleDraft(fileStem(node.relativePath));
      return;
    }
    const result = await desktop.renameNode(currentVault.rootPath, node.relativePath, requestedName);
    if (currentVault.rootPath !== vaultRef.current?.rootPath) return;
    const latest = documentRef.current;
    const relocate = (path) => relocatedPath(path, node, result.relativePath);
    if (latest && relocate(latest.relativePath) !== latest.relativePath) {
      showDocument({ ...latest, relativePath: relocate(latest.relativePath) });
      if (latest.relativePath === node.relativePath) setTitleDraft(fileStem(result.relativePath));
    }
    setSelectedFolder(relocate);
    setExpandedFolders((previous) => new Set([...previous].map(relocate)));
    await refreshVault();
    setToast('已重命名');
  }

  function requestRename(node) {
    openNameDialog('rename', parentPath(node.relativePath), node);
  }

  function requestDelete(node) {
    setNodeMenu(null);
    setConfirmDialog({
      title: '移入回收站？',
      detail: node.kind === 'folder'
        ? `“${node.name}”中的全部文件和子文件夹都将移入回收站，包括非 Markdown 文件。`
        : `“${node.name}”及其同名文件夹中的全部内容（包括子页面和其他文件）都将移入回收站。`,
      action: '移入回收站',
      node,
    });
  }

  async function confirmAction() {
    const dialog = confirmDialog;
    const currentVault = vaultRef.current;
    if (!dialog || !currentVault) return;
    setConfirmDialog(null);
    if (dialog.discardAndClose) {
      saver.cancelTimer();
      await desktop.completeClose();
      return;
    }
    if (dialog.reload) {
      await openDocument(documentRef.current.relativePath, currentVault, { skipSave: true });
      return;
    }
    if (!(await saveCurrentDocument())) return;
    try {
      const result = await desktop.deleteNode(currentVault.rootPath, dialog.node.relativePath);
      if (currentVault.rootPath !== vaultRef.current?.rootPath) return;
      const current = documentRef.current;
      const nestedPath = dialog.node.kind === 'file' ? pageChildrenPath(dialog.node.relativePath) : dialog.node.relativePath;
      const removed = (path) => path === dialog.node.relativePath ||
        (!result?.subpagesKept && (path === nestedPath || path?.startsWith(nestedPath + '/')));
      if (current && removed(current.relativePath)) {
        showDocument(null);
        setTitleDraft('');
      }
      setSelectedFolder((folder) => removed(folder) ? parentPath(dialog.node.relativePath) : folder);
      await refreshVault();
      setToast(result?.subpagesKept ? '页面已移入回收站，同名文件夹移动失败，已保留在原处。' : '已移入回收站');
    } catch (error) {
      setToast(error.message || '无法移入回收站。');
    }
  }

  async function exportActiveDocument(format = 'md') {
    const current = documentRef.current;
    if (!current || !desktop?.exportDocument) return;
    try {
      const label = { md: 'Markdown', html: 'HTML', pdf: 'PDF' }[format] || 'document';
      const html = format === 'md' ? '' : (await import('./markdown')).renderMarkdown(current.content);
      const destination = await desktop.exportDocument({
        format,
        name: current.relativePath.split('/').pop(),
        title: fileStem(current.relativePath),
        markdown: serializeDocument(current),
        html,
      });
      if (destination) setToast(`已导出 ${label}`);
    } catch (error) {
      setToast(error.message || 'Could not export this file.');
    } finally {
      setExportMenuOpen(false);
    }
  }

  async function saveDocumentAs() {
    if (saveAsActiveRef.current || !desktop?.saveDocumentAs) return;
    saveAsActiveRef.current = true;

    saver.cancelTimer();
    try {
      await saver.wait();
      const current = documentRef.current;
      if (!current) return;
      const request = await desktop.saveDocumentAs(current.rootPath, current.relativePath, serializeDocument(current));
      if (!request) return;
      if (current !== documentRef.current) {
        setToast('副本已保存。后续修改仍在当前文档中。');
        return;
      }
      if (await activateOpenedDocument(request, { skipSave: true })) setToast('已另存为新文件');
    } catch (error) {
      setToast(error.message || '无法另存为该文件。');
    } finally {
      saveAsActiveRef.current = false;
      saver.schedule();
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
    const saved = await saveCurrentDocument();
    if (saved) {
      await desktop?.completeClose?.();
      return;
    }
    closingRef.current = false;
    setConfirmDialog({
      title: '当前修改尚未保存',
      detail: '取消关闭可继续编辑或另存副本。强制关闭将丢失未保存的修改。',
      action: '放弃修改并关闭',
      discardAndClose: true,
    });
  }

  async function revealNode(node) {
    if (!vaultRef.current) return;
    try {
      await desktop.reveal(vaultRef.current.rootPath, node.relativePath);
    } catch (error) {
      setToast(error.message || 'Could not reveal this item.');
    }
    setNodeMenu(null);
  }

  function updatePreferences(changes) {
    setPreferences((previous) => ({ ...previous, ...changes }));
    desktop?.savePreferences(changes).catch((error) => setToast(error.message || 'Could not save settings.'));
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
    showDocument({ ...current, viewOverrides: normalizeViewOverrides(overrides), dirty: true });
    saver.schedule();
  }

  function runSlashCommand(command) {
    if (!editor) return;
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
    if (command.id === 'math') chain.insertContent({ type: 'blockMath', attrs: { formula: 'x^2' } }).run();
    if (command.id === 'rule') chain.setHorizontalRule().run();
    if (command.id === 'table') chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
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

  function openLinkDialog() {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, ' ');
    const previousCharacter = from > 0 ? editor.state.doc.textBetween(from - 1, from, '') : '';
    linkSelectionRef.current = {
      from,
      to,
      selectedText,
      needsLeadingSpace: from === to && Boolean(previousCharacter) && !/\s/.test(previousCharacter),
    };
    setLinkDraft({ url: editor.getAttributes('link').href || '', text: selectedText });
    setLinkDialogOpen(true);
  }

  function insertLink() {
    if (!editor) return;
    const rawUrl = linkDraft.url.trim();
    if (!rawUrl) return;
    const href = /^(https?:\/\/|mailto:)/i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;
    const selection = linkSelectionRef.current;
    const text = linkDraft.text.trim() || selection?.selectedText || href;
    const linkNode = { type: 'text', text, marks: [{ type: 'link', attrs: { href } }] };
    const chain = editor.chain().focus();
    if (selection && selection.from !== selection.to) {
      chain.insertContentAt({ from: selection.from, to: selection.to }, linkNode).run();
    } else {
      const content = selection?.needsLeadingSpace ? [{ type: 'text', text: ' ' }, linkNode] : linkNode;
      chain.insertContent(content).run();
    }
    setLinkDialogOpen(false);
    linkSelectionRef.current = null;
  }

  function removeLink() {
    if (!editor) return;
    const selection = linkSelectionRef.current;
    const chain = editor.chain().focus();
    if (selection) chain.setTextSelection({ from: selection.from, to: selection.to });
    chain.unsetLink().run();
    setLinkDialogOpen(false);
    linkSelectionRef.current = null;
  }

  function focusHeading(heading, index) {
    if (sourceMode) {
      sourceRef.current?.focus();
      sourceRef.current?.setSelectionRange(heading.start, heading.end);
      return;
    }
    if (mode === 'preview') {
      const titles = previewRef.current?.querySelectorAll('h1,h2,h3,h4,h5,h6');
      titles?.[index]?.scrollIntoView({ block: 'center' });
      return;
    }
    if (!editor) return;
    let position = null;
    let ordinal = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && ordinal++ === index) position = pos + 1;
      return position === null;
    });
    if (position !== null) editor.chain().focus().setTextSelection(position).scrollIntoView().run();
  }

  // Typing and moving the caret should not re-render every row in a large vault.
  const treeView = useMemo(() => visibleTree && (
    <VaultTree
      node={visibleTree}
      depth={0}
      expandedFolders={expandedFolders}
      forceExpanded={Boolean(searchQuery.trim())}
      activePath={activeDocument?.relativePath}
      selectedFolder={selectedFolder}
      nodeMenu={nodeMenu}
      onToggleFolder={toggleFolder}
      onOpenFile={openDocument}
      onOpenMenu={(node) => setNodeMenu((current) => current?.relativePath === node.relativePath ? null : node)}
      onCreateFile={(folderPath) => openNameDialog('new-file', folderPath)}
      onCreateFolder={(folderPath) => openNameDialog('new-folder', folderPath)}
      onCreateSubpage={(node) => openNameDialog('new-subpage', parentPath(node.relativePath), node)}
      onRename={requestRename}
      onDelete={requestDelete}
      onReveal={revealNode}
    />
  ), [visibleTree, expandedFolders, searchQuery, activeDocument?.relativePath, selectedFolder, nodeMenu]);

  const commandItems = [
    { label: '打开文件', detail: '选择本地 Markdown 文档', keywords: 'Open file', icon: FileText, action: openFile },
    { label: '打开文件夹', detail: '选择笔记文件夹', keywords: 'Open folder', icon: FolderOpen, action: openVault },
    { label: '新建页面', detail: '创建 Markdown 文件', keywords: 'New note', icon: FilePlus2, action: () => openNameDialog('new-file', selectedFolder || parentPath(activeDocument?.relativePath)) },
    { label: '新建文件夹', detail: '在工作区创建文件夹', keywords: 'New folder', icon: FolderPlus, action: () => openNameDialog('new-folder', selectedFolder || parentPath(activeDocument?.relativePath)) },
    { label: '保存', detail: '将更改写回原文件', keywords: 'Save note', icon: Save, action: saveCurrentDocument },
    { label: '另存为', detail: '保存到其他位置', keywords: 'Save note as', icon: Save, action: saveDocumentAs },
    { label: '在资源管理器中显示', detail: '定位当前文档', keywords: 'Show in Explorer', icon: Folder, action: revealActiveDocument },
    { label: '导出 Markdown', detail: '保存 Markdown 副本', keywords: 'Export Markdown', icon: Download, action: () => exportActiveDocument('md') },
    { label: '导出 HTML', detail: '保存 HTML 网页', keywords: 'Export HTML', icon: Download, action: () => exportActiveDocument('html') },
    { label: '导出 PDF', detail: '保存 PDF 文档', keywords: 'Export PDF', icon: Download, action: () => exportActiveDocument('pdf') },
    { label: '设置', detail: '主题、字体和页面宽度', keywords: 'Settings', icon: Settings2, action: () => setSettingsOpen(true) },
  ];

  if (!desktop?.isDesktop) return <DesktopRequired />;

  return (
    <div className={classNames('desktop-app', 'font-' + activeView.font, 'text-' + activeView.textSize, 'width-' + activeView.lineWidth, !preferences.sidebarOpen && 'sidebar-collapsed', inspectorOpen && 'inspector-visible')}>
      <aside className='ribbon' aria-label='工作区控制'>
        <button className='ribbon-mark' type='button' onClick={openFile} title='打开 Markdown 文件' aria-label='打开 Markdown 文件'>I</button>
        <div className='ribbon-actions'>
          <button className='ribbon-button active' type='button' onClick={openFile} title='打开 Markdown 文件' aria-label='打开 Markdown 文件'><FileText size={19} /></button>
          <button className='ribbon-button' type='button' onClick={openVault} title='打开文件夹' aria-label='打开文件夹'><FolderOpen size={19} /></button>
          <button className='ribbon-button' type='button' onClick={() => openNameDialog('new-file', selectedFolder || parentPath(activeDocument?.relativePath))} title='新建页面' aria-label='新建页面'><FilePlus2 size={19} /></button>
          <button className='ribbon-button' type='button' onClick={() => setSearchOpen((open) => !open)} title='搜索文件 (Ctrl+Shift+F)' aria-label='搜索文件'><Search size={19} /></button>
          <button className='ribbon-button' type='button' onClick={() => updatePreferences({ sidebarOpen: !preferences.sidebarOpen })} title={preferences.sidebarOpen ? '收起侧栏' : '展开侧栏'} aria-label={preferences.sidebarOpen ? '收起侧栏' : '展开侧栏'}>{preferences.sidebarOpen ? <PanelLeftClose size={19} /> : <PanelLeftOpen size={19} />}</button>
        </div>
        <div className='ribbon-spacer' />
        <button className='ribbon-button' type='button' onClick={() => setSettingsOpen(true)} title='设置' aria-label='设置'><Settings2 size={19} /></button>
      </aside>

      <aside className='vault-panel'>
        <div className='vault-heading'>
          <button className='vault-name' type='button' onClick={openVault} title={vault?.rootPath || '打开文件夹'}>
            <FolderOpen size={17} />
            <span>{vault?.tree?.name || '未打开文件夹'}</span>
            <ChevronDown size={15} />
          </button>
          <button className='tree-action' type='button' onClick={() => openNameDialog('new-file', selectedFolder || parentPath(activeDocument?.relativePath))} title='新建页面' aria-label='新建页面'><FilePlus2 size={16} /></button>
          <button className='tree-action' type='button' onClick={() => openNameDialog('new-folder', selectedFolder || parentPath(activeDocument?.relativePath))} title='新建文件夹' aria-label='新建文件夹'><FolderPlus size={16} /></button>
        </div>
        <div className='vault-path' title={vault?.rootPath || ''}>{vault?.rootPath || '选择一个 Markdown 文件或文件夹开始'}</div>
        <div className='file-search'>
          <Search size={15} />
          <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder='筛选页面' aria-label='筛选页面' />
          {searchQuery && <button type='button' onClick={() => setSearchQuery('')} aria-label='清除筛选'><X size={14} /></button>}
        </div>
        <div className='tree-scroll'>
          {visibleTree?.children.length ? treeView : (
            <div className='empty-tree'><FolderSearch size={22} /><p>{vault ? '没有匹配的 Markdown 页面。' : '打开 Markdown 文件或文件夹后，这里会显示同目录页面。'}</p><button type='button' onClick={openFile}>打开 Markdown 文件</button></div>
          )}
        </div>
        <div className='vault-footer'>
          <button type='button' onClick={refreshVault} title='刷新文件夹'><RefreshCw size={14} /> 刷新</button>
          {vault && <button type='button' onClick={() => desktop.reveal(vault.rootPath, '')} title='在资源管理器中显示'><Folder size={14} /> 显示</button>}
        </div>
      </aside>

      <main className='editor-workspace'>
        {activeDocument ? (
          <>
            <header className='document-topbar'>
              <div className='document-crumb'><FileText size={16} /><span>{activeDocument.relativePath}</span></div>
              <div className='document-status'>
                <span className={classNames('save-indicator', saveState)}>{saveState === 'saving' || saveState === 'pending' ? <RefreshCw size={14} /> : saveState === 'error' ? <X size={14} /> : <Check size={14} />}{saveState === 'saving' ? '保存中' : saveState === 'pending' ? '已修改' : saveState === 'error' ? '保存失败' : '已保存'}</span>
                <ModeSwitch mode={mode} onChange={(next) => { setMode(next); setSlashOpen(false); }} />
                <DocumentAppearanceControls view={activeView} onChange={updateDocumentView} />
                <button className='top-icon' type='button' onClick={saveCurrentDocument} title='立即保存' aria-label='立即保存'><Save size={17} /></button>
                <button className='top-icon' type='button' onClick={saveDocumentAs} title='另存为' aria-label='另存为'><Copy size={17} /></button>
                <button className='top-icon' type='button' onClick={revealActiveDocument} title='在资源管理器中显示' aria-label='在资源管理器中显示'><FolderOpen size={17} /></button>
                <div className='export-control'><button className='top-icon' type='button' onClick={() => setExportMenuOpen((open) => !open)} title='导出文档' aria-label='导出文档'><Download size={17} /></button>{exportMenuOpen && <div className='export-menu'><button type='button' onClick={() => exportActiveDocument('md')}>Markdown (.md)</button><button type='button' onClick={() => exportActiveDocument('html')}>HTML (.html)</button><button type='button' onClick={() => exportActiveDocument('pdf')}>PDF (.pdf)</button></div>}</div>
                <button className='top-icon' type='button' onClick={() => setInspectorOpen((open) => !open)} title={inspectorOpen ? '隐藏大纲' : '显示大纲'} aria-label={inspectorOpen ? '隐藏大纲' : '显示大纲'}>{inspectorOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</button>
              </div>
            </header>
            {activeDocument.conflict && (
              <div className='save-conflict' role='alert'>
                <span>原文件已被外部修改或移走，自动保存已暂停。当前编辑内容仍在此处。</span>
                <button type='button' className='dialog-button' onClick={() => setConfirmDialog({
                  reload: true, title: '重新读取原文件？', detail: '重新读取将放弃本页尚未保存的修改。', action: '放弃修改并重读',
                })}>重新读取</button>
                <button type='button' className='dialog-button primary' onClick={saveDocumentAs}>另存副本</button>
              </div>
            )}
            <section className='document-shell' key={activeDocument.id}>
              <div className='document-content'>
                <div className='document-heading'>
                  <div className='title-icon'><File size={20} /></div>
                  <input
                    ref={titleInputRef}
                    className='document-title'
                    value={titleDraft}
                    onChange={(event) => setTitleDraft(event.target.value)}
                    onBlur={renameFromTitle}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') { event.preventDefault(); titleInputRef.current?.blur(); }
                      if (event.key === 'Escape') setTitleDraft(fileStem(activeDocument.relativePath));
                    }}
                    aria-label='文件名'
                  />
                  <div className='document-meta'><span title='每个汉字计 1 字，其他文字按单词计数'>{words} 字</span><span>更新于 {formatDate(activeDocument.modifiedAt)}</span></div>
                </div>
                {!sourceMode && mode !== 'preview' && (
                  <EditorToolbar editor={editor} tick={editorTick} onAddLink={openLinkDialog} onCopyCode={copyActiveCodeBlock} />
                )}
                <div className={classNames('document-body', 'mode-' + mode)}>
                  {sourceMode && (
                    <textarea ref={sourceRef} className='markdown-source' aria-label='Markdown 源码'
                      spellCheck={false} value={activeMarkdown} onChange={(event) => updateContent(event.target.value)} />
                  )}
                  {!sourceMode && mode !== 'preview' && (
                    <div className={classNames('editor-pane', mode === 'live' && 'live-editor-pane')}>
                      {frontmatter && <button className='frontmatter-source' type='button' onClick={() => setMode('source')} title='在源码模式下编辑文档属性'>{frontmatter.trim()}</button>}
                      <EditorContent editor={editor} />
                      {slashOpen && <SlashMenu commands={filteredSlashCommands} onRun={runSlashCommand} />}
                    </div>
                  )}
                  {previewEnabled && <div ref={previewRef} className={classNames('preview-pane', mode === 'split' && 'live-preview-pane')}>
                    {mode === 'split' && <div className='live-preview-label'><Eye size={14} /><span>实时预览</span><span className='live-preview-dot' /></div>}
                    <PreviewSurface markdown={previewMarkdown} />
                  </div>}
                </div>
                <SubpageList pages={activePageNode?.children?.filter((item) => item.kind === 'file') || []} onOpen={openDocument} onCreate={activePageNode ? () => openNameDialog('new-subpage', parentPath(activeDocument.relativePath), activePageNode) : null} />
              </div>
              {inspectorOpen && <Inspector headings={headings} onFocusHeading={focusHeading} document={activeDocument} />}
            </section>
          </>
        ) : (
          <WelcomeScreen preferences={preferences} onOpenFile={openFile} onOpenVault={openVault} onOpenRecent={openVault} onOpenDefaultAppSettings={openDefaultAppSettings} />
        )}
      </main>

      {searchOpen && <SearchOverlay vault={vault} tree={vault?.tree} onOpenFile={openDocument} onClose={() => setSearchOpen(false)} />}
      {commandOpen && <CommandPalette query={commandQuery} onQueryChange={setCommandQuery} commands={commandItems} onClose={() => setCommandOpen(false)} />}
      {settingsOpen && <SettingsDialog preferences={preferences} onChange={updatePreferences} onClose={() => setSettingsOpen(false)} />}
      {nameDialog && <NameDialog dialog={nameDialog} onSubmit={submitNameDialog} onClose={() => setNameDialog(null)} />}
      {confirmDialog && <ConfirmDialog dialog={confirmDialog} onConfirm={confirmAction} onClose={() => setConfirmDialog(null)} />}
      {linkDialogOpen && <LinkDialog draft={linkDraft} onChange={setLinkDraft} onSubmit={insertLink} onRemove={removeLink} onClose={() => { setLinkDialogOpen(false); linkSelectionRef.current = null; }} />}
      {toast && <div className='toast' role='status'>{toast}</div>}
    </div>
  );
}

function DesktopRequired() {
  return (
    <main className='desktop-required'>
      <div className='desktop-required-mark'>I</div>
      <h1>请通过 Inkspace 桌面应用打开本地文件夹。</h1>
      <p>开发环境可运行 <code>npm run desktop</code>。</p>
    </main>
  );
}

function WelcomeScreen({ preferences, onOpenFile, onOpenVault, onOpenRecent, onOpenDefaultAppSettings }) {
  return (
    <section className='welcome-screen'>
      <div className='welcome-symbol'>I</div>
      <h1>本地 Markdown，直接编辑并保存。</h1>
      <p>打开单个 Markdown 文件或文件夹后，Inkspace 会直接读写磁盘上的原文件，不会上传或同步内容。</p>
      <div className='welcome-actions'><button className='primary-command' type='button' onClick={onOpenFile}><FileText size={18} /> 打开 Markdown 文件</button><button className='secondary-command' type='button' onClick={onOpenVault}><FolderOpen size={18} /> 打开文件夹</button></div>
      <button className='default-app-link' type='button' onClick={onOpenDefaultAppSettings}>将 Inkspace 设为 Markdown 默认应用</button>
      {preferences.recentVaults?.length > 0 && <div className='recent-vaults'><h2>最近打开的文件夹</h2>{preferences.recentVaults.map((rootPath) => <button key={rootPath} type='button' onClick={() => onOpenRecent(rootPath)}><Folder size={16} /><span>{rootPath}</span></button>)}</div>}
    </section>
  );
}

function VaultTree({ node, depth, expandedFolders, forceExpanded, activePath, selectedFolder, nodeMenu, onToggleFolder, onOpenFile, onOpenMenu, onCreateFile, onCreateFolder, onCreateSubpage, onRename, onDelete, onReveal }) {
  if (node.kind === 'file') {
    return <div className='tree-page-branch'><FileRow node={node} depth={depth} activePath={activePath} nodeMenu={nodeMenu} onOpenFile={onOpenFile} onOpenMenu={onOpenMenu} onCreateSubpage={onCreateSubpage} onRename={onRename} onDelete={onDelete} onReveal={onReveal} />{node.children?.length > 0 && <div className='tree-children page-children'>{node.children.map((child) => <VaultTree key={child.relativePath} node={child} depth={depth + 1} expandedFolders={expandedFolders} forceExpanded={forceExpanded} activePath={activePath} selectedFolder={selectedFolder} nodeMenu={nodeMenu} onToggleFolder={onToggleFolder} onOpenFile={onOpenFile} onOpenMenu={onOpenMenu} onCreateFile={onCreateFile} onCreateFolder={onCreateFolder} onCreateSubpage={onCreateSubpage} onRename={onRename} onDelete={onDelete} onReveal={onReveal} />)}</div>}</div>;
  }

  const isRoot = !node.relativePath;
  const expanded = forceExpanded || isRoot || expandedFolders.has(node.relativePath);
  return (
    <div className={classNames('tree-folder', isRoot && 'tree-root')}>
      {!isRoot && <div className={classNames('tree-row', selectedFolder === node.relativePath && 'selected')} style={{ '--depth': depth }}>
        <button className='tree-main folder-main' type='button' onClick={() => onToggleFolder(node.relativePath)}>
          {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          {expanded ? <FolderOpen size={15} /> : <Folder size={15} />}
          <span>{node.name}</span>
        </button>
        <button className='tree-more' type='button' onClick={(event) => { event.stopPropagation(); onOpenMenu(node); }} title='文件夹操作' aria-label={node.name + ' 文件夹操作'}><MoreHorizontal size={15} /></button>
        {nodeMenu?.relativePath === node.relativePath && <NodeMenu node={node} onNewFile={() => onCreateFile(node.relativePath)} onNewFolder={() => onCreateFolder(node.relativePath)} onNewSubpage={() => onCreateSubpage(node)} onRename={() => onRename(node)} onDelete={() => onDelete(node)} onReveal={() => onReveal(node)} />}
      </div>}
      {expanded && <div className='tree-children'>{(node.children || []).map((child) => <VaultTree key={child.relativePath} node={child} depth={isRoot ? depth : depth + 1} expandedFolders={expandedFolders} forceExpanded={forceExpanded} activePath={activePath} selectedFolder={selectedFolder} nodeMenu={nodeMenu} onToggleFolder={onToggleFolder} onOpenFile={onOpenFile} onOpenMenu={onOpenMenu} onCreateFile={onCreateFile} onCreateFolder={onCreateFolder} onCreateSubpage={onCreateSubpage} onRename={onRename} onDelete={onDelete} onReveal={onReveal} />)}</div>}
    </div>
  );
}

function FileRow({ node, depth, activePath, nodeMenu, onOpenFile, onOpenMenu, onCreateSubpage, onRename, onDelete, onReveal }) {
  return (
    <div className={classNames('tree-row', 'file-row', activePath === node.relativePath && 'active')} style={{ '--depth': depth }}>
      <button className='tree-main file-main' type='button' onClick={() => onOpenFile(node.relativePath)}><FileText size={15} /><span>{fileStem(node.name)}</span></button>
      <button className='tree-more' type='button' onClick={(event) => { event.stopPropagation(); onOpenMenu(node); }} title='页面操作' aria-label={node.name + ' 页面操作'}><MoreHorizontal size={15} /></button>
      {nodeMenu?.relativePath === node.relativePath && <NodeMenu node={node} onNewSubpage={() => onCreateSubpage(node)} onRename={() => onRename(node)} onDelete={() => onDelete(node)} onReveal={() => onReveal(node)} />}
    </div>
  );
}

function NodeMenu({ node, onNewFile, onNewFolder, onNewSubpage, onRename, onDelete, onReveal }) {
  return (
    <div className='node-menu'>
      {node.kind === 'folder' && <><button type='button' onClick={onNewFile}><FilePlus2 size={15} /> 新建页面</button><button type='button' onClick={onNewFolder}><FolderPlus size={15} /> 新建文件夹</button></>}
      {node.kind === 'file' && <button type='button' onClick={onNewSubpage}><FilePlus2 size={15} /> 新建子页面</button>}
      <button type='button' onClick={onRename}><Pencil size={15} /> 重命名</button>
      <button type='button' onClick={onReveal}><Folder size={15} /> 在资源管理器中显示</button>
      <button className='danger' type='button' onClick={onDelete}><Trash2 size={15} /> 删除</button>
    </div>
  );
}

function ModeSwitch({ mode, onChange }) {
  const items = [{ id: 'source', label: '源码', title: 'Markdown 源码', icon: Code2 }, { id: 'live', label: '实时编辑', title: '单栏实时编辑', icon: Pencil }, { id: 'split', label: '分栏', title: '左右实时预览', icon: Columns2 }, { id: 'preview', label: '预览', icon: Eye }];
  return <div className='mode-switch' aria-label='编辑模式'>{items.map((item) => { const Icon = item.icon; return <button key={item.id} className={mode === item.id ? 'active' : ''} type='button' onClick={() => onChange(item.id)} title={item.title || item.label}><Icon size={15} /><span>{item.label}</span></button>; })}</div>;
}

function DocumentAppearanceControls({ view, onChange }) {
  return (
    <div className='document-appearance' aria-label='当前页面样式'>
      <label className='appearance-select' title='当前页面字体'><AlignLeft size={14} /><select value={view.font} onChange={(event) => onChange({ font: event.target.value })} aria-label='当前页面字体'><option value='sans'>规范</option><option value='display'>艺术</option><option value='serif'>衬线</option></select></label>
      <label className='appearance-select' title='当前页面字号'><SlidersHorizontal size={14} /><select value={view.textSize} onChange={(event) => onChange({ textSize: event.target.value })} aria-label='当前页面字号'><option value='compact'>紧凑</option><option value='normal'>标准</option><option value='large'>大号</option></select></label>
      <label className='appearance-select' title='当前页面宽度'><Columns2 size={14} /><select value={view.lineWidth} onChange={(event) => onChange({ lineWidth: event.target.value })} aria-label='当前页面宽度'><option value='narrow'>窄</option><option value='standard'>标准</option><option value='wide'>宽</option></select></label>
    </div>
  );
}

function EditorToolbar({ editor, tick, onAddLink, onCopyCode }) {
  if (!editor) return <div className='editor-toolbar' />;
  void tick;
  const codeBlockActive = editor.isActive('codeBlock');
  const activeCodeLanguage = codeBlockActive ? editor.getAttributes('codeBlock').language || '' : '';
  const codeLanguageOptions = CODE_BLOCK_LANGUAGES.some(([value]) => value === activeCodeLanguage)
    ? CODE_BLOCK_LANGUAGES
    : [[activeCodeLanguage, activeCodeLanguage], ...CODE_BLOCK_LANGUAGES];
  const tools = [
    { label: '加粗', icon: Bold, active: editor.isActive('bold'), action: () => editor.chain().focus().toggleBold().run() },
    { label: '斜体', icon: Italic, active: editor.isActive('italic'), action: () => editor.chain().focus().toggleItalic().run() },
    { label: '删除线', icon: Strikethrough, active: editor.isActive('strike'), action: () => editor.chain().focus().toggleStrike().run() },
    { label: '下划线', icon: Underline, active: editor.isActive('underline'), action: () => editor.chain().focus().toggleUnderline().run() },
    { label: '高亮', icon: Highlighter, active: editor.isActive('highlight'), action: () => editor.chain().focus().toggleHighlight().run() },
    { label: '行内代码', icon: Code2, active: editor.isActive('code'), action: () => editor.chain().focus().toggleCode().run() },
    { label: '插入公式', icon: Sigma, active: editor.isActive('inlineMath') || editor.isActive('blockMath'), action: () => editor.chain().focus().insertContent({ type: 'inlineMath', attrs: { formula: 'x^2' } }).run() },
    { label: '插入链接', icon: Link2, active: editor.isActive('link'), action: onAddLink },
    { label: '一级标题', icon: Heading1, active: editor.isActive('heading', { level: 1 }), action: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
    { label: '二级标题', icon: Heading2, active: editor.isActive('heading', { level: 2 }), action: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: '三级标题', icon: Heading3, active: editor.isActive('heading', { level: 3 }), action: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
    { label: '无序列表', icon: List, active: editor.isActive('bulletList'), action: () => editor.chain().focus().toggleBulletList().run() },
    { label: '有序列表', icon: ListOrdered, active: editor.isActive('orderedList'), action: () => editor.chain().focus().toggleOrderedList().run() },
    { label: '待办清单', icon: ListChecks, active: editor.isActive('taskList'), action: () => editor.chain().focus().toggleTaskList().run() },
    { label: '引用', icon: Quote, active: editor.isActive('blockquote'), action: () => editor.chain().focus().toggleBlockquote().run() },
    { label: '代码块', icon: Code2, active: editor.isActive('codeBlock'), action: () => editor.chain().focus().toggleCodeBlock().run() },
    { label: '分隔线', icon: Minus, active: false, action: () => editor.chain().focus().setHorizontalRule().run() },
    { label: '插入表格', icon: Table2, active: editor.isActive('table'), action: () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  ];
  return (
    <div className='editor-toolbar' aria-label='格式工具'>
      {tools.map((tool) => { const Icon = tool.icon; return <button key={tool.label} className={classNames('tool-button', tool.active && 'active')} type='button' onClick={tool.action} title={tool.label} aria-label={tool.label}><Icon size={16} /></button>; })}
      <div className={classNames('code-block-controls', codeBlockActive && 'active')} aria-label='代码块工具'>
        <label title={codeBlockActive ? '代码块语言' : '将光标置于代码块后可选择语言'}>
          <Code2 size={14} />
          <select
            value={activeCodeLanguage}
            disabled={!codeBlockActive}
            onChange={(event) => {
              editor.chain().focus().updateAttributes('codeBlock', { language: event.target.value || null }).run();
            }}
            aria-label='代码块语言'
          >
            {codeLanguageOptions.map(([value, label]) => <option key={value || 'plain'} value={value}>{label}</option>)}
          </select>
        </label>
        <button type='button' disabled={!codeBlockActive} onMouseDown={(event) => event.preventDefault()} onClick={onCopyCode} title={codeBlockActive ? '复制代码' : '将光标置于代码块后复制'} aria-label='复制代码'><Copy size={14} /></button>
      </div>
    </div>
  );
}

function SlashMenu({ commands, onRun }) {
  return <div className='slash-menu' role='menu'>{commands.map((command) => { const Icon = command.icon; return <button key={command.id} type='button' onMouseDown={(event) => event.preventDefault()} onClick={() => onRun(command)}><Icon size={16} /><span><strong>{command.label}</strong><small>{command.detail}</small></span></button>; })}{!commands.length && <p>没有匹配的内容块</p>}</div>;
}

function PreviewSurface({ markdown }) {
  return (
    <Suspense fallback={<article className='markdown-preview preview-loading' aria-busy='true'>正在加载预览...</article>}>
      <LazyMarkdownPreview markdown={markdown} />
    </Suspense>
  );
}

function SubpageList({ pages, onOpen, onCreate }) {
  if (!pages.length && !onCreate) return null;
  return (
    <section className='subpage-section' aria-label='子页面'>
      <div className='subpage-heading'><span>子页面</span>{onCreate && <button className='subpage-create' type='button' onClick={onCreate}><FilePlus2 size={15} /> 新建子页面</button>}</div>
      {pages.length > 0 && <div className='subpage-list'>{pages.map((page) => <button className='subpage-card' key={page.relativePath} type='button' onClick={() => onOpen(page.relativePath)}><FileText size={18} /><span><strong>{fileStem(page.name)}</strong><small>{page.children?.length ? `${page.children.length} 个子页面` : '点击打开'}</small></span><ChevronRight size={16} /></button>)}</div>}
    </section>
  );
}

function Inspector({ headings, onFocusHeading, document }) {
  return (
    <aside className='inspector'>
      <section><div className='inspector-title'><h2>大纲</h2><span>{headings.length}</span></div>{headings.length ? <nav className='outline-list'>{headings.map((heading, index) => <button key={`${heading.text}-${index}`} type='button' style={{ '--outline-level': heading.level }} onClick={() => onFocusHeading(heading, index)}>{heading.text}</button>)}</nav> : <p className='quiet-copy'>文档中的标题会显示在这里。</p>}</section>
      <section><div className='inspector-title'><h2>文件</h2></div><dl className='file-facts'><div><dt>路径</dt><dd title={document.relativePath}>{document.relativePath}</dd></div><div><dt>修改时间</dt><dd>{formatDate(document.modifiedAt)}</dd></div><div><dt>大小</dt><dd>{document.size ? `${Math.max(1, Math.round(document.size / 1024))} KB` : '0 KB'}</dd></div></dl></section>
    </aside>
  );
}

function SearchOverlay({ vault, tree, onOpenFile, onClose }) {
  const [query, setQuery] = useState('');
  const files = useMemo(() => flattenFiles(tree), [tree]);
  const needle = query.trim().toLowerCase();
  const results = [];
  for (const file of files) {
    if (file.relativePath.toLowerCase().includes(needle)) results.push(file);
    if (results.length === 20) break;
  }
  return (
    <Picker label='搜索文件' placeholder={`搜索 ${vault?.tree?.name || '文件'}`} query={query} onChange={setQuery} onClose={onClose}
      items={results.map((file) => ({
        icon: FileText, label: fileStem(file.name), detail: file.relativePath, action: () => onOpenFile(file.relativePath),
      }))} />
  );
}

function flattenFiles(node, items = []) {
  if (!node) return items;
  if (node.kind === 'file') items.push(node);
  for (const child of node.children || []) flattenFiles(child, items);
  return items;
}

function CommandPalette({ query, onQueryChange, commands, onClose }) {
  const needle = query.trim().toLowerCase();
  const matches = commands.filter((item) => (item.label + item.detail + item.keywords).toLowerCase().includes(needle));
  return <Picker label='命令面板' placeholder='搜索命令' query={query} onChange={onQueryChange} items={matches} onClose={onClose} icon={Menu} />;
}

function Picker({ label, placeholder, query, onChange, items, onClose, icon: Icon = Search }) {
  const [cursor, setCursor] = useState(0);
  const list = useRef(null);
  const selected = Math.min(cursor, items.length - 1);
  useEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  function choose(item) {
    item.action();
    onClose();
  }

  function navigate(event) {
    if (event.nativeEvent.isComposing || !items.length) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(items[selected]);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setCursor((selected + step + items.length) % items.length);
    }
  }

  return (
    <div className='overlay' onMouseDown={onClose}>
      <section className='command-dialog' role='dialog' aria-modal='true' aria-label={label} onMouseDown={(event) => event.stopPropagation()}>
        <div className='dialog-search'>
          <Icon size={17} />
          <input autoFocus value={query} onKeyDown={navigate} onChange={(event) => { setCursor(0); onChange(event.target.value); }}
            placeholder={placeholder} aria-label={label} />
          <kbd>Esc</kbd>
          <button type='button' onClick={onClose} aria-label='关闭'><X size={16} /></button>
        </div>
        <div className='command-list' ref={list}>
          {items.map((item, index) => (
            <button key={item.detail} type='button' className={selected === index ? 'selected' : ''} onClick={() => choose(item)}>
              <item.icon size={17} /><span><strong>{item.label}</strong><small>{item.detail}</small></span>
            </button>
          ))}
          {!items.length && <p className='quiet-copy'>没有匹配的结果。</p>}
        </div>
      </section>
    </div>
  );
}

function SettingsDialog({ preferences, onChange, onClose }) {
  return <div className='overlay' onMouseDown={onClose}><section className='settings-dialog' role='dialog' aria-modal='true' aria-label='设置' onMouseDown={(event) => event.stopPropagation()}><header><h2>设置</h2><button className='top-icon' type='button' onClick={onClose} aria-label='关闭设置'><X size={17} /></button></header><section><h3>外观</h3><SettingChoice label='主题' value={preferences.theme} options={[['light', '浅色', Sun], ['dark', '深色', Moon], ['system', '跟随系统', SlidersHorizontal]]} onChange={(theme) => onChange({ theme })} /><SettingChoice label='页面字体' value={preferences.font} options={[['sans', '规范正文', AlignLeft], ['display', '艺术标题', Highlighter], ['serif', '阅读衬线', FileText]]} onChange={(font) => onChange({ font })} /><SettingChoice label='文字大小' value={preferences.textSize} options={[['compact', '紧凑', ChevronDown], ['normal', '标准', AlignLeft], ['large', '大号', ChevronRight]]} onChange={(textSize) => onChange({ textSize })} /><SettingChoice label='页面宽度' value={preferences.lineWidth} options={[['narrow', '窄', ChevronLeftIcon], ['standard', '标准', AlignLeft], ['wide', '宽', ChevronRight]]} onChange={(lineWidth) => onChange({ lineWidth })} /></section><section><h3>本地存储</h3><p className='quiet-copy'>页面正文直接保存在所打开文件夹。子页面保存在父页面同名文件夹中，例如 <code>hello.md</code> 的子页面为 <code>hello\hello_next.md</code>。</p></section></section></div>;
}

function ChevronLeftIcon(props) {
  return <ChevronRight {...props} className='mirrored-icon' />;
}

function SettingChoice({ label, value, options, onChange }) {
  return <div className='setting-choice'><span>{label}</span><div className='choice-buttons'>{options.map(([id, text, Icon]) => <button key={id} className={value === id ? 'active' : ''} type='button' onClick={() => onChange(id)} title={text}><Icon size={14} /><span>{text}</span></button>)}</div></div>;
}

function NameDialog({ dialog, onSubmit, onClose }) {
  const [value, setValue] = useState(dialog.value || '');
  const labels = { 'new-file': ['新建页面', '页面名称'], 'new-subpage': ['新建子页面', '子页面名称'], 'new-folder': ['新建文件夹', '文件夹名称'], rename: ['重命名', '名称'] };
  const [title, placeholder] = labels[dialog.type];
  return <div className='overlay' onMouseDown={onClose}><section className='name-dialog' role='dialog' aria-modal='true' aria-label={title} onMouseDown={(event) => event.stopPropagation()}><header><h2>{title}</h2><button className='top-icon' type='button' onClick={onClose} aria-label='关闭对话框'><X size={17} /></button></header><form onSubmit={(event) => { event.preventDefault(); onSubmit(value); }}><label>{placeholder}<input autoFocus value={value} onChange={(event) => setValue(event.target.value)} placeholder={placeholder} /></label><footer><button className='dialog-button subtle' type='button' onClick={onClose}>取消</button><button className='dialog-button primary' type='submit'>{dialog.type === 'rename' ? '重命名' : '创建'}</button></footer></form></section></div>;
}

function ConfirmDialog({ dialog, onConfirm, onClose }) {
  return <div className='overlay' onMouseDown={onClose}><section className='confirm-dialog' role='dialog' aria-modal='true' aria-label={dialog.title} onMouseDown={(event) => event.stopPropagation()}><header><h2>{dialog.title}</h2><button className='top-icon' type='button' onClick={onClose} aria-label='关闭对话框'><X size={17} /></button></header><p>{dialog.detail}</p><footer><button className='dialog-button subtle' type='button' onClick={onClose}>取消</button><button className='dialog-button danger' type='button' onClick={onConfirm}>{dialog.action}</button></footer></section></div>;
}

function LinkDialog({ draft, onChange, onSubmit, onRemove, onClose }) {
  return <div className='overlay' onMouseDown={onClose}><section className='link-dialog' role='dialog' aria-modal='true' aria-label='插入链接' onMouseDown={(event) => event.stopPropagation()}><header><h2>插入链接</h2><button className='top-icon' type='button' onClick={onClose} aria-label='关闭链接对话框'><X size={17} /></button></header><form onSubmit={(event) => { event.preventDefault(); onSubmit(); }}><label>地址<input autoFocus value={draft.url} onChange={(event) => onChange((current) => ({ ...current, url: event.target.value }))} placeholder='https://example.com' /></label><label>文字<input value={draft.text} onChange={(event) => onChange((current) => ({ ...current, text: event.target.value }))} placeholder='显示的链接文字' /></label><footer><button className='dialog-button subtle' type='button' onClick={onRemove}>移除链接</button><button className='dialog-button primary' type='submit'>插入链接</button></footer></form></section></div>;
}

createRoot(document.getElementById('root')).render(<App />);
