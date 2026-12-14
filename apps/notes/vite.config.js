import { defineConfig } from 'vite';

/**
 * Notes 构建配置（Club_Space 移植版）。
 *
 * 与上游的差异只有三处：去掉 `puterLocalhost` 开发插件、把 /api 代理到宿主
 * 后端、产物直接落到 server/public/apps/notes（与 records / documents 同一约定）。
 */
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    cssTarget: 'safari15',
    chunkSizeWarningLimit: 900,
    outDir: '../../server/public/apps/notes',
    emptyOutDir: true,
  },
  server: {
    port: 5231,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
