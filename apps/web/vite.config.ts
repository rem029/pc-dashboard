// Web UI build. Core serves apps/web/dist (one origin: cookies + WebSocket just work, no dev proxy).
// Dev: `vite build --watch` runs in the tmux session (scripts/dev.sh); reload the browser after a change.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        login: resolve(import.meta.dirname, 'login.html'),
      },
    },
  },
});
