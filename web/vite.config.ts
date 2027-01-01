import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // 开发时把 /api 代理到后端。生产环境由 Caddy 直接按路径分流，不走这里。
    proxy: {
      '/api': {
        target: process.env.WL_API_TARGET ?? 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
      // 移植应用是独立构建的静态产物，由后端按 /<name>/ 前缀托管。
      // 开发时也走代理而不是直连 3000：iframe 里的会话 cookie 必须是同源的，
      // 跨源时 SameSite=Lax 不发送，应用会一直停在"尚未登录"。
      ...Object.fromEntries(
        ['/records', '/documents', '/notes', '/presentation', '/pdf', '/spreadsheet', '/whiteboard'].map(
          (prefix) => [
            prefix,
            { target: process.env.WL_API_TARGET ?? 'http://127.0.0.1:3000', changeOrigin: false },
          ],
        ),
      ),
    },
  },
  build: {
    outDir: 'dist',
    // 多页入口：桌面/移动壳（index.html）+ TV 听歌房（tv/index.html）。
    // TV 端单独一个入口，不把桌面外壳打进电视的包，也方便壳子只加载 /tv/。
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        tv: fileURLToPath(new URL('./tv/index.html', import.meta.url)),
      },
    },
    // 桌面外壳不做首屏代码分割之外的优化：它是"一次加载、长期驻留"的应用，
    // 把每个应用都拆成独立 chunk 反而会让打开窗口时有等待感。
    chunkSizeWarningLimit: 1200,
  },
})
