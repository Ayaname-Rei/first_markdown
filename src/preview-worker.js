import { markdownChunks } from './markdown-render.js';

self.onmessage = ({ data }) => {
  for (const chunk of markdownChunks(data, 160)) self.postMessage(chunk);
};
