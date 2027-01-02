# 在线协作PPT（Bento Slides）

上游：[nyblnet/bento](https://github.com/nyblnet/bento) · **MIT** · 版本 **1.4.0**（commit `5a06716`，2027-01-01）。

一份自包含的单文件演示文稿：编辑器、演示模式、图表、动画、评论、PDF 导出都在一个 `.bento.html` 里，浏览器打开即是软件；联网时还可用端到端加密中继做多人实时协作。

## 接入方式

- `web/index.html` 是上游 `slides` 的单文件产物 `Bento_Slides.bento.html`，**未改动其 JS**。
- `build.mjs` 原样复制到 `server/public/apps/bento/`，由 `server/src/config.ts` 的 `STATIC_APPS` 按 `/bento/` 托管；不注册 `/api/bento/*` 存储路由。
- 宿主窗口：`web/src/apps/BentoApp.vue`（`PortedAppFrame` 同源 iframe `/bento/`），应用 id `bento`，名称「在线协作PPT」，图标「演示屏」。
- **生产 CSP**：单文件用一段内联 `<script>` 引导解压运行时，且协作/更新检查会连 `bento.page`、`sync.bento.page`。`deploy/Caddyfile` 为 `/bento/*` 单独放开 `script-src 'unsafe-inline'` 与对应 `connect-src`；其余路径仍是严格策略。

## 上游产物怎么重建

上游要求 Node 24（见其 `.nvmrc`）：

```sh
cd slides && npm ci
npx tsc -b
SINGLEFILE=1 npx vite build --outDir dist-single
mv dist-single/index.html dist-single/Bento_Slides.bento.html
node ../scripts/postbuild-compress.mjs dist-single/Bento_Slides.bento.html --codec lzma --encoding b91
```

（`npm run build:single` 的 `SINGLEFILE=1 npm …` 前缀在 Windows cmd 下不可用，按上面逐条执行即可。）

当前产物：`web/index.html`，887,364 字节，SHA-256 `296d72f2589c415db3ab6bf7ae616b67bac1c04e8c7c46361e24839f461550f4`。

## 能做什么 / 边界

- 打开即编辑器（自带起始演示与模板）：编辑 → 保存走浏览器文件保存（File System Access API，同源 iframe 内可用；被拦时回落为下载 `.bento.html`），保存出的文件自包含、可离线双击打开。
- 协作：文档里点「共享」后把房间信息写进文件，双方凭同一份文件入会；端到端加密（AES-GCM），密钥只在文件里。默认中继是上游的 `wss://sync.bento.page`（Cloudflare Worker），**本仓库不自建**；内网无外网时仅本地编辑/演示可用。
- 未做：与文件区 / `@node` 直通、`data/files` 持久化、`/api/bento/*` 存储。Bento 的保存模型是「改写自身文件」，和 Puter 垫片那套不兼容，要另做宿主适配（见 `kernel/src/save.ts` 的 `showSaveFilePicker` polyfill 约定）。

## 许可

- Bento / bento-slides：MIT，见 `LICENSE`。
- 单文件内嵌：reveal.js、Moveable、Selecto（MIT），Fraunces、Instrument Sans（SIL OFL 1.1），Lucide 图标（ISC）；文件头部自带完整 NOTICE 块。
