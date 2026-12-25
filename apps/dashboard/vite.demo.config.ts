import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The hosted demo: a static build where the API runs in the browser over a demo database
 * (`npm run build:demo`). Relative paths, so it works under any sub-path (e.g. GitHub Pages).
 */
export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: 'demo/public',
  define: { 'import.meta.env.VITE_NRS_DEMO': JSON.stringify('1') },
  resolve: {
    alias: {
      '@nrs/pipeline': fileURLToPath(new URL('./demo/pipeline-browser.ts', import.meta.url)),
    },
  },
  build: { outDir: 'dist-demo', emptyOutDir: true, target: 'es2022' },
});
