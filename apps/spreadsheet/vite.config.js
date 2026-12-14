import { defineConfig } from 'vite';

/**
 * Spreadsheet 构建配置（Club_Space 移植版）。
 *
 * 与上游的差异：
 *
 *  - 去掉 `puterLocalhost` 开发插件（只改开发地址用）；云端 SDK 换成宿主提供的
 *    垫片 /club/puter-club.js，见 index.html。
 *  - 产物直接落到 server/public/apps/spreadsheet，与 records / documents 同一约定。
 *  - **不跑** `vite.worker.config.js`。那个构建产出的是「协作房间」worker，要
 *    部署到用户自己的 Puter 账号上才能用；这里没有 Puter worker 平台，协作本来
 *    就不提供（见 PORTING.md）。上游的 `build` 脚本会先跑它，这里已从脚本里去掉。
 */
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    cssTarget: 'safari15',
    // SheetJS is ~1 MB of source and only needed when a file is read or
    // written, so io.js imports it dynamically; the warning threshold is
    // raised so that intentional chunk does not trip the build.
    chunkSizeWarningLimit: 1200,
    outDir: '../../server/public/apps/spreadsheet',
    emptyOutDir: true,
  },
  server: {
    port: 5266,
    strictPort: true,
    // 开发时把接口抹到宿主后端；垫片 /club/puter-club.js 在前端自己的 public 里，
    // 由 vite 直接服务，不要代理（否则会拿到 web/dist 的旧副本）。
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
