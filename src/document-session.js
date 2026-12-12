export function normalizeViewOverrides(value) {
  const source = value && typeof value === 'object' ? value : {};
  const overrides = {};
  if (['sans', 'display', 'serif'].includes(source.font)) overrides.font = source.font;
  if (['compact', 'normal', 'large'].includes(source.textSize)) overrides.textSize = source.textSize;
  if (['narrow', 'standard', 'wide'].includes(source.lineWidth)) overrides.lineWidth = source.lineWidth;
  return overrides;
}

function readDocumentView(markdown) {
  const source = String(markdown || '');
  const match = /^<!-- inkspace:view ([^\r\n]{1,240}) -->\r?\n?/.exec(source);
  if (!match) return { content: source, viewOverrides: {} };
  try {
    const viewOverrides = normalizeViewOverrides(JSON.parse(match[1]));
    return { content: source.slice(match[0].length), viewOverrides };
  } catch {
    return { content: source, viewOverrides: {} };
  }
}

function writeDocumentView(content, viewOverrides) {
  const view = normalizeViewOverrides(viewOverrides);
  if (!Object.keys(view).length) return String(content || '');
  return `<!-- inkspace:view ${JSON.stringify(view)} -->\n${String(content || '')}`;
}

export function openSnapshot(rootPath, relativePath, payload) {
  const bom = payload.content.startsWith('\uFEFF') ? '\uFEFF' : '';
  const eol = payload.content.includes('\r\n') ? '\r\n' : '\n';
  const parsed = readDocumentView(payload.content.slice(bom.length).replace(/\r\n/g, '\n'));
  return {
    id: crypto.randomUUID(), rootPath, relativePath, ...parsed, bom, eol,
    version: payload.version, modifiedAt: payload.modifiedAt, size: payload.size,
    dirty: false, conflict: false,
  };
}

export function serializeDocument(doc) {
  const text = writeDocumentView(doc.content, doc.viewOverrides);
  return doc.bom + (doc.eol === '\r\n' ? text.replace(/\r?\n/g, '\r\n') : text);
}

export function relocatedPath(relativePath, node, destination) {
  if (!relativePath) return relativePath;
  if (relativePath === node.relativePath) return destination;
  const folder = (value) => node.kind === 'file' ? value.replace(/\.(md|markdown)$/i, '') : value;
  const oldFolder = folder(node.relativePath);
  return relativePath.startsWith(oldFolder + '/') || relativePath === oldFolder
    ? folder(destination) + relativePath.slice(oldFolder.length)
    : relativePath;
}

// The renderer has one active document. All save triggers share one in-flight
// write and drain edits made during that write before navigation can proceed.
export function createDocumentSaver({ current, update, write, setState, onError }) {
  let timer;
  let pending;

  async function drain() {
    while (current()?.dirty) {
      const snapshot = current();
      if (snapshot.conflict) return false;
      setState('saving');
      try {
        const result = await write(snapshot.rootPath, snapshot.relativePath, serializeDocument(snapshot), snapshot.version);
        const latest = current();
        if (latest?.id !== snapshot.id) return false;
        if (result.conflict) {
          update({ ...latest, conflict: true });
          setState('error');
          return false;
        }
        // A newer draft must use the version we just wrote, even if it is still dirty.
        const dirty = latest !== snapshot;
        update({ ...latest, ...result, dirty });
        if (!dirty) setState('saved');
      } catch (error) {
        setState('error');
        onError(error);
        return false;
      }
    }
    return true;
  }

  function cancelTimer() {
    clearTimeout(timer);
  }

  function flush() {
    cancelTimer();
    if (!pending) pending = drain().finally(() => { pending = null; });
    return pending;
  }

  function schedule() {
    cancelTimer();
    if (!current()?.dirty || current().conflict) return;
    setState('pending');
    timer = setTimeout(flush, 650);
  }

  return { schedule, flush, cancelTimer, wait: () => pending };
}
