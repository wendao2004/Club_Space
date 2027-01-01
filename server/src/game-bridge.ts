/**
 * 把 dead_kill 射击游戏挂进宿主（Club_Space）。
 *
 * 三件事：/dead-kill/ 的静态资源、/dead-kill/ws/game 的 WebSocket 会话，
 * 以及"谁来玩"这件事 —— 直接复用宿主的 cookie 会话（currentUser）。
 *
 * ## 为什么游戏服务端是打包进来的，不是相对路径 import
 * 游戏仓库在 E: 盘、宿主在 D: 盘，Windows 上不存在跨盘相对路径：'../dead_kill/...'
 * 从 D: 出发只会解析到 D:/dead_kill（不存在）。备选的 junction / workspace link
 * 都会在宿主被单独部署到容器时断掉（容器里没有 E: 盘），所以改成用
 * scripts/build-dead-kill.mjs 配合 esbuild 打成 server/vendor/dead-kill/game.mjs：
 * 宿主自带一份可部署的产物，唯一外部依赖是 rapier（package.json 里有同名依赖）。
 *
 * ## 鉴权：fail closed
 * allowAnonymous 必须 false。游戏侧拿到 null 会以 4001 关掉连接，这是刻意的
 * 失败关闭：宁可"没登录进不去"，也不能"没登录也能进"。
 */

import fastifyStatic from '@fastify/static'
import fastifyWebsocket from '@fastify/websocket'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { currentUser } from './auth.ts'
import { registerGame, type GameAuthResult } from '../vendor/dead-kill/game.mjs'

/** 游戏前端产物（scripts/build-dead-kill.mjs 复制过来）。 */
const GAME_DIST = resolve(import.meta.dirname, '..', 'public', 'dead-kill')
const GAME_BUNDLE = resolve(import.meta.dirname, '..', 'vendor', 'dead-kill', 'game.mjs')

/**
 * 从宿主的 cookie 会话里取出玩家身份。
 *
 * currentUser 已经过滤掉"没登录 / 会话过期 / 账号非 active"，这里再挡一次
 * status 是防御性的：游戏连接一旦建立会活很久，身份判断出错等于放人进房间。
 * 昵称用 display_name 而不是 username —— username 是登录名的一半凭据，
 * 显示给同房间的其他人没有意义还有风险。
 */
export function authenticateWithHost(request: FastifyRequest): GameAuthResult | null {
  const user = currentUser(request)
  if (!user) return null
  if (user.status !== 'active') return null
  return { userId: user.id, nickname: user.display_name || user.username }
}

/**
 * 游戏插件的挂载点。在 index.ts 里用 app.register(bridgeGame) 调用。
 *
 * 产物缺失时只告警、不抛错 —— 聊天和文件这些主功能不能因为一个小游戏
 * 没构建就整个起不来。
 */
export async function bridgeGame(app: FastifyInstance): Promise<void> {
  if (!existsSync(GAME_BUNDLE) || !existsSync(GAME_DIST)) {
    app.log.warn({ GAME_BUNDLE, GAME_DIST }, 'dead-kill 产物缺失，跳过游戏挂载')
    return
  }

  // 游戏路由用 { websocket: true }，没有这个插件 Fastify 会直接抛
  // "websocket handler not supported"。插件只能装一次（重复 decorate 会抛
  // FST_ERR_DEC_ALREADY_PRESENT），投屏模块（screen-cast.ts）可能已经装过它。
  // 没装过时 maxPayload 与游戏侧的单帧上限对齐（game.ts 的
  // MAX_MESSAGE_BYTES = 4096），别让一个大包把堆打满；投屏侧自己会在收到
  // 消息后检查帧大小（game.ts 也自带 byteLength > 4096 的检查）。
  if (!app.hasDecorator('websocketServer')) {
    await app.register(fastifyWebsocket, { options: { maxPayload: 4096 } })
  }

  // 游戏页面必须带尾斜杠访问：index.html 里的资源是 './assets/...'，
  // 少了斜杠浏览器会把它们算到上一级（/assets/...），整页白屏。
  app.get('/dead-kill', async (_req, reply) => reply.redirect('/dead-kill/'))

  // ⚠️ 这是第二个 fastify-static 实例（第一个在 index.ts 里服务 web/dist）。
  // decorateReply 必须 false，否则它会在 reply 上再装一次 sendFile，
  // 启动时直接抛 FST_ERR_DEC_ALREADY_PRESENT。
  await app.register(fastifyStatic, {
    root: GAME_DIST,
    prefix: '/dead-kill/',
    decorateReply: false,
  })

  // registerGame 自己注册 /ws/game 与 /api/game/status，套上前缀后就是
  // /dead-kill/ws/game 与 /dead-kill/api/game/status —— 客户端用 BASE_URL
  // 推导出来的 ws 地址正好是前者。
  await app.register(
    async (scope) => {
      registerGame(scope, {
        authenticate: authenticateWithHost,
        allowAnonymous: false,
      })
    },
    { prefix: '/dead-kill' },
  )
}
