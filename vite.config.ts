import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The game's own files in public/assets keep their names, so a host may cache them (the portfolio caches
// every .webp for a year). Each URL carries a hash of its file instead: a rebuilt asset gets a new URL.
function assetHashes(): Record<string, string> {
  const dir = 'public/assets';
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir)) out[f] = createHash('sha256').update(readFileSync(`${dir}/${f}`)).digest('hex').slice(0, 10);
  return out;
}

// The page starts every download the game needs before its script has even arrived: the portrait the loading screen
// shows (in index.html itself, so it is up at once), and the models and light the script will ask for, at the same
// URLs, so the script finds them already on their way (src() in main.ts builds the same ones).
function preloads(hash: Record<string, string>): { tag: string; attrs: Record<string, string | boolean>; injectTo: 'head-prepend' }[] {
  const url = (f: string) => `assets/${f}?v=${hash[f]}`;
  const out: { tag: string; attrs: Record<string, string | boolean>; injectTo: 'head-prepend' }[] = [];
  const link = (f: string, as: string, extra: Record<string, string | boolean> = {}) => {
    if (hash[f]) out.push({ tag: 'link', attrs: { rel: 'preload', href: url(f), as, ...extra }, injectTo: 'head-prepend' });
  };
  link('keyart.webp', 'image', { fetchpriority: 'high' });
  link('arena.glb', 'fetch', { crossorigin: 'anonymous' });
  link('vela.glb', 'fetch', { crossorigin: 'anonymous' });
  link('vela_rig.json', 'fetch', { crossorigin: 'anonymous' });
  link('roy.glb', 'fetch', { crossorigin: 'anonymous' });
  link('roy_rig.json', 'fetch', { crossorigin: 'anonymous' });
  link('env.hdr', 'fetch', { crossorigin: 'anonymous' });
  link('backdrop.webp', 'image', { crossorigin: 'anonymous' }); // TextureLoader asks for it with CORS
  return out;
}

// base './' so the same build works at a Netlify URL, a deploy preview, a portfolio sub-path, itch.io and a claude.ai artifact.
export default defineConfig({
  base: './',
  define: { __ASSET_HASH__: JSON.stringify(assetHashes()) },
  plugins: [
    {
      name: 'preload-assets',
      transformIndexHtml(html) {
        const hash = assetHashes();
        return { html: html.replace('%KEYART%', `assets/keyart.webp?v=${hash['keyart.webp'] ?? ''}`), tags: preloads(hash) };
      },
    },
    {
      // an empty host map, so hosts that serve every file type don't log a 404 for it (see load() in main.ts)
      name: 'empty-hosted-map',
      apply: 'build',
      generateBundle() { this.emitFile({ type: 'asset', fileName: 'assets/hosted.json', source: '{}\n' }); },
    },
  ],
  build: {
    target: 'es2022',
    // hashed bundles go to /bundle (cached forever); /assets holds the game's own models, which keep their names
    assetsDir: 'bundle',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : undefined) },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
  },
});
