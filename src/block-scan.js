// Marked calls every block start hook with the entire unparsed suffix.
// A paragraph ends at a blank line. Include its final newline for delimiters
// (e.g. display math) that require a following line break.
export function paragraphStart(pattern) {
  return (source) => {
    const end = source.search(/\n[ \t]*\n/);
    return (end < 0 ? source : source.slice(0, end + 1)).search(pattern);
  };
}
