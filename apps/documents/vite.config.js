import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

/**
 * Documents 构建配置（Club_Space 移植版）。
 *
 * 与上游的差异，都是因为宿主换了：
 *
 *  - 去掉 `puterLocalhost` 与 `collabDevServer` 两个开发插件。前者只是把
 *    开发地址改成 *.puter.localhost，后者在 Vite 里跑一个进程内的协作房间
 *    服务；这里没有 Puter 的 worker 平台，协作本来就不提供（见 PORTING.md）。
 *  - 只保留 index.html 一个入口。上游还构建 playground.html / mirror.html，
 *    那是它的调试页面，对部署没有意义。
 *  - 产物直接落到 server/public/apps/documents，与 dead-kill / records 同一约定。
 */
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    cssTarget: 'safari15',
    outDir: '../../server/public/apps/documents',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
      },
    },
  },
  server: {
    port: 5262,
    strictPort: true,
    // 开发时把 /api 抹到宿主后端；正式产物同源托管，不经过这里。
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
