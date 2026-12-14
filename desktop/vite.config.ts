import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs so the built page also works from file:// inside Electron.
  base: './',
  server: { host: '127.0.0.1', port: 5178 },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'esnext',
    chunkSizeWarningLimit: 2000,
  },
});
