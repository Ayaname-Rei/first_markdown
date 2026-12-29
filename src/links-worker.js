import { extractLinks, linkParser } from './link-reader.js';

const parser = linkParser();
self.onmessage = ({ data: { path, text, revision, scanning } }) => {
  const result = { path, revision, scanning };
  try { result.links = extractLinks(path, text, parser); }
  catch { result.failed = true; }
  self.postMessage(result);
};
