import { defineConfig } from 'vite';

// Relative base so the same build works on itch.io (served from a sub-folder)
// and on GitHub Pages (served from /<repo>/).
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
  },
});
