import { defineConfig } from 'vite';

// base './' so the same build works at a Netlify URL, a deploy preview, itch.io and a claude.ai artifact.
export default defineConfig({
  base: './',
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
