import { resolve } from 'node:path';

import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  css: {
    preprocessorOptions: {
      scss: {
        additionalData: (content: string, filepath: string) =>
          filepath.includes(`${resolve(import.meta.dirname, 'src')}/`)
            ? `@use "@vben/styles/global" as *;\n${content}`
            : content,
        api: 'modern-compiler',
      },
    },
  },
  plugins: [vue()],
  build: {
    rollupOptions: {
      input: {
        admin: resolve(import.meta.dirname, 'admin.html'),
        assets: resolve(import.meta.dirname, 'assets.html'),
        approvals: resolve(import.meta.dirname, 'approvals.html'),
        available: resolve(import.meta.dirname, 'available.html'),
        dashboard: resolve(import.meta.dirname, 'dashboard.html'),
        index: resolve(import.meta.dirname, 'index.html'),
        login: resolve(import.meta.dirname, 'login.html'),
        rooms: resolve(import.meta.dirname, 'rooms.html'),
      },
    },
  },
  resolve: {
    alias: { '#': resolve(import.meta.dirname, 'src') },
    conditions: ['development'],
  },
  server: {
    fs: { allow: [resolve(import.meta.dirname, '../..')] },
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
});

