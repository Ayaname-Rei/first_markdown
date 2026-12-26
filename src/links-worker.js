import { extractLinks } from './link-reader.js';

self.onmessage = ({ data: { path, text, revision, scanning } }) => {
  const result = { path, revision, scanning };
  try { result.links = extractLinks(path, text); }
  catch { result.failed = true; }
  self.postMessage(result);
};
