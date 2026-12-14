/**
 * Club_Space 版构建配置（上游的同名文件服务于部署到 puter.com，这里不适用）：
 *
 *  - `base: './'` **必须**：产物由后端按 /contacts/ 前缀托管，资源相对路径才不会
 *    去宿主根上找 /assets/。
 *  - 产物直接落到 server/public/apps/contacts/，与 `config.ts` 的 PORTED_APPS 对齐。
 *  - 上游的 puterLocalhost 插件（dev 时把 puter SDK 代理到本地）不需要：
 *    云 SDK 由宿主的垫片 /club/puter-club.js 提供。
 *  - dev 只代理 /api；垫片在前端自己的 public/club/ 里，代理反而会拿到旧副本。
 *  - 上游的 vitest 配置随之移除（devDependencies 里没有测试栈；上游自己的
 *    测试留在 git 历史里，谁要跑谁装）。
 */
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  base: './',
  build: {
    outDir: '../../server/public/apps/contacts',
    emptyOutDir: true,
    target: 'es2020',
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
})
