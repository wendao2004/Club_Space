/**
 * server/vendor/dead-kill/game.mjs 的类型声明（手工维护，不参与构建）。
 *
 * game.mjs 由 scripts/build-dead-kill.mjs 从游戏仓库打包而来，只导出
 * registerGame。签名对应 dead_kill/server/src/game.ts 的 GameOptions，
 * 改了那边要同步改这里。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'

export interface GameAuthResult {
  userId: string
  nickname: string
}

export interface GameOptions {
  authenticate?: (request: FastifyRequest) => GameAuthResult | null
  allowAnonymous?: boolean
  maxMessagesPerSecond?: number
}

export function registerGame(app: FastifyInstance, options?: GameOptions): void
