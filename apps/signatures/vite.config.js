/**
 * Club_Space 版构建配置（上游的同名文件服务于部署到 puter.com，这里不适用）：
 *
 *  - `base: './'` **必须**：产物由后端按 /signatures/ 前缀托管，资源相对路径才不会
 *    去宿主根上找 /assets/。
 *  - 产物直接落到 server/public/apps/signatures/，与 `config.ts` 的 PORTED_APPS 对齐。
 *  - 上游的 puterLocalhost 插件（dev 时把 puter SDK 代理到本地）不需要：
 *    云 SDK 由宿主的垫片 /club/puter-club.js 提供。
 *  - dev 只代理 /api；垫片在前端自己的 public/club/ 里，代理反而会拿到旧副本。
 *  - 上游的 vitest 配置随之移除（devDependencies 里没有测试栈；上游自己的
 *    测试留在 git 历史里，谁要跑谁装）。
 */
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: {
    outDir: '../../server/public/apps/signatures',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: {
        // 应用本体 + 外部签署人落地的独立页（sign.html 不在 index 的引用链里，
        // 不显式声明入口 vite 就不会构建它）。
        main: resolve(import.meta.dirname, 'index.html'),
        sign: resolve(import.meta.dirname, 'sign.html'),
      },
    },
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
})
