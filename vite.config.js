import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';

// Only the square visible in the welcome window is needed at runtime.
// Match background-position: 92% center, downsampling only for standard DPI.
async function prepareLandscape() {
  const dir = 'src/assets/.home';
  await mkdir(dir, { recursive: true });
  const original = sharp('src/assets/landscape.png');
  const { width, height } = await original.metadata();
  const left = Math.round((width - height) * .92);
  const square = original.extract({ left, top: 0, width: height, height });
  await Promise.all([
    square.clone().resize(540).webp({ quality: 92 }).toFile(dir + '/landscape.webp'),
    square.webp({ quality: 95 }).toFile(dir + '/landscape-hd.webp'),
  ]);
}

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: {
    // The offline CSP only accepts same-origin fonts. Inlining tiny
    // wordmark and fallback subsets as data URLs silently drops them.
    assetsInlineLimit(file) {
      if (/\.woff2?$/i.test(file)) return false;
    },
  },
  plugins: [
    react(),
    {
      // For file associations, let Chromium fetch and compile the editor
      // alongside the entry chunk. Keep the home entry completely lazy.
      name: 'direct-document-preload',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        const entry = bundle['index.html'];
        const runtime = Object.values(bundle).find(chunk =>
          chunk.type === 'chunk' && chunk.facadeModuleId?.endsWith('/src/editor-runtime.jsx'));
        if (!entry || !runtime) this.error('Missing direct document entry or editor module');
        const link = '<link rel="modulepreload" crossorigin href="./' + runtime.fileName + '">';
        this.emitFile({ type: 'asset', fileName: 'document.html',
          source: String(entry.source).replace('</head>', link + '\n  </head>') });
      },
    },
    { name: 'welcome-assets', buildStart: prepareLandscape },
    {
      name: 'offline-content-policy',
      apply: 'build',
      transformIndexHtml() {
        return [{
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'",
          },
          injectTo: 'head-prepend',
        }];
      },
    },
  ],
});
