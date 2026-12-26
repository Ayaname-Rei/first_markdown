import { analyzeMarkdown } from './markdown-meta.js';

self.onmessage = ({ data: { id, text } }) => {
  try {
    self.postMessage({ id, ...analyzeMarkdown(text) });
  } catch {
    self.postMessage({ id, failed: true });
  }
};
