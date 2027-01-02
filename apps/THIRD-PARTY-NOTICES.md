# 移植应用：出处与许可

`apps/` 下的目录**不是本项目原创的代码**，是从
[HeyPuter/everything](https://github.com/HeyPuter/everything) 移植进来的上游应用。
本文件记录每个应用的出处、版本与许可证，供分发时核对。

| 目录 | 上游路径 | 许可证 | 本项目做的改动 |
| --- | --- | --- | --- |
| `records/` | `src/records/` | **MIT** | 加 `src/data/club-backend.js`；`main.js` 启动分支；`index.html` 去外网 SDK |
| `documents/` | `src/documents/` | **MIT** | `index.html` 换垫片；`vite.config.js` 产物路径（**JS 零改动**） |
| `notes/` | `src/notes/` | AGPL-3.0-only | 加 `src/data/club-backend.js`；`main.js` 启动分支；`index.html` 去外网 SDK |
| `presentation/` | `src/presentation/` | AGPL-3.0-only | `index.html` 换垫片；`vite.config.js` 产物路径（**JS 零改动**） |
| `pdf/` | `src/pdf/` | AGPL-3.0-only | `index.html` 换垫片；`vite.config.js` 产物路径（**JS 零改动**）；未构建 OCR 之外的协作/分享 |
| `spreadsheet/` | `src/spreadsheet/` | AGPL-3.0-only | `index.html` 换垫片；`vite.config.js` 产物路径；不构建协作 worker（**JS 零改动**） |
| `whiteboard/` | `src/whiteboard/` | AGPL-3.0-only | `index.html` 换垫片；`vite.config.js` 产物路径（**JS 零改动**） |

各应用的接入细节（用了垫片还是适配器、哪些能力没提供）见 `PORTING.md`；
`records/` 与 `documents/` 另有各自的 `PORTING.md`，因为它们的改动更深。

统一的上游版本：commit `43369a73bcbddb8baad7ca29d68956a9280e1e7b`（`main`）。

## 许可边界

项目本体是 MIT。移植进来的应用里：

- **MIT 的**（records、documents）与本项目同许可，可以自由混合；
- **AGPL-3.0-only 的**（notes、presentation、pdf、spreadsheet、whiteboard）
  保持原许可，各自目录下保留 `LICENSE` 原文。

这些 AGPL 应用是**独立构建、独立部署的聚合体**，不是与本项目链接的衍生作品：

- 它们各自有独立的 `package.json`、独立的 Vite 构建、独立的产物目录
  （`server/public/apps/<name>/`），与本项目的 Vue 前端没有代码级依赖；
- 本项目与它们之间唯一的耦合是**两个 HTTP 契约**：同源的
  `/api/<name>/*`（存储，实现见 `server/src/routes/app-storage.ts`）和
  宿主提供的 `window.puter` 垫片（`web/public/club/puter-club.js`）。
  这两处都是本项目自己写的 MIT 代码，且垫片只被上游代码**调用**，不含上游代码；
- 分发时（含对内网用户提供服务）这些 AGPL 应用的完整源码就在本仓库的
  `apps/<name>/` 下，未做任何隐藏修改 —— 满足 AGPL 的源码可得要求。

如果要移除 AGPL 依赖：删掉 `apps/<name>/` 与 `config.ts` 里 `PORTED_APPS`
对应的那一行即可，其余功能不受影响。


## esp32sim（浏览器内 ESP32 模拟器）

| 目录 | 上游 | 许可证 | 本项目做的改动 |
| --- | --- | --- | --- |
| `apps/esp32sim/` | [mikroverk/esp32sim](https://github.com/mikroverk/esp32sim) `8c40715`（0.5.0） | **MIT** | 仅保留 `web/` 静态快照并作为独立静态应用托管；补齐 ROM/xterm/WASM 运行时资源；过滤依赖未入库外部固件的演示；`.bin` 固件改名为 `.fwb` 避免下载管理器拦截；`tools/wasm-build.sh` 产物本地构建 |

esp32sim 的 `web/` 目录通过同源 iframe 在 `/esp32sim/` 下运行，不接入宿主的 `PORTED_APPS` 存储路由；上游 `LICENSE` 与 xterm.js 许可保留在 `apps/esp32sim/` 内。Mask ROM（espressif/esp-rom-elfs，Apache-2.0）与各演示固件的许可见 `apps/esp32sim/web/wasm/fw/public/*-NOTICE*`。


## Bento Slides（在线协作PPT）

| 目录 | 上游 | 许可证 | 本项目做的改动 |
| --- | --- | --- | --- |
| `apps/bento/` | [nyblnet/bento](https://github.com/nyblnet/bento) commit `5a06716`（v1.4.0） | **MIT** | 取上游 `slides` 的单文件产物 `Bento_Slides.bento.html` 作为 `web/index.html`（未改动其 JS）；作为静态应用托管在 `/bento/`（无存储路由），宿主加窗口包装与 `/bento/*` 的 CSP 例外 |

- 对应源码：https://github.com/nyblnet/bento （MIT）；上游许可原文见 `apps/bento/LICENSE`。
- 单文件内嵌第三方组件：reveal.js、Moveable、Selecto（MIT）；Fraunces、Instrument Sans（SIL OFL 1.1）；Lucide（ISC，部分图标衍生自 Feather，MIT）。完整声明写在产物文件头部的 NOTICE 块里。
- 协作中继（`wss://sync.bento.page`）与更新检查（`bento.page`）是上游默认服务，不属于本项目组件；内网无外网时仅本地编辑/演示可用。

## TypeWords（打字背单词，GPL-3.0）

| 目录 | 上游 | 许可证 | 本项目做的改动 |
| --- | --- | --- | --- |
| `apps/typewords/` | [zyronon/TypeWords](https://github.com/zyronon/TypeWords) commit `2365041420a50c4dc1c598a46b9527fbc5ee84e7`（2026-12-16） | **GPL-3.0-only** | 静态 SPA 化（`ssr:false`、`/typewords/` baseURL、根路由重定向 `/words`）；内联脚本/importmap 外置以兼容 CSP；移除统计/推广/外链发音，改用 Web Speech TTS；移除 Supabase 同步，接入 WebLearning `/api/typewords/sync` 与按用户隔离本地存储；保留原 4 套词库并转换为 TypeWords JSON，新增 `CET6_T.json`、`KY_T.json`、`CODER_T.json`、`MYSQL_T.json` |

- **对应源码**：`apps/typewords/upstream/` 为修改后的完整 TypeWords 源码（含上游 `LICENSE`），`apps/typewords/web/` 为预构建静态产物（含 `LICENSE`、`SOURCE.txt`）；集成说明与修改清单见 `apps/typewords/README.md`。
- **GPL 边界**：TypeWords 是独立构建、独立部署的 GPL-3.0 静态应用（`/typewords/`），通过同源 iframe 与宿主页面交互，不把其代码并入 `web/src` 的 MIT 前端；分发本仓库/镜像时保留 `apps/typewords/upstream/LICENSE` 与 `web/LICENSE`。
- **词库**：`CET6_T.json` / `KY_T.json` 来自本项目原有 `web/src/lib/dicts/gen-cet6.ts`、`gen-ky.ts`（ECDICT，MIT，github.com/skywind3000/ECDICT）；`CODER_T.json` / `MYSQL_T.json` 来自原手写词库。`CET4_T.json`、`NCE_1` 文章/音频及 `public/imgs`、`public/sound` 其他素材来自 TypeWords 上游仓库，其各自版权/许可请参见上游仓库与 `apps/typewords/upstream/`；如需再分发上游未明确许可的词典正文/音频/图片，请先向上游确认授权。
- **图标与依赖**：静态产物包含 TypeWords 使用的开源 npm 依赖与 Iconify 图标集（MIT / Apache-2.0 / BSD / CC-BY-4.0 等，具体见 `apps/typewords/upstream/package.json` 与 `apps/typewords/upstream/LICENSE`）；已剥离第三方统计脚本（51.la / 百度统计 / Umami）与小程序推广弹窗，并移除 `mini.png` / `zhifubao.png` / `weixin.png` 等个人收款与推广图片；其余界面图标与分享图仍来自上游 `upstream/public/imgs`。

## Ohmwork（交互式电子电路学堂）

| 目录 | 上游 | 许可证 | 本项目做的改动 |
| --- | --- | --- | --- |
| `apps/ohmwork/` | [linjiejim/ohmwork](https://github.com/linjiejim/ohmwork) commit `e0c4e432713b6b37bc264dd6bccaef478af72651`（2026-12-25） | **MIT** | 构建前缀 `/ohmwork/`（`vite.config.ts` 的 `base`）；路由加 `basename`；`index.html` 的内联主题脚本外置为 `public/theme-init.js` 以通过宿主严格 CSP；作为纯静态应用托管在 `/ohmwork/`（无存储路由、无登录/统计），宿主加窗口包装与 `/ohmwork/*` 的 `connect-src` 例外（只放行 `api.deepseek.com`） |

- 上游源码：https://github.com/linjiejim/ohmwork （MIT）；上游许可原文见 `apps/ohmwork/LICENSE`。
- 相对上游的全部源码改动收敛在 `apps/ohmwork/upstream.patch`（3 个文件 + `public/theme-init.js`），`apps/ohmwork/web/` 是对应构建产物，`apps/ohmwork/README.md` 记录重新构建步骤与运行边界。
- 课程与交互组件依赖的开源库（React、Vite、Tailwind CSS、KaTeX、three.js、Lucide、Radix UI、MDX、mermaid 等）与字体（Inter，SIL OFL 1.1）在构建时打入产物；上游共用的课程壳 `jim-learn` 为 MIT。拆板子课程中改绘自厂家设计文件的部分沿用原许可，写在各课末尾的「图从哪来」。
