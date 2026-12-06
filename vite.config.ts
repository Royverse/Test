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

// base './' so the same build works at a Netlify URL, a deploy preview, a portfolio sub-path, itch.io and a claude.ai artifact.
export default defineConfig({
  base: './',
  define: { __ASSET_HASH__: JSON.stringify(assetHashes()) },
  plugins: [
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
