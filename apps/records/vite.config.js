import { defineConfig } from 'vite';

/**
 * Records 构建配置（Club_Space 移植版）。
 *
 * 与上游的差异只有两点，且都是因为宿主换了：
 *
 *  - 去掉 `puterLocalhost` 开发插件 —— 上游用它在本地假装一朵 Puter 云；
 *    这里数据由我们自己的 Fastify 提供（见 src/data/club-backend.js）；
 *  - 产物直接落到 server/public/apps/records —— 与 dead-kill 相同的约定，
 *    服务端按前缀静态托管，构建完不需要再拷一次文件。
 */
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    cssTarget: 'safari15',
    outDir: '../../server/public/apps/records',
    emptyOutDir: true,
  },
  server: {
    port: 5261,
    strictPort: true,
    // 开发时把 /api 抹到宿主后端上；正式产物由宿主同源托管，不经过这里。
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.js'],
    setupFiles: ['tests/setup.js'],
  },
});
