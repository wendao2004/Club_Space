# dead_kill 小游戏部署说明

把 Three.js 射击游戏 [dead_kill](../../dead_kill)（本机路径 `E:/GithubProject/dead_kill`）挂在宿主
Club_Space 的 `/dead-kill/` 子路径下。游戏与宿主**同进程、同端口**：静态资源走 fastify-static，
对局走 `/dead-kill/ws/game` 的 WebSocket，鉴权复用宿主的 cookie 会话。

## 一句话：改了游戏之后怎么同步

```powershell
cd D:/GithubProject/WebLearning
node scripts/build-dead-kill.mjs
```

这一个脚本做三件事（幂等，可反复跑）：

1. 在 `E:/GithubProject/dead_kill/client` 里 `vite build`（**不传 --base**：
   `client/vite.config.ts` 里 base 是 `./`，产物是相对路径，放在任何子前缀下都对）。
2. 把 `client/dist` 复制到 `server/public/dead-kill/`（顺手删掉 `*.map`）。
3. 用 esbuild 把 `dead_kill/server/src/game.ts` 打成 `server/vendor/dead-kill/game.mjs`。

脚本开头会自检：`index.html` 里若有以 `/` 开头的绝对资源路径就直接失败退出
（那种产物放到 `/dead-kill/` 下整页 404）。

环境变量 `DK_SRC` 可以改游戏仓库位置（默认 `E:/GithubProject/dead_kill`）。

## 为什么游戏服务端是打包进来的

游戏仓库在 **E: 盘**、宿主在 **D: 盘**，Windows 上不存在跨盘相对路径：
`'../dead_kill/server/src/game.ts'` 从 `D:/GithubProject/WebLearning` 出发只会解析到
`D:/GithubProject/dead_kill`（不存在），实测 `ERR_MODULE_NOT_FOUND`。

剩下的两条路都不好：

- 目录 junction / pnpm workspace link 到 `E:`：本地能跑，但宿主一旦被单独部署到容器
  （`node src/index.ts`，容器里没有 E: 盘）启动就崩。
- 复制整份游戏源码进宿主：等于维护第二份真相，`@dk/shared` 这类 workspace 依赖还要重写。

所以选择 esbuild 单文件产物：宿主自带一份**可部署**的 `game.mjs`（约 80KB），
唯一外部依赖是 `@dimforge/rapier3d-compat`（`server/package.json` 里已有，与游戏同版本 0.21.0；
rapier 自带 wasm，打进 bundle 只会变成几 MB base64，所以保持 external）。

代价：**游戏改完必须重跑一次 `node scripts/build-dead-kill.mjs`**，否则宿主跑的是旧逻辑。

## 注册了哪些路由

| 路径 | 来源 | 说明 |
| --- | --- | --- |
| `GET /dead-kill/` | fastify-static（root `server/public/dead-kill`，prefix `/dead-kill/`，`decorateReply: false`） | 游戏首页 |
| `GET /dead-kill/assets/*` | 同上 | 游戏 JS/CSS |
| `GET /dead-kill` | `game-bridge.ts` 里的一行 302 | 跳转到 `/dead-kill/`（少了尾斜杠相对资源会算错层级） |
| `GET /dead-kill/api/game/status` | `registerGame`（前缀 `/dead-kill`） | 协议版本/世界数，无需登录 |
| `WS /dead-kill/ws/game?match=..&v=2` | 同上 | 对局连接 |

宿主原有路由一个没动：`GET /` 仍是 `web/dist` 的 SPA（实测 200）。

**第二个 fastify-static 必须 `decorateReply: false`** —— 否则它会重复装饰 `reply.sendFile`，
启动时抛 `FST_ERR_DEC_ALREADY_PRESENT`。

## 鉴权怎么接的

`server/src/game-bridge.ts` 里的 `authenticateWithHost(request)`：

```ts
const user = currentUser(request)          // server/src/auth.ts:175，解析 wl_session cookie
if (!user) return null                     // 没登录 / 会话过期 → 拒绝
if (user.status !== 'active') return null  // 防御性再挡一次（currentUser 已过滤）
return { userId: user.id, nickname: user.display_name || user.username }
```

- `registerGame` 的 `allowAnonymous` 写死 **false**，`authenticate` 必给 —— 这是刻意的 fail closed：
  没登录就是进不去，绝不为了"能跑"改成匿名。
- 昵称用 `display_name` 而不是 `username`：username 是登录名的一半凭据，不该给同房间的人看。
- 协议版本取 `dead_kill/shared/src/constants.ts` 的 `PROTOCOL_VERSION`（当前 **2**），
  ws 地址里的 `v=` 必须与之相等，否则服务端 `close(4001, 协议版本不匹配)`。
- 客户端从**页面目录**推导 socket 地址（`client/src/net.ts`：`location.pathname` 去掉最后一段），
  页面在 `/dead-kill/` 下时自动是 `/dead-kill/ws/game`，在 `/` 下时是 `/ws/game`，无需额外配置。

## 实测记录（2026-xx，端口 4111，临时数据目录）

```
GET /                              -> 200
GET /dead-kill/                    -> 200   index.html 引用 ./assets/...（相对路径 4 条）
GET /dead-kill (无尾斜杠)          -> 302 -> /dead-kill/
GET /dead-kill/assets/index-*.js   -> 200
GET /dead-kill/api/game/status     -> 200   {"ok":true,"protocolVersion":2,"tickRate":60,"snapshotRate":20}
WS 匿名 + Hello                    -> close 4001 "未登录"   （fail closed 生效）
WS 已登录(cookie) + Hello          -> 收到 25 字节 welcome，头 02 01 00 3c 14 ...（Welcome / playerId=1 / tickRate=60）
```

## 回滚

游戏是**纯增量**，回滚 = 摘掉挂载点，不影响宿主其它功能：

1. `server/src/index.ts` 删除 `import { bridgeGame } from './game-bridge.ts'` 与
   `await app.register(bridgeGame)`（注释块 `---- 小游戏 dead_kill ----` 就是位置）。
2. 删除 `server/src/game-bridge.ts`、`server/vendor/dead-kill/`、`server/public/dead-kill/`、
   `scripts/build-dead-kill.mjs`。
3. 可选：`pnpm --filter @wl/server remove @fastify/websocket @dimforge/rapier3d-compat`，
   `pnpm remove -w esbuild`。

只想临时关掉游戏又不想动代码：删掉 `server/vendor/dead-kill/game.mjs`（或
`server/public/dead-kill/`）即可 —— `bridgeGame` 发现产物缺失只 `log.warn` 然后跳过，
宿主照常启动。

## 已知限制

- `server/vendor/dead-kill/game.d.mts` 是**手工维护**的类型声明，只覆盖 `registerGame` 的签名；
  游戏侧 `GameOptions` 变了要同步改它（否则 typecheck 骗人）。
- 游戏进程内的世界（Rapier World）占 8~20MB，宿主容器 512MB 上限下建议只开 1~2 个 match。
- 断线重连、战绩存档仍由游戏侧负责，宿主只提供身份。
