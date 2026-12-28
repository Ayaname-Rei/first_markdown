// A workspace owns its directory snapshot and a small, transient read cache.
// Changing workspace invalidates in-flight work without retaining old UI nodes.
const maxEntries = 10000;
const countEntries = children => children.reduce((n, child) =>
  n + (child.kind === 'file' && child.directory ? 2 : 1), 0);

export function createCatalog(root, read) {
  const { children: initial, ...header } = root;
  const branches = new Map([['', initial]]);
  const failures = new Map();
  const inflight = new Map();
  const listeners = new Set();
  let size = countEntries(initial);
  let closed = false;
  let scanning;
  let snapshot;

  function publish() {
    if (closed) return;
    let missing = false;
    function attach(node) {
      const path = node.directory;
      if (!path) return node;
      if (!branches.has(path)) {
        missing = true;
        return failures.has(path) ? { ...node, error: failures.get(path) } : node;
      }
      return { ...node, children: branches.get(path).map(attach) };
    }
    // Root entries are immutable. Until a subfolder is expanded or reports
    // an error, a second array of the same entries would add no information.
    const root = branches.get('');
    const shallow = branches.size === 1 && !failures.size;
    if (shallow) missing = root.some(node => node.directory);
    const tree = { ...header, children: shallow ? root : root.map(attach) };
    snapshot = { tree, complete: !missing, failed: failures.size, scanning: Boolean(scanning) };
    listeners.forEach(fn => fn());
  }
  publish();

  function fetchBranch(path) {
    if (closed || branches.has(path)) return Promise.resolve();
    if (inflight.has(path)) return inflight.get(path);
    const task = Promise.resolve().then(() => closed ? null : read(path)).then(branch => {
      if (closed) return;
      const added = countEntries(branch.children);
      if (size + added > maxEntries) throw new Error('目录和文档超过 10,000 项。');
      size += added;
      branches.set(path, branch.children);
      failures.delete(path);
    }).catch(error => {
      if (!closed) failures.set(path, error.message);
    }).finally(() => inflight.delete(path));
    inflight.set(path, task);
    return task;
  }

  // Walk only known parents during a refresh. Global operations explicitly
  // request all names, with at most four concurrent directory reads.
  async function walk(wanted, skipFailures = false) {
    const queue = [];
    function enqueue(children) {
      for (const { directory } of children || []) {
        if (directory && (!wanted || wanted.has(directory)) &&
            !(skipFailures && failures.has(directory))) queue.push(directory);
      }
    }
    enqueue(branches.get(''));
    for (let i = 0; !closed && i < queue.length;) {
      const batch = queue.slice(i, i + 4);
      await Promise.all(batch.map(fetchBranch));
      for (const path of batch) enqueue(branches.get(path));
      i += batch.length;
    }
  }

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    snapshot: () => snapshot,
    notify: publish,
    // For file-only rename batches, read just their parents. A changed
    // directory topology requires a full restore of known branches instead.
    async refreshFiles(dirs) {
      if (scanning) await scanning;
      if (closed) return false;
      const updates = [];
      let delta = 0;
      const folders = children => children.filter(n => n.directory).map(n => n.directory).sort();
      for (const dir of dirs) {
        const old = branches.get(dir);
        if (!old) return false;
        const { children } = await read(dir);
        if (closed || branches.get(dir) !== old ||
            JSON.stringify(folders(children)) !== JSON.stringify(folders(old))) return false;
        delta += countEntries(children) - countEntries(old);
        updates.push([dir, children]);
      }
      if (size + delta > maxEntries) return false;
      size += delta;
      for (const [dir, children] of updates) branches.set(dir, children);
      publish();
      return true;
    },
    loaded: () => new Set(branches.keys()),
    async expand(path) {
      if (closed || branches.has(path)) return;
      await fetchBranch(path);
      publish();
      if (failures.has(path)) throw new Error(failures.get(path));
    },
    async restore(wanted) {
      await walk(wanted);
      publish();
    },
    // An expansion can start while the replacement snapshot is being
    // restored. Replay only missing paths reachable in the new tree. Failed
    // folders still require an explicit retry, as in the existing tree.
    async ensureExpanded(paths) {
      if (closed) return;
      for (const path of paths) {
        if (branches.has(path) || inflight.has(path) || failures.has(path)) continue;
        await walk(paths, true);
        publish();
        return;
      }
    },
    all() {
      if (closed || snapshot.complete) return Promise.resolve(snapshot);
      if (!scanning) {
        scanning = walk().then(() => {
          scanning = null;
          publish();
          return snapshot;
        });
        publish();
      }
      return scanning;
    },
    dispose() {
      closed = true;
      listeners.clear();
      branches.clear();
      inflight.clear();
      failures.clear();
      snapshot = { tree: { ...header, children: [] }, complete: false, scanning: false, failed: 0 };
    },
  };
}

// Limit cached text by both character count and entry count. Search and link
// extraction share pending reads, but the editor always reads straight from disk.
export function workspaceCache(read, maxChars = 2 * 1024 * 1024) {
  const texts = new Map();
  const pending = new Map();
  const links = new Map();
  let size = 0;
  let expiry, lastUse;
  const lifetime = 60_000;
  // One timer per workspace, never one per document. Link targets have a
  // separate lifetime and remain usable after a search cache eviction.
  function expire() {
    const remaining = lastUse + lifetime - Date.now();
    if (remaining > 0) {
      expiry = setTimeout(expire, Math.min(remaining, lifetime));
      expiry.unref?.();
      return;
    }
    expiry = null;
    texts.clear();
    size = 0;
  }
  function touch() {
    lastUse = Date.now();
    if (expiry) return;
    expiry = setTimeout(expire, lifetime);
    expiry.unref?.();
  }
  function releaseText(path) {
    size -= texts.get(path)?.length || 0;
    texts.delete(path);
    pending.delete(path);
  }
  function forget(path) {
    releaseText(path);
    links.delete(path);
  }
  function remember(path, text) {
    forget(path);
    if (text.length > Math.min(maxChars, 256 * 1024)) return;
    while (size + text.length > maxChars || texts.size >= 3000) {
      const oldest = texts.keys().next().value;
      size -= texts.get(oldest).length;
      texts.delete(oldest);
    }
    texts.set(path, text);
    size += text.length;
    touch();
  }
  return {
    links, remember, forget, releaseText,
    has: path => texts.has(path),
    invalidate(matches) {
      for (const path of new Set([...links.keys(), ...pending.keys(), ...texts.keys()])) {
        if (matches(path)) forget(path);
      }
    },
    read(path, { transient = false } = {}) {
      if (texts.has(path)) {
        if (!transient) touch();
        const hit = texts.get(path);
        texts.delete(path);
        texts.set(path, hit);
        return Promise.resolve(hit);
      }
      if (!pending.has(path)) {
        const job = read(path).then(({ content }) => {
          if (!transient && pending.get(path) === job) remember(path, content);
          return content;
        }).finally(() => {
          if (pending.get(path) === job) pending.delete(path);
        });
        pending.set(path, job);
      }
      return pending.get(path);
    },
    clear() {
      clearTimeout(expiry);
      expiry = null;
      texts.clear();
      pending.clear();
      links.clear();
      size = 0;
    },
  };
}

export function unpackDirectory(snapshot) {
  const [name, relativePath, entries] = JSON.parse(snapshot);
  const prefix = relativePath ? relativePath + '/' : '';
  const children = entries.map(entry => {
    if (typeof entry === 'string') return { kind: 'file', name: entry, relativePath: prefix + entry };
    const path = prefix + entry[0];
    return entry.length === 1
      ? { kind: 'folder', name: entry[0], relativePath: path, directory: path }
      : { kind: 'file', name: entry[0], relativePath: path, directory: prefix + entry[1] };
  });
  return { kind: 'folder', name, relativePath, children };
}

export function workspace({ rootPath, tree }, desktop, cache, session = Symbol()) {
  const catalog = createCatalog(unpackDirectory(tree), async path =>
    unpackDirectory(await desktop.listDirectory(rootPath, path)));
  return {
    rootPath, catalog, session,
    cache: cache || workspaceCache(path => (desktop.readIndexed || desktop.readDocument)(rootPath, path)),
    get tree() { return catalog.snapshot().tree; },
  };
}

export function treeRows(tree, expanded, filter) {
  const rows = [];
  function visit(children, depth) {
    for (const node of children || []) {
      const open = Boolean(node.directory && (filter || expanded.has(node.directory)));
      rows.push({ node, depth, open });
      if (open) visit(node.children, depth + 1);
    }
  }
  visit(tree.children, 0);
  return rows;
}

// On opening or collapsing the tree every visible item is at the root.
// Keep the source array and materialize row metadata only for the viewport.
export function treeRowIndex(tree, expanded, filter) {
  if (!filter && expanded.size === 1 && expanded.has('')) {
    const nodes = tree.children;
    return {
      length: nodes.length,
      indexOfPath: path => nodes.findIndex(node => node.relativePath === path),
      slice: (first, end) => nodes.slice(first, end).map(node => ({ node, depth: 0, open: false })),
    };
  }
  const rows = treeRows(tree, expanded, filter);
  return {
    length: rows.length,
    indexOfPath: path => rows.findIndex(row => row.node.relativePath === path),
    slice: (first, end) => rows.slice(first, end),
  };
}

export function rowWindow(length, offset, height, rowHeight = 38) {
  if (length <= 48) return { first: 0, end: length };
  const count = Math.ceil(height / rowHeight) + 16;
  const first = Math.max(0, Math.min(length - count, Math.floor(offset / rowHeight) - 8));
  return { first, end: Math.min(length, first + count) };
}
