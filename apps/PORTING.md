# 移植应用：共用架构

`apps/` 下七个应用来自同一个上游仓库，移植方式也收敛成了**同一套三件套**。
新加一个应用前先读这一页，能省掉重复踩坑。

| 应用 | 目录 | 许可 | 接入方式 |
| --- | --- | --- | --- |
| 数据表 | `records/` | MIT | 后端适配器（`data/club-backend.js`） |
| 文档 | `documents/` | MIT | puter 垫片（零 JS 改动） |
| 笔记 | `notes/` | AGPL | 后端适配器（`data/club-backend.js`） |
| 演示 | `presentation/` | AGPL | puter 垫片（零 JS 改动） |
| PDF | `pdf/` | AGPL | puter 垫片（零 JS 改动） |
| 表格 | `spreadsheet/` | AGPL | puter 垫片（零 JS 改动） |
| 白板 | `whiteboard/` | AGPL | puter 垫片（零 JS 改动） |

## 各应用的具体差异

接入方式只有两类，但每个应用总有一两处「它自己的东西」。改之前先看这一列，
能避免把某个应用的特殊处理当成通用规则复制走。

| 应用 | 接入 | 需要特别注意的 |
| --- | --- | --- |
| 数据表 | 适配器 | 上游自带 `backend.kind` 抽象，我们只是第四份实现；445 个上游单测原样保留 |
| 文档 | 垫片 | 产物 26MB（字体 17MB + 同义词库 2.8MB）；`FOLDER` 是 `Documents` |
| 笔记 | 适配器 | 与 records 同构（`backend.js` + `kind`），无垫片 |
| 演示 | 垫片 | 首屏会等 SDK 最多 8 秒，垫片是同步的，`index.html` 里直接兑现 `__puterSettled` |
| PDF | 垫片 + `data-env="app"` | OCR 资源（wasm + 英文模型 15MB）由 `vite.config.js` 的 `closeBundle` 从 `node_modules` 拷到 `ocr/`；`pdfjs/` 5MB 同理；`FOLDER` 是 `PDF Editor` |
| 表格 | 垫片 + `data-env="app"` | 上游 `build` 会先跑 `vite.worker.config.js` 构建协作 worker，已从脚本里去掉；`FOLDER` 是 `Spreadsheets`；主包 4MB（SheetJS + 公式引擎） |
| 白板 | 垫片 | 本地数据在 IndexedDB，云端只是镜像；与项目原有的「白板」（服务端场景 + SSE 同步）并存 |

`FOLDER` 必须与上游 `lib/puter.js` 里的常量一致，否则「另存为」会把文件写到
应用自己的列表看不见的地方。三个带 `FOLDER` 的应用都通过 `data-folder` 传。

## 一、先判断属于哪种类型

打开上游的 `src/`，找**平台封装的集中点**。上游这个仓库的写法很统一，只有两类：

**A. 有 `lib/puter.js` / `cloud.js` / `storage.js` 这类封装层** → 用垫片，**零 JS 改动**。

判据：`grep -rn "typeof puter\|globalThis.puter" src/` 只在一两个文件里出现。
封装层内部只读全局 `puter`，所以只要在 `main.js` 之前放一个形状相同的
`window.puter`，整个应用就以为自己在 Puter 上跑。

**B. 有 `data/backend.js` 这类「后端接口 + 多份实现」** → 加第四份实现。

判据：文件顶部有 `read/write/list/...` 的接口注释，下面跟着 `puterBackend` /
`memoryBackend` / `indexedDB` 几份实现。这时只需照着接口写一份 `clubBackend`，
再在 `main.js` 的 `boot()` 里加一个分支。

两种都要在 `boot()` 里**排在 `typeof puter === 'undefined'` 之前**，否则会先撞上
上游的「连不上 Puter」错误页。

## 二、垫片：一份，宿主提供

`web/public/club/puter-club.js`（随前端产物发布到 `/club/puter-club.js`）。

```html
<script src="/club/puter-club.js" data-app="documents"></script>
```

三个可选属性，后两个只有部分应用需要：

| 属性 | 作用 | 用它的应用 |
| --- | --- | --- |
| `data-app` | 接口前缀 `/api/<app>`，不给就取地址第一段 | 全部 |
| `data-env="app"` | 让上游以为自己在**桌面窗口**里：隐藏「退出登录」、账号菜单降级成只读、标题栏那个指向 `puter.com/embed/apps` 的「应用」按钮自己站开（外网 iframe，内网打不开） | pdf、spreadsheet |
| `data-folder="PDF Editor"` | 应用自己的文件目录名，只有「另存为」用它；必须与上游 `lib/puter.js` 的 `FOLDER` 常量一致，否则另存的文件不在应用自己的列表里 | pdf、spreadsheet |

`data-env` 默认是 `web`：不是所有应用在 `app` 环境下都更好（有的会去接管窗口
关闭按钮），所以逐应用显式选择，不全局改。

- **必须放在 `main.js` 之前**，且是普通脚本（不是 module）：要保证在任何模块求值
  之前 `window.puter` 就存在。
- **必须用绝对路径**。放各应用自己的 `public/` 会变成五份互相漂移的实现；
  而且 Vite 只把 `public/` 下的文件原样搬进产物，放 `src/` 或 `dev/` 会出现
  「HTML 里引用了、产物里没有」的白屏（documents 第一次就是这么坏的）。
- 提供：`fs`（read/readdir/read/write/delete/rename/stat/mkdir/getReadURL）、
  `kv`、`auth`、`ui`、`env`、`exit`。
- `ui` 里还有两个**本机与存储之间的桥**，pdf / spreadsheet 的导入导出靠它们：
  - `showOpenFilePicker`：`<input type=file>` 选文件 → 传进 `_imports/` →
    返回带 `path` 的 FSItem。不能直接返回浏览器的 `File`，因为上游拿到
    `item.path` 后还会再 `fs.read(path)` 读一遍。取消时**返回 null 而不是抛错**
    （两个调用方都是 `if (!item) return` 的写法）。落 `_imports/` 是为了不混进
    应用自己的文件列表。
  - `showSaveFilePicker`：写进 `data-folder` 指定的目录（`?dedupe=1`）**并**触发
    一次浏览器下载 —— 内网用户没有别的办法把文件拿出系统。
- **刻意不提供**：`ai` / `hosting` / `email` / `workers`。上游全用
  `typeof puter?.ai?.chat === 'function'` 探测，对象不存在时对应按钮自动消失。
  给假实现会让用户以为能用 —— 这比没有更糟。
- 有个特例：presentation 用 `window.__puterSettled` 让首屏最多等 SDK 8 秒。
  垫片是同步加载的，所以它的 `index.html` 里直接
  `window.__puterSettled = Promise.resolve(true)`，首屏不会白等。

## 三、存储：一套接口，按名字挂 N 份

`server/src/routes/app-storage.ts` 的 `registerAppStorage(app, name)`，
由 `routes/ported-apps.ts` 按 `config.ts` 的 `PORTED_APPS` 名单逐个登记：

```
GET/PUT/DELETE /api/<name>/blob/*     读 / 写（?dedupe=1 避重名、?overwrite=0 撞名报错）/ 删
POST           /api/<name>/copy       { from, to }
POST           /api/<name>/rename     { from, name }
GET            /api/<name>/list       ?path=
GET            /api/<name>/stat       ?path=
GET            /api/<name>/space
GET/PUT        /api/<name>/kv/:key
```

落盘：`data/<name>/<userId>/`，kv 在 `data/<name>-kv/<userId>/`。

`PORTED_APPS` 是**唯一名单**：静态托管（`/<name>/`）、SPA 兜底的例外、存储路由
三处都读它。所以不可能出现「页面挂上了但存储没挂」这种半拉子状态。加应用只改这一处。

## 四、构建与托管

- 各应用的 `vite.config.js`：`base: './'`（**必须**，否则资源会去宿主根上找
  `/assets/`）、`outDir: '../../server/public/apps/<name>'`、`emptyOutDir: true`、
  dev 时把 `/api` 代理到 3000。**`/club` 不要代理** —— 垫片在前端自己的
  `public/club/` 里，dev 时由 vite 直接服务；代理到 3000 会拿到 `web/dist` 里
  的旧副本（dev 常常没重新构建）。
- `pnpm build` = 前端 + `pnpm build:apps`（`--filter "./apps/*" build`）。
- Docker：构建阶段 `COPY apps ./apps` 后跑 `pnpm build:apps`；运行阶段
  `COPY --from=build /app/server/public/apps ./server/public/apps` ——
  `COPY server ./server` 拿的是构建上下文里的 server，**不含** build 阶段写进去的产物。
- 窗口宿主统一用 `web/src/components/PortedAppFrame.vue`：同源 iframe +
  「产物没构建」的提示卡（后端对未构建的 `/<name>/` 返回 404，据此判断）。

## 五、已知的共同边界

- **主题不跟随桌面**：每个应用有自己的亮/暗切换，各自存 localStorage。
- **没有实时协作**：上游的协作跑在 Puter 的 worker 平台上，要接得自己实现
  Yjs 服务端 + 鉴权，是独立工程。
- **没有 AI**：`puter.ai` 相关功能全部消失（续写、翻译、配图、朗读）。
- **文件不进文件区**：`data/<name>/` 与 `data/files`（内容寻址的用户文件区）分开，
  理由见 `apps/records/PORTING.md`。

## 六、上游更新怎么跟

```sh
git clone --filter=blob:none --no-checkout https://github.com/HeyPuter/everything.git /tmp/up
cd /tmp/up && git sparse-checkout init --cone && git sparse-checkout set src/<app> && git checkout

diff -ru --exclude=node_modules /tmp/up/src/<app>/src apps/<app>/src
```

用垫片接入的应用（documents / presentation / pdf / spreadsheet / whiteboard），
这个 diff **应该为空** —— 我们没改过它们的 JS。非空就是上游自己改了，直接同步。
用适配器接入的（records / notes），diff 里只有 `club-backend.js` 与 `main.js`
的 `boot()` 分支，其余照上游走。

真正需要保住的是 `src/` 之外的三处：`index.html` 的脚本引用、
`vite.config.js` 的产物路径、`package.json` 的依赖裁剪。
