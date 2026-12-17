import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173 },
  // three.js + the letter font is ~170 kB gzipped in one chunk; that's expected.
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
});
