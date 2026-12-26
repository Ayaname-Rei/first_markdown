// Keep UI feedback consistent with the file operations in electron/vault.cjs.
export function nameError(value, folder) {
  const name = value.trim();
  if (!name) return '';
  if (name.length > 160) return '名称最多可用 160 个字符。';
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return '名称不能包含下列字符  \\ / : * ? " < > |';
  if (name.startsWith('.') || /[. ]$/.test(folder ? name : name.replace(/\.(md|markdown)$/i, ''))) {
    return '请避免以点开头，或以点和空格结尾。';
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name) || (folder && name === 'node_modules')) {
    return '此名称已被系统或应用保留，请换一个名称。';
  }
  return '';
}

export function fileErrorMessage(error) {
  const message = error?.message || '';
  if (/\bEEXIST\b/.test(message)) return '此位置已有同名文件或文件夹，请换一个名称。';
  if (/\b(EPERM|EBUSY|EACCES)\b/.test(message)) return '无法操作此项目，请检查文件权限或关闭占用它的程序。';
  if (/\bENOENT\b/.test(message)) return '找不到原文件或文件夹，请刷新文件列表。';
  const detail = message.split('Error: ').pop();
  return /[\u4e00-\u9fff]/.test(detail) ? detail : '操作失败，请检查文件位置和访问权限。';
}

export function normalizeLink(value) {
  const raw = value.trim();
  if (!raw || /[\s\\]/.test(raw)) return '';
  if (/^mailto:/i.test(raw)) return /^mailto:[^@?]+@[^@?]+(?:\?.*)?$/i.test(raw) ? raw : '';
  const href = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  if (/^[a-z][\w+.-]*:/i.test(raw) && href !== raw && !/^[^:]+:\d+(?:[/?#]|$)/.test(raw)) return '';
  try {
    const url = new URL(href);
    return url.hostname && !url.username && !url.password ? href : '';
  } catch {
    return '';
  }
}

export function flattenFiles(node, items = []) {
  if (!node) return items;
  if (node.kind === 'file') items.push(node);
  for (const child of node.children || []) flattenFiles(child, items);
  return items;
}

export function filterOptions(items, query) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return items;
  return items.filter(({ label, detail }) => {
    const text = (label + ' ' + detail).toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

// Resolve only against the already visible workspace, never an arbitrary path.
export function pageCandidates(tree, value) {
  const normalize = (text) => text.replace(/\.(md|markdown)$/i, '').normalize('NFC').toLowerCase();
  const key = normalize(value.trim());
  const files = flattenFiles(tree);
  return files.filter((file) => normalize(key.includes('/') ? file.relativePath : file.name) === key.replace(/^\//, ''));
}

export function fileStem(relativePath) {
  const leaf = (relativePath || '').split('/').pop() || 'Untitled';
  return leaf.replace(/\.(md|markdown)$/i, '');
}
