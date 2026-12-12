export function inlineTokenizer(src) {
  const match = /^\$(?!\$)([^$\r\n]+?)\$(?!\$)/.exec(src);
  if (!match) return undefined;
  return { type: 'inlineMath', raw: match[0], text: match[1], formula: match[1] };
}

export function blockTokenizer(src) {
  // Keep the delimiters on their own lines, matching Obsidian/KaTeX display math.
  const match = /^[ \t]{0,3}\$\$[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\$\$[ \t]*(?:\r?\n|$)/.exec(src);
  if (!match) return undefined;
  return { type: 'blockMath', raw: match[0], text: match[1], formula: match[1] };
}
