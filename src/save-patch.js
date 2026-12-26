// Send one contiguous edit relative to the most recently acknowledged disk
// revision. Work from immutable snapshots inside the serialized save queue.
export function savePayload(before, after) {
  if (typeof before !== 'string' || before.length < 32768) return after;
  const limit = Math.min(before.length, after.length);
  let start = 0;
  let suffix = 0;
  while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  while (suffix < limit - start &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)) suffix++;
  // A changed emoji may share just one of its two UTF-16 code units.
  if (start && /[\uD800-\uDBFF]/.test(before[start-1])) start--;
  if (suffix && /[\uDC00-\uDFFF]/.test(before[before.length - suffix])) suffix--;
  if (start + suffix < 4096) return after;
  return { kind: 'splice', length: before.length, from: start, to: before.length - suffix,
    text: after.slice(start, after.length - suffix) };
}
