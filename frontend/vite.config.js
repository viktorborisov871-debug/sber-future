import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const proxy = { '/api': 'http://127.0.0.1:8000' };
export default defineConfig({
  server: { proxy },
  preview: { proxy },
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        dashboard: fileURLToPath(new URL('./dashboard.html', import.meta.url)),
      },
    },
  },
});
