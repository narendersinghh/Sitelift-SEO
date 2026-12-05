import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

// `npm run dev` serves the UI; run `npm run build && npm run api` in another terminal for the PHP API.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, '.') } },
  server: { proxy: { '/api': 'http://127.0.0.1:8099' } },
  build: { chunkSizeWarningLimit: 600, rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom'] } } } }
});
