import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// One port only: the portal server (server.js, port 5173) serves the built files from ../dist and owns /api.
// There is no separate Vite dev server or proxy. `npm run dev` runs `vite build --watch`, which rebuilds ../dist on every
// save; refresh the browser on http://localhost:5173 to see the change.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2022', sourcemap: false },
});
