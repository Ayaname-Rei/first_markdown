export function normalizeViewOverrides(value) {
  const source = value && typeof value === 'object' ? value : {};
  const overrides = {};
  if (['sans', 'display', 'serif'].includes(source.font)) overrides.font = source.font;
  if (['compact', 'normal', 'large'].includes(source.textSize)) overrides.textSize = source.textSize;
  if (['narrow', 'standard', 'wide'].includes(source.lineWidth)) overrides.lineWidth = source.lineWidth;
  return overrides;
}

// Keep YAML as the first block for tools that identify it by its position.
function frontmatter(text) {
  return /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text)?.[0] || '';
}

export function readDocumentView(markdown) {
  // The optional BOM belongs before the view header, never in the editor.
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const source = markdown.slice(bom.length);
  const yaml = frontmatter(source);
  const match = /^<!-- inkspace:view ([^\r\n]{1,240}) -->\r?\n?/.exec(source.slice(yaml.length));
  if (!match) return { bom, eol, content: source, viewOverrides: {} };
  try {
    const viewOverrides = normalizeViewOverrides(JSON.parse(match[1]));
    if (!Object.keys(viewOverrides).length) return { bom, eol, content: source, viewOverrides };
    const body = source.slice(yaml.length + match[0].length);
    const prefix = !body && !match[0].endsWith('\n') ? yaml.replace(/\r?\n$/, '') : yaml;
    return { bom, eol, content: prefix + body, viewOverrides };
  } catch {
    return { bom, eol, content: source, viewOverrides: {} };
  }
}

export function writeDocumentView(content, viewOverrides, { bom = '', eol = '\n' } = {}) {
  const view = normalizeViewOverrides(viewOverrides);
  const header = Object.keys(view).length ? '<!-- inkspace:view ' + JSON.stringify(view) + ' -->' + eol : '';
  const text = String(content || '');
  if (!header) return bom + text;
  const yaml = frontmatter(text);
  if (yaml && !yaml.endsWith('\n')) return bom + yaml + eol + header.trimEnd();
  return bom + yaml + header + text.slice(yaml.length);
}
