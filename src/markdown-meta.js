export function splitFrontmatter(markdown) {
  const frontmatter = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n(?:[ \t]*\r?\n)*|$)/.exec(markdown)?.[0] || '';
  return { frontmatter, body: markdown.slice(frontmatter.length) };
}

// Count Han characters individually and other words as runs. Ignore code fences,
// display math and YAML, including unfinished fences while the user is typing.
export function analyzeMarkdown(markdown = '') {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const headings = [];
  let offset = frontmatter.length;
  let fence = null;
  let words = 0;

  for (const line of body.split('\n')) {
    const start = offset;
    offset += line.length + 1;
    if (fence) {
      if (fence.test(line)) fence = null;
      continue;
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (opening) {
      const marker = opening[1];
      fence = new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}\\s*$');
      continue;
    }
    if (/^ {0,3}\$\$\s*$/.test(line)) {
      fence = /^ {0,3}\$\$\s*$/;
      continue;
    }

    const plain = line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '');
    const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/.exec(line);
    if (heading) {
      const text = plain.replace(/^ {0,3}#{1,6}\s+/, '').replace(/\s+#+\s*$/, '').trim();
      headings.push({ level: heading[1].length, text, start, end: start + line.length });
    }
    const separated = plain.replace(/\p{Script=Han}/gu, ' $& ');
    words += separated.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}\p{M}]+)*/gu)?.length || 0;
  }
  return { headings, words };
}
