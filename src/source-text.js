// CodeMirror Text is an immutable, structurally shared tree. Hold the tree
// from the exact transaction until a consumer needs text. A save queued
// before a later keystroke must never read the live editor at flush time.
export function sourceSnapshot(doc, separator) {
  let text;
  return {
    toString() {
      if (text === undefined) {
        text = doc.sliceString(0, doc.length, separator);
        doc = null;
      }
      return text;
    },
  };
}
