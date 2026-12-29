// Keep concurrent reads shared. Expire completed URLs independently, so
// activity on one image cannot pin other large images for the whole session.
export function mediaCache(limit, maxChars, lifetime = 60_000) {
  const entries = new Map();
  let timer;
  function sweep() {
    clearTimeout(timer);
    timer = undefined;
    let size = 0;
    const now = Date.now();
    for (const [key, entry] of entries) {
      if (entry.until <= now) entries.delete(key);
      else size += entry.chars;
    }
    let next = Infinity;
    for (const [key, entry] of entries) {
      if ((size > maxChars && entry.chars) || entries.size > limit) {
        entries.delete(key);
        size -= entry.chars;
      } else next = Math.min(next, entry.until);
    }
    if (next !== Infinity) {
      timer = setTimeout(sweep, Math.min(lifetime, next - now));
      timer.unref?.();
    }
  }
  function discard(key, task) {
    if (task && entries.get(key)?.task === task) {
      entries.delete(key);
      sweep();
    }
  }
  function get(key, create) {
    const existing = entries.get(key);
    if (existing && existing.until > Date.now()) {
      entries.delete(key);
      entries.set(key, existing);
      if (existing.until !== Infinity) existing.until = Date.now() + lifetime;
      return existing.task;
    }
    const task = create();
    const entry = { task, chars: 0, until: Infinity };
    entries.set(key, entry);
    if (entries.size > limit) sweep();
    task.then(url => {
      if (entries.get(key) !== entry) return;
      entry.chars = key.length + (url.size ?? url.length);
      entry.until = Date.now() + lifetime;
      if (entry.chars > maxChars) entries.delete(key);
      sweep();
    }, () => discard(key, task));
    return task;
  }
  return {
    get, discard,
    clear() {
      clearTimeout(timer);
      timer = undefined;
      entries.clear();
    },
  };
}
