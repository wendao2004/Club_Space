# 文档（Documents）移植说明

本目录是上游应用的源码，**不是自己写的**。改它之前先读这一页。

## 出处

| 项 | 值 |
| --- | --- |
| 上游 | <https://github.com/HeyPuter/everything> |
| 路径 | `src/documents/` |
| 版本 | commit `43369a73bcbddb8baad7ca29d68956a9280e1e7b` |
| 许可 | MIT（见本目录 `LICENSE`，版权归 Puter Technologies Inc.） |

## 为什么是它

办公类七个应用里，`documents` 是**除 records 之外唯一 MIT 授权**的
（spreadsheet / notes / pdf / whiteboard / presentation 都是 AGPL-3.0-only，
搬进来会把整个项目拖成 AGPL）。它和项目里原有的「文档编辑」（`DocEditorApp.vue`，
926 行 Vue + 轻量 docx 读写）不冲突，定位不同：

| | 文档编辑（原有） | 文档（本次移植） |
| --- | --- | --- |
| 入口 | 文件管理器双击 `.docx` | 桌面图标 / 开始菜单 |
| 实现 | Vue 组件 + `lib/docx.ts` | 独立应用，canvas 排版引擎（403 个文件） |
| 能力 | 快速改字、保存 | 分页、样式、表格、页眉页脚、目录、批注、邮件合并、导出 PDF |

## 改了什么

**上游一行 JS 都没改。** 这是本次移植和 records 最大的区别，原因值得记下来：

上游把所有平台调用收在 `src/lib/puter.js` 一个文件里，而那个文件只读全局
`puter`（`const sdk = () => typeof puter !== 'undefined' ? puter : null`）。
所以只要在 `main.js` 之前放一个**形状相同的 `window.puter`**，整个应用就会
以为自己在 Puter 上跑。上游自己也是这么调试的（`dev/puter-mock.js` 是它的
内存版 mock，本次移植的模板）。

改动只有三处，全在入口与构建：

| 文件 | 改动 |
| --- | --- |
| `public/puter-club.js` | **新增**。服务端版 `puter`：`fs` / `kv` / `auth` / `ui` 走同源 `/api/documents`。 |
| `index.html` | 删掉外网 Puter SDK 与 Plausible 统计脚本，换成上面的垫片；标题描述改中文。 |
| `vite.config.js` | 去掉两个开发插件，只留 `index.html` 入口，产物输出到 `server/public/apps/documents`。 |

垫片为什么放 `public/` 而不是 `src/` 或 `dev/`：它是**普通脚本**（不是 ES 模块），
要保证在任何模块求值之前跑完；而 Vite 只把 `public/` 下的文件原样搬进产物，
放别处会出现「HTML 里引用了、产物里没有」的白屏（这个坑踩过一次）。

配套的宿主侧：

| 位置 | 作用 |
| --- | --- |
| `server/src/routes/documents.ts` | 声明 `/api/documents/*`（实现在 `routes/app-storage.ts`） |
| `server/src/config.ts` | `DOCUMENTS_DIST`，并加进 `PORTED_APPS` |
| `server/src/index.ts` | 按 `PORTED_APPS` 循环挂载 `/<name>/` |
| `web/src/apps/DocumentsApp.vue` | 窗口宿主（与 records 共用 `components/PortedAppFrame.vue`） |
| `scripts/documents-test.mjs` | 存储层 HTTP 测试（列目录 / 避重名 / 改名 / 隔离） |

## 数据存在哪

```
data/documents/<userId>/Documents/<名字>.docx      文档本体
data/documents/<userId>/<其它目录>/                 应用内的其它文件夹
data/documents-kv/<userId>/<key>.json               主题、最近打开等小设置
```

`.docx` 是真的 OOXML 包，能直接拷到别处用 Word 打开 —— 上游的取舍是
「文档就是文件」，这里保留了这个性质。与 records 一样**不进**文件区的
`blobs`/`nodes`（理由见 `apps/records/PORTING.md`）。

## 没有移植的能力

`puter` 垫片刻意不提供这四块，上游的 `canUseAi()` / `canHost()` 等探测到
对象不存在，会把对应按钮从界面上隐藏（不会报错）：

| 缺的能力 | 影响的功能 |
| --- | --- |
| `puter.ai` | 智能续写、润色、翻译、生成配图、朗读 |
| `puter.hosting` | 「发布成网页」（`*.puter.site`） |
| `puter.email` | 用 Puter 邮箱发信 |
| `puter.workers` + `collab/` | **多人同时编辑同一份文档** |

协作没移植的原因和 records 一样：上游的协作房间跑在 Puter 的 worker 平台上，
要接就得自己实现一套 Yjs 服务端 + 鉴权，那是独立工程。当前行为：单机编辑完全
正常，分享入口点了会提示连不上。

另外 `puter.fs` 没有 **uid**（Puter 的跨改名稳定文件 id），上游用它判断
「文件被改名了要不要跟过去」，拿不到时退回按路径判断 —— 行为正确，只是少一个便利。

## 怎么升级

```sh
git clone --filter=blob:none --no-checkout https://github.com/HeyPuter/everything.git /tmp/up
cd /tmp/up && git sparse-checkout init --cone \
  && git sparse-checkout set src/documents/src src/documents/public src/documents/index.html \
  && git checkout

diff -ru --exclude=node_modules /tmp/up/src/documents/src apps/documents/src
```

判定标准：`src/` 下的 diff **应该为空**（我们没改过上游 JS）。非空说明上游
自己改了，直接同步过来即可。真正需要保住的是 `public/puter-club.js`、
`index.html` 的脚本引用、`vite.config.js` 的产物路径 —— 这三处在 `src/` 之外，
不会被上面的 diff 碰到。

`public/` 上游有 30MB（字体、词典、同义词库、测试夹具）。这里删掉了
`public/fixtures`（8.8MB，测试用），其余保留 —— 拼写检查与字体回退都要用。

## 已知边界

- **主题不跟随桌面**：它有自己的亮/暗切换，存在 `documents:theme`。
- **首屏是"新建文档"**，文档列表在 `#/home`。
- 上游有 13780 个文件（含测试与夹具），这里只搬了 `src` + `public`，**没有搬测试**
  （上游测试依赖 playwright 与 fixtures，跑通它的成本高于收益）。
- 打开大文档时引擎是动态加载的（`lib/engine.js`），首屏不受 403 个引擎文件拖累。
