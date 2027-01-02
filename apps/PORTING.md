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

## 静态托管类移植应用（非 HeyPuter）

- `apps/esp32sim/`：[mikroverk/esp32sim](https://github.com/mikroverk/esp32sim)（MIT），纯静态 WASM 模拟器。
- `apps/bento/`：[nyblnet/bento](https://github.com/nyblnet/bento)（MIT），单文件演示文稿（Bento Slides）。`web/index.html` 是上游 `slides` 的单文件产物 `Bento_Slides.bento.html`（未改上游 JS），`build.mjs` 复制到 `server/public/apps/bento/`，由 `STATIC_APPS` 按 `/bento/` 托管；宿主窗口 `web/src/apps/BentoApp.vue`，应用 id `bento`，名称「在线协作PPT」。单文件用内联引导脚本解压运行时、协作中继在 `wss://sync.bento.page`，所以 `deploy/Caddyfile` 为 `/bento/*` 单独放开了 `script-src 'unsafe-inline'` 与对应 `connect-src`（全站唯一例外）。
- `apps/typewords/`：[zyronon/TypeWords](https://github.com/zyronon/TypeWords)（**GPL-3.0-only**），Nuxt 4 预构建静态 SPA；`upstream/` 保留对应源码、`web/` 为预构建产物、`build.mjs` 复制到 `server/public/apps/typewords/`。由 `server/src/config.ts` 的 `STATIC_APPS` 托管并配置 `spaFallback: '200.html'`；宿主入口 `web/src/apps/TypingApp.vue` 仅用 `PortedAppFrame` 打开 `/typewords/words/`。同步 API `/api/typewords/sync`（`server/src/routes/typewords.ts`，schema v27）与用户隔离的本地存储见 `apps/typewords/README.md`。
- `apps/ohmwork/`：[linjiejim/ohmwork](https://github.com/linjiejim/ohmwork)（MIT），React 19 + Vite 的交互式电子电路课程站；`web/` 为预构建产物（多页 SPA，每个页面各一份 HTML），`build.mjs` 复制到 `server/public/apps/ohmwork/`，`upstream.patch` 记录相对上游的全部改动。由 `STATIC_APPS` 托管并配置 `spaFallback: 'index.html'`；宿主入口 `web/src/apps/OhmworkApp.vue` 用 `PortedAppFrame` 打开 `/ohmwork/`。纯本地（localStorage），无存储路由与登录；AI 助教由读者自备 DeepSeek key 直连，`deploy/Caddyfile` 为 `/ohmwork/*` 单独放开 `connect-src https://api.deepseek.com`（`script-src` 不比默认策略宽）。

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

## 七、文件直达（`@node` 直通）与汉化层

这两块是"把移植应用当成主力应用用"时补的，都不改上游 JS。

### 7.1 `@node/<文件id>/<名字>`：应用直接读写文件区里的那份文件

文件管理器双击 `.docx` / `.xlsx` / `.pdf` 时，**不再**复制一份进应用目录，而是
把文件区节点的 id 编成 `@node/<id>/<名字>` 通过 `?file=` 交给应用：

```
文件管理器 openEditor()  →  args.file = "@node/n_xxx/报告.docx"
  → PortedAppFrame 把 ?file= 拼到 iframe 地址
  → 垫片 /club/puter-club.js 读 ?file=，先 stat 拿到 FSItem
  → 调上游注册的 ui.onItemsOpened / ui.onLaunchedWithItems
  → 应用按 path 打开；保存时 fs.write(同一 path)
  → 服务端 routes/app-storage.ts 认出 @node 前缀
  → 读 openNodeStream / 写 replaceNodeContent（原地改写，id 名字位置权限都不变）
```

为什么不是"复制一份再打开"：那样文件区里那份**再也不是被编辑的那份**，用户
改完保存后文件管理器里看到的还是老内容 —— 除非再同步回去，而"什么时候同步、
冲突怎么办"会变成第二个协作问题。直通之后只有一个真相。

代价与边界：应用内的"删除"会**真的删掉**文件区里那个 node（否则两边各说各话）；
个人空间里的文件别人读写一律 403；`..`、绝对路径、空段在 `safeRel` 就拒掉。

### 7.2 运行期汉化：引擎 + 每应用字典（全量机翻）

上游除 spreadsheet 外都没有 i18n（英文写死在代码里）。汉化做成宿主侧的
**运行期替换器**，两个文件一组：

```html
<script src="/club/zh-cn-<app>.js" defer></script>   <!-- 该应用的词表 → window.__ZH_DICT__ -->
<script src="/club/zh-cn.js" data-app="<app>" defer></script>   <!-- 引擎 -->
```

- **引擎**（`web/public/club/zh-cn.js`，16K）：通用词 COMMON、只读说明词表
  READONLY、插值 PATTERNS、MutationObserver 引擎。所有应用共用。
- **字典**（`web/public/club/zh-cn-<app>.js`）：该应用自己的词表。**按应用拆分**
  是刻意的 —— 全量词表有约 2.6 万条（documents 6 千、whiteboard 6.7 千），
  打包成单文件 1.6MB，每个应用都要加载别人的词条；拆开后最重的白板也只有
  404K，三个协作应用不到 100K。

词表来源分两档，字典文件里用分隔注释标明：

1. **手工校对**：引擎的 COMMON 与早期补的核心界面词条（约 340 条）；
2. **全量机翻**：从源码提取界面文案（prose 形状过滤：拒 SVG 路径、字体名、
   CSS 值、HTTP 状态、代码碎片），经 translate.googleapis.com 批量翻译
   （25981 条，占位符校验、无 CJK 丢弃），未逐条人工校对。

引擎只翻**完全匹配**的文本节点，所以机翻错翻的代价只是"某条文案读着别扭"，
不会破坏逻辑；上游改文案时命中不到就显示英文，同样不会坏。

三条红线不变：跳过 `contenteditable` / `input` / `canvas` / `svg` /
`role=grid|textbox` / `td` / `th`（那是用户数据，曾把表格里的 "Page 3"
翻成"第 3 页"的教训）；只改可见文本与 `title`/`placeholder`/`aria-label`
这类说明性属性；从不改 `value`。

表格**不用**这套：上游自带官方简中（`src/locales/zh-Hans`），宿主只在地址上
加 `?lang=zh-Hans`，质量比任何翻译都高。


### 7.3 三条打开入口共用一张表（`web/src/lib/open-with.ts`）

双击、右键「打开方式…」、把文件**拖进应用窗口**，三条入口都查同一张表：

- **mime 说了算**：`docx/xlsx/pptx/pdf` 四种内容类型直接路由。`text/csv`、
  `text/markdown` 刻意不路由 —— 它们一直以来的双击行为是「预览」，改成进应用
  是行为回归；想用工作簿/笔记打开它们，走「打开方式」或拖放（看的是 `accepts`）。
- **mime 含糊才看扩展名**：OOXML 是 zip 容器，首条目大时嗅探会落到
  `application/zip`（线上真出现过一份这样的 docx）。这种文件按扩展名兜底。
  mime 明确给出别的类型时**绝不**看扩展名 —— 名字叫 `报表.pdf` 的 HTML 必须
  继续被当成它真实的样子。
- 服务端嗅探窗口从 4KB 放到 64KB（`files.ts` + `mime.ts` 两处），新上传的
  OOXML 不再误判成 zip；已入库的错误 mime 由上面的扩展名兜底接着。

拖放进窗口的实现要点：拖拽悬停时 `dataTransfer` **读不到内容**，所以文件
元数据放在 `stores/fileDrag.ts`（文件管理器 `dragstart` 写入）；窗口内容是
iframe，drag 事件会被 iframe 的文档吃掉，所以拖拽期间窗口上盖一层投放遮罩
（`WindowFrame.vue` 的 `window__drop`）—— 这和窗口拖动时盖 `window__shield`
是同一个坑的两个面。文件管理器自己的窗口不盖（它内部还要拖文件进文件夹）。

### 7.4 「只读打开」横幅与投递回执

两个"打开了但用不了"的坑，宿主都给出明确的中文说明：

- **只读打开**：docx 里有编辑器还不能无损保存的内容（文本框、图表、修订……）
  时，上游**故意**只读打开 —— 宁可不能改，也不能保存一次毁掉内容。宿主
  （`PortedAppFrame.vue`）扫 iframe 里稳定的语义结构（`details.preview-features`
  和含 "read-only" 的句子），弹出横幅：说明原因 + 列出具体特性（配合汉化层
  的 READONLY 词表）+ 「下载原件」按钮。
- **文件没被接收**：垫片投递后会把结果 `postMessage` 回宿主
  （`{ type: 'wl-launch', ok }`）；8 秒没人注册回调或 stat 失败也算没送达。
  宿主弹出横幅建议「右键『打开方式』换个应用」。

## 九、管理协作类七个应用（日历/通讯录/维基/任务/会议/问卷/签名）

第二批移植（上游仓库根 LICENSE 是 **MIT**，全部沿用，无 AGPL 负担）。与办公类
最大的差别：它们的数据层几乎全在 **puter.kv** 上（contacts 甚至只有 kv），
文件用得很少 —— 所以垫片这轮补的是 kv，不是 fs。

### 9.1 垫片新增的能力

- **`kv.list(pattern, returnValues)`**：contacts 的 `kv.list('contact:*', true)`
  是它的主存储读取路径。服务端新增 `GET /api/<name>/kv` 全量端点，通配符过滤
  在垫片里做（个人规模几百条，不值得服务端做 glob）。
- **kv 键名放行冒号**：键会拼进文件名，旧白名单只许 `[A-Za-z0-9_-]`。现在放行
  `:` `.` `@` `~`，禁 `/` `\` 和 `..`。
- **kv 键编码进文件名**：`contact:<uuid>.json` 这种名字在 **Windows 上是 ADS
  流** —— 写入"成功"、单键读写正常，唯独 readdir 列不出，`kv.list` 静默丢数据
  （本机测试当场抓到）。落盘名改为 `encodeURIComponent(key)` 再手动补编码
  `:`；`%` 先被编码，往返可逆；旧数据（无冒号键）文件名不变。
- **`kv.del` 改用 DELETE**（旧实现写 null，null 值会留在列表里，现在服务端
  列表也跳过 null，双保险）。
- **应用间互调的桩**：calendar/contacts/tasks 有"服务协议"（互相拉起后台服务），
  桩让 `launchApp`/`parentApp` 返回 null、`showWindow`/`hideWindow` 为空操作 ——
  应用在 `env === 'web'` 下本来就不走这条路，桩只是让探测不出错。
- 顶层补了 `args: {}`。

### 9.2 刻意不提供、由上游降级的（都有 typeof 守卫）

| 能力 | 用在哪 | 降级表现 |
| --- | --- | --- |
| `puter.email` | calendar 邀请邮件、signatures 发起签署 | 对应功能提示不可用，改用手动分享 |
| `puter.workers` | calendar 预约页 / rsvp、survey 对外收集、meetings 房间状态 | 对外发布类功能隐藏 |
| `puter.peer` | meetings 音视频信令 | 多人会议创建会失败；议程/纪要等本地功能正常 |
| `puter.ai.chat` | contacts 智能录入、survey AI 起草 | 按钮自动隐藏 |
| `ui.contextMenu` | calendar/contacts 右键 | 上游探测到没有会用**自带的 DOM 菜单**兜底（所以刻意不给桩） |

### 9.3 构建上的两个特例

- **signatures** 有第二个入口 `sign.html`（外部签署人的落地页），vite 配置里
  显式声明了 `rollupOptions.input`，否则产物里没有它。
- **meetings** 的 mediapipe / 噪声抑制 wasm 全部经 `?url` 导入由 vite 打进产物
  （~14MB），不连 CDN。

### 9.4 桌面与开始菜单

日历 / 通讯录 / 维基 / 任务清单进桌面（`协作` 分组）；会议 / 问卷 / 签名只在
开始菜单。任务清单的 id 是 `tasks-ported`：桌面上已有一个叫「任务」的轻量
应用（`jobs`），名字错开避免混淆。托管路径仍是 `/tasks/`，与注册表 id 无关。


## 十、加新移植应用的检查单（踩过的坑都在这）

1. `server/src/config.ts` 的 `PORTED_APPS` 加一行（静态托管 / SPA 兜底例外 /
   存储路由三处都读它）；
2. **`deploy/Dockerfile` 的逐应用 package.json COPY 加一行** —— 漏了它，容器里
   `pnpm install` 不装依赖，`build:apps` 报 `vite: not found`（calendar 那批
   犯过一次，镜像构建白跑一轮）；
3. `web/src/apps/registry.ts` 加条目 + 宿主组件；
4. `index.html` 换垫片（或写适配器）、`vite.config.js` 产物路径、多入口的
   显式声明 `rollupOptions.input`；
5. `scripts/ported-apps-test.mjs` 的 APPS 加一行（页面 / 外网 / 存储往返自动覆盖）；
6. 关于页与 ui-smoke 的注册表断言同步（capItems 数、registryNames）。

上游整合类功能（worker / peer / email / ai）一律不提供，靠上游的 typeof
守卫自动降级 —— 给假实现比没有更糟。
