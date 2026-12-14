# 数据表（Records）移植说明

本目录是上游应用的源码，**不是自己写的**。改它之前先读这一页。

## 出处

| 项 | 值 |
| --- | --- |
| 上游 | <https://github.com/HeyPuter/everything> |
| 路径 | `src/records/` |
| 版本 | commit `43369a73bcbddb8baad7ca29d68956a9280e1e7b` |
| 许可 | MIT（见本目录 `LICENSE`，版权归 Puter Technologies Inc.） |

上游说得很清楚：Records 处于 alpha，功能会变，数据也可能丢。所以这里的定位是
**能用的工具，不是归档系统**；重要内容请用应用内的「Download a backup」导出。

## 为什么是它

办公类一共七个应用，最后选了 Records，理由是三条硬指标：

1. **许可证兼容**。本项目是 MIT，Records 也是 MIT。而 spreadsheet / notes /
   pdf / whiteboard / presentation 都是 **AGPL-3.0-only** —— 搬进来会把整个
   项目的授权拖成 AGPL（自托管对内网提供服务也算"网络使用"）。
   documents 是 MIT 但 748 个源文件、367MB，不是一个量级的工程。
2. **它自带后端抽象**。`src/data/backend.js` 已经把存储抽成
   `read / readBlob / write / stat / remove / copy / space` 七个方法，
   并且已经有三份实现（Puter 云 / 内存 / IndexedDB）。换宿主只要加第四份，
   不用动业务代码。
3. **补齐了真实的空白**。项目里已有文档、表格、白板，唯独没有"带字段类型、
   能跨表关联、同一份数据换视图看"的东西。

## 改了什么

只有三处，都在存储与启动链路上，业务代码一行没动：

| 文件 | 改动 |
| --- | --- |
| `src/data/club-backend.js` | **新增**。第四份后端实现，走同源 `/api/records`。 |
| `src/main.js` | `boot()` 里插入一段：优先认宿主会话（`/api/bootstrap`），再退回上游的 Puter 分支。 |
| `index.html` | 删掉外网 `<script src="…puter…">`；标题与描述改中文。 |

配套的宿主侧：

| 位置 | 作用 |
| --- | --- |
| `server/src/routes/records.ts` | `/api/records/blob/*`、`copy`、`space`、`kv/:key` |
| `server/src/config.ts` | `RECORDS_DIST`，指向 `server/public/apps/records` |
| `server/src/index.ts` | 注册路由 + 按 `/records/` 前缀托管产物 |
| `web/src/apps/RecordsApp.vue` | 窗口里的同源 iframe 宿主 |
| `web/src/apps/registry.ts` | 桌面/开始菜单条目 |
| `scripts/records-test.mjs` | 存储层 HTTP 测试（权限、穿越、隔离） |

`vite.config.js` 也改了：去掉上游的 `puterLocalhost` 开发插件，产物直接输出到
`server/public/apps/records`（与 dead-kill 同一个约定）。

## 数据存在哪

```
data/records/<userId>/index.json                  数据表清单
data/records/<userId>/bases/<id>/base.json        表结构与视图
data/records/<userId>/bases/<id>/t/<t>/<n>.json   记录，按 2000 条一块
data/records/<userId>/files/<att>/<name>          附件
data/records-kv/<userId>/<key>.json               主题之类的小设置
```

刻意**不进**文件区的 `blobs` / `nodes`：那套是"有权限、可分享、可审计"的用户
文件，数据表的内部文件不是用户眼里的文件，混进去只会让文件管理器里多出一堆
看不懂的路径。代价是这部分不参与文件区的容量统计，所以单给了一个 `/space`。

## 怎么升级

不要直接覆盖。上游还在 alpha，改动很密，覆盖会把上面那三处改回来。

```sh
# 1. 拉上游最新
git clone --filter=blob:none --no-checkout https://github.com/HeyPuter/everything.git /tmp/up
cd /tmp/up && git sparse-checkout init --cone && git sparse-checkout set src/records && git checkout

# 2. 看上游改了什么
diff -ru --exclude=node_modules --exclude=dist /tmp/up/src/records apps/records

# 3. 把上游的改动挑进来，保住 club-backend.js / main.js 的 boot 分支 / index.html
```

判定标准：`git diff` 里出现 `club-backend`、`clubSession`、`/api/records`
的那几行必须留着。其余照上游走。

## 已知边界

- **主题不跟随桌面**。它有自己的亮/暗切换，存在 `records:theme`。
- **没有实时协作**。上游的协作层绑在 Puter 的 KV/FS 上，这次没有移植；
  两个人同时改同一张表，后保存的覆盖先保存的（应用内有本地 journal 兜底）。
- **没有进文件区**，所以没有"在文件管理器里双击打开一个数据表"这条路径。
- 上游自带 445 个单元测试，其中几条是性能断言（"30,000 个选项要快"），
  在负载高的机器上会偶发失败 —— 与移植改动无关。
