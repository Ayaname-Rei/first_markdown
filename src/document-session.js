export function normalizeViewOverrides(value) {
  const source = value && typeof value === 'object' ? value : {};
  const overrides = {};
  if (['sans', 'display', 'serif'].includes(source.font)) overrides.font = source.font;
  if (['compact', 'normal', 'large'].includes(source.textSize)) overrides.textSize = source.textSize;
  if (['narrow', 'standard', 'wide'].includes(source.lineWidth)) overrides.lineWidth = source.lineWidth;
  return overrides;
}

export function readDocumentView(markdown) {
  // The optional BOM belongs before the view header, never in the editor.
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const source = markdown.slice(bom.length);
  const match = /^<!-- inkspace:view ([^\r\n]{1,240}) -->\r?\n?/.exec(source);
  if (!match) return { bom, eol, content: source, viewOverrides: {} };
  try {
    const viewOverrides = normalizeViewOverrides(JSON.parse(match[1]));
    if (!Object.keys(viewOverrides).length) return { bom, eol, content: source, viewOverrides };
    return { bom, eol, content: source.slice(match[0].length), viewOverrides };
  } catch {
    return { bom, eol, content: source, viewOverrides: {} };
  }
}

export function writeDocumentView(content, viewOverrides, { bom = '', eol = '\n' } = {}) {
  const view = normalizeViewOverrides(viewOverrides);
  const header = Object.keys(view).length ? '<!-- inkspace:view ' + JSON.stringify(view) + ' -->' + eol : '';
  return bom + header + String(content || '');
}
