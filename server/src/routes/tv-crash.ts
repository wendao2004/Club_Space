/**
 * TV 客户端崩溃上报。
 *
 * 微鲸那台电视的 ADB 经常掉线，出问题没法在线看 logcat；TV 端在
 * `WlApp.CrashLog` 捕获到未处理异常后，会把堆栈随本地文件一起 POST 到这里，
 * 服务端落到 `DATA_DIR/tv-crash.log`，排查时 `docker exec wl-app cat ...` 就能看。
 *
 * 不做登录校验：崩溃时可能恰好会话过期或还没登录，这一条链路首先要能通。
 * 防滥用只做「体积上限 + 每 IP 限频 + 纯文本落盘」，不执行、不解析内容。
 */
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { DATA_DIR } from '../config.ts'

const LOG_PATH = join(DATA_DIR, 'tv-crash.log')
const MAX_CHARS = 32 * 1024
/** 同一 IP 每分钟最多上报几次（正常一台电视崩溃后重试也远低于这个数）。 */
const MAX_PER_MINUTE = 20

const hits = new Map<string, { at: number; count: number }>()

function allow(ip: string): boolean {
  const now = Date.now()
  const h = hits.get(ip)
  if (!h || now - h.at > 60_000) {
    hits.set(ip, { at: now, count: 1 })
    if (hits.size > 64) hits.clear()
    return true
  }
  h.count++
  return h.count <= MAX_PER_MINUTE
}

export function registerTvCrashRoute(app: FastifyInstance): void {
  app.post('/api/tv/crash', async (req, reply) => {
    const ip = req.ip ?? 'unknown'
    if (!allow(ip)) {
      reply.code(429)
      return { ok: false }
    }
    const body = req.body as { text?: unknown } | string | null | undefined
    const raw = typeof body === 'string' ? body : typeof body?.text === 'string' ? body.text : ''
    const text = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').trim().slice(0, MAX_CHARS)
    if (!text) return { ok: false }
    const entry = `\n===== ${new Date().toISOString()} ${ip} =====\n${text}\n`
    try {
      await mkdir(dirname(LOG_PATH), { recursive: true })
      await appendFile(LOG_PATH, entry, 'utf8')
      app.log.warn({ ip, chars: text.length }, '收到 TV 崩溃上报')
    } catch (err) {
      app.log.error({ err }, '写入 TV 崩溃日志失败')
    }
    return { ok: true }
  })
}
