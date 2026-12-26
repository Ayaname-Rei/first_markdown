// Retain paths only. Content and scroll positions belong to the normal open flow.
export const emptyNavigation = { back: [], current: null, forward: [], recent: [] };

export function visitDocument(history, path, direction) {
  const { back, current, forward } = history;
  if (current === path) return history;
  // The last five other pages stay available even when a new jump forks the trail.
  const recent = path ? [path, ...history.recent.filter(p => p !== path)].slice(0, 6) : history.recent;
  const push = (stack) => current ? [...stack.slice(-79), current] : stack;
  if (direction === 'back' && back.at(-1) === path) {
    return { back: back.slice(0, -1), current: path, forward: push(forward), recent };
  }
  if (direction === 'forward' && forward.at(-1) === path) {
    return { back: push(back), current: path, forward: forward.slice(0, -1), recent };
  }
  return { back: push(back), current: path, forward: [], recent };
}

// Removing a page between two visits to the same document joins those visits.
export function remapNavigation(history, map) {
  const current = history.current && map(history.current);
  function remap(stack) {
    const next = [];
    for (const path of stack) {
      const mapped = map(path);
      if (mapped && mapped !== next.at(-1)) next.push(mapped);
    }
    if (next.at(-1) === current) next.pop();
    return next;
  }
  const recent = [...new Set(history.recent.map(map).filter(Boolean))];
  return { back: remap(history.back), current, forward: remap(history.forward), recent };
}
