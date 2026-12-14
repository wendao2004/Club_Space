import { defineConfig } from 'vite';

/**
 * Presentation 构建配置（Club_Space 移植版）。
 *
 * 与上游的差异：去掉 `puterLocalhost` 开发插件、把 /api 与 /club 代理到宿主后端、
 * 产物直接落到 server/public/apps/presentation。
 */
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    cssTarget: 'safari15',
    outDir: '../../server/public/apps/presentation',
    emptyOutDir: true,
  },
  server: {
    port: 5263,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      // 共用垫片由宿主提供
      '/club': 'http://127.0.0.1:3000',
    },
  },
});
