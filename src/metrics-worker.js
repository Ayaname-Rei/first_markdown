import { countWords, extractHeadings } from './markdown-meta.js';

self.onmessage = ({ data: { id, text } }) => {
  try {
    self.postMessage({ id, words: countWords(text), headings: extractHeadings(text) });
  } catch {
    self.postMessage({ id, failed: true });
  }
};
