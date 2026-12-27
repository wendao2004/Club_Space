# TypeWords（打字背单词）

上游：[zyronon/TypeWords](https://github.com/zyronon/TypeWords) · GPL-3.0 · 集成版本 commit `2365041420a50c4dc1c598a46b9527fbc5ee84e7`（2026-12-16）。

用 Nuxt 4 写的英语单词练习工具：跟打、默写、自测、听写、记忆曲线复习、文章练习、错题/收藏/已掌握、键盘音效与快捷键等。本项目将它作为独立静态应用托管在 `/typewords/`，替换原有的自定义「打字背单词」界面，桌面壳与本机客户端通过同源 iframe 打开。

## 目录

- `web/`：**预构建静态产物**（`nuxt generate` 生成，已做 CSP 后处理），`build.mjs` 把它复制到 `server/public/apps/typewords/`。Docker 构建不会重新装 Nuxt 依赖。
- `upstream/`：修改后的完整 TypeWords 源码（GPL-3.0 对应源码，含 `LICENSE`），供审阅与重新构建使用；不参与 Docker 构建。
- `build.mjs` / `package.json`：按 WebLearning 移植应用约定输出到 `server/public/apps/typewords/`。

## 与上游相比的改动

1. **静态 SPA 适配**：`nuxt.config.ts` 设 `ssr: false`、`app.baseURL = '/typewords/'`、移除 nginx/Netlify 之外不存在的 book 预渲染规则；根路由 `/` 重定向到 `/words`；`favicon`、`/libs`、`/sound`、`/imgs` 等根相对资源统一加 base 前缀；Setting 页的 `location.href='/words'` 与 Logo 跳转改回应用内路由。
2. **生产 CSP 兼容**：上游输出含内联 `importmap`、内联 `window.__NUXT__` 脚本；`scripts/postprocess-static.mjs` 将内联可执行脚本外置、移除 importmap（并把 `#entry` 说明符改为相对入口 chunk）。无需放宽 Caddy 的 `script-src 'self' 'wasm-unsafe-eval'`。
3. **内网离线/隐私**：移除 `public/libs/t.js`（第三方统计注入）与 service-worker 注册；移除推广弹窗 `MiniProgram`；单词发音不再请求 `dict.youdao.com`，改用浏览器/系统 TTS（Web Speech API，英音/美音对应 en-GB/en-US）；去掉首页远程 Google 字体（首页已改为重定向）。
4. **WebLearning 账号隔离与跨设备同步**：
   - `app/plugins/00.club-scope.client.ts` 在应用初始化前请求 `/api/auth/me`，按用户隔离 IndexedDB（`typewords-keyval-<userId>`）与 localStorage 前缀，同一浏览器切换账号不会串数据；未登录时使用匿名本地库。
   - 新增同源同步接口 `/api/typewords/sync`（服务端 `server/src/routes/typewords.ts`，表 `typewords_sync` schema v27）：按用户保存 `dict` / `setting` / `practice_word` / `practice_article` 四个状态槽位；客户端 `app/core/utils/club-sync.ts` 接入上游现有的时间戳/版本比较逻辑，替代上游默认的 Supabase（无鉴权、全站共享行）同步。未登录时仍可纯本地使用。
   - 仍保留上游的手动导出/导入 ZIP 备份能力。
5. **词库保留与汉化**：在 TypeWords 自带 CET-4（2607 词）与 NCE1 文章基础上，把原 WebLearning 打字词库转换为 TypeWords 格式：CET-6、考研英语、程序员 API/工程词汇、MySQL INSERT 语句（共 5 个词库，见 `web/list/word.json`）。TypeWords 自身已有完整中文界面（默认 `zh`）。

## 重新构建（需要网络与足够内存）

```bash
# 1. 在 upstream/ 安装依赖（Node 24，pnpm 9/10 均可；目录已带 packages 配置）
cd apps/typewords/upstream
pnpm install --frozen-lockfile --registry=https://registry.npmmirror.com
ORIGIN=https://wl-nas.tail41ea86.ts.net:8443 pnpm generate
node scripts/postprocess-static.mjs .output/public
# 2. 更新预构建产物（保留已有 LICENSE / SOURCE.txt 可重新拷入）
cp -r .output/public/. ../web/
cp LICENSE ../web/LICENSE
# 3. 回到仓库根构建并验证
node apps/typewords/build.mjs
```

> 注：`pnpm-workspace.yaml` 里追加了 `packages: ["."]` 以兼容 pnpm 9 的锁文件解析；上游 `package.json` 使用 `nuxt ^4.2.1`，实际锁到 4.5.2。

## 许可

TypeWords 采用 **GPL-3.0**（见 `upstream/LICENSE`）。`web/` 是它的静态构建产物；按 GPL-3.0 要求在仓库中同时保留完整对应源码 `upstream/` 与改动说明（本文件）。分发本项目时请保留 `upstream/LICENSE` 及本说明。词库/音频/图标等第三方内容许可见 `upstream/public` 与上游仓库说明；`web/list/word.json` 中 `cet6`/`kaoyan`/`coder`/`mysql` 由本项目旧词库（ECDICT / 手写内容）转换而来。
