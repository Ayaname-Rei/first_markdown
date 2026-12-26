import { syntaxTokens } from './syntax-tokens.js';

self.onmessage = ({ data: { id, text, language } }) => {
  try {
    const tokens = syntaxTokens(text, language);
    self.postMessage({ id, tokens, state: tokens ? 'ready' : 'plain' }, tokens ? [tokens.buffer] : []);
  } catch {
    self.postMessage({ id, state: 'error' });
  }
};
