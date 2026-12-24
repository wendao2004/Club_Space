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
