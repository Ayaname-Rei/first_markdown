export function languageName(value) {
  const name = value?.trim().split(/\s+/)[0].toLowerCase();
  return /^[a-z0-9_#+.-]{1,40}$/.test(name || '') ? name : '';
}

export const syntaxNames = ['key', 'name', 'string', 'number', 'comment'];

// Clip a token spanning a hidden region instead of retokenizing the visible
// suffix without the preceding comment/string opener.
export function visitTokens(data, start, end, visit) {
  let left = 0;
  let right = data.length / 3;
  while (left < right) {
    const mid = (left + right) >> 1;
    if (data[mid * 3 + 1] <= start) left = mid + 1;
    else right = mid;
  }
  for (let i = left * 3; i < data.length && data[i] < end; i += 3) {
    visit(Math.max(data[i], start), Math.min(data[i + 1], end), data[i + 2]);
  }
}
