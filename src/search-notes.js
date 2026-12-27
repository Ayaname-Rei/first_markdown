// A completed literal search may narrow the next query. A change to the
// catalog, draft or cache invalidates that shortcut in the calling component.
export async function searchNotes({ candidates, term, active, cache, rootPath, filter, cancelled, progress }) {
  const lower = term.toLowerCase();
  const rows = [], hits = [];
  let failed = 0, reused = 0, warm = 0, unavailable = false;
  let lastPaint = -Infinity;
  async function match(file) {
    try {
      const text = active?.relativePath === file.detail ? String(active.content)
        : (await cache.read(file.detail));
      const offset = text.toLowerCase().indexOf(lower);
      if (offset < 0) return;
      let line = 1;
      for (let at = text.indexOf('\n'); at >= 0 && at < offset; at = text.indexOf('\n', at + 1)) line++;
      const snippet = {
        before: text.slice(Math.max(0, offset - 24), offset).replace(/\s+/g, ' '),
        match: text.slice(offset, offset + Math.min(120, term.length)).replace(/\s+/g, ' '),
        after: text.slice(offset + term.length, offset + term.length + 48).replace(/\s+/g, ' '),
      };
      // Long substrings in V8 can keep their entire backing document alive
      // as long as a result is displayed, even after the read cache evicts it.
      return { file, ...(text.length > 4096 ? structuredClone(snippet) : snippet), line };
    } catch { failed++; }
  }
  for (let i = 0; i < candidates.length && !cancelled(); i += 96) {
    const batch = candidates.slice(i, i + 96);
    const cold = [];
    for (const file of batch) {
      if (file.detail === active?.relativePath) continue;
      if (cache.has(file.detail)) warm++;
      else cold.push(file.detail);
    }
    let excluded;
    if (cold.length && filter && !unavailable) {
      try {
        const result = await filter(rootPath, cold, term);
        excluded = new Set(result.excluded);
        reused += excluded.size;
        unavailable = result.unavailable;
      } catch { unavailable = true; }
    }
    const check = excluded?.size ? batch.filter(f => !excluded.has(f.detail)) : batch;
    for (let j = 0; j < check.length && !cancelled(); j += 6) {
      const matches = await Promise.all(check.slice(j, j + 6).map(match));
      for (const hit of matches) {
        if (!hit) continue;
        const { file, ...snippet } = hit;
        hits.push(file);
        rows.push({ ...file, ...snippet });
      }
    }
    if (cancelled()) return;
    if (performance.now() - lastPaint >= 75) {
      lastPaint = performance.now();
      progress({ term, rows: rows.slice(), progress: Math.min(i + 96, candidates.length), total: candidates.length });
    }
    if (i + 96 < candidates.length) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return { term, rows, hits, done: true, failed, warm, reused, unavailable };
}
