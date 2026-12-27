/**
 * TypeWords 背单词同步路由。
 *
 * TypeWords 以本地 IndexedDB 为主存储；登录 WebLearning 后，把 dict / setting /
 * practice_word / practice_article 四个状态槽位按用户同步到 SQLite。上游默认的
 * Supabase 同步没有用户隔离（行只按 type 区分），这里改成每个用户独立的一组行，
 * 仍由客户端用 updated_at / data_version 做冲突比较。
 */
import type { FastifyInstance } from 'fastify'
import { getDb } from '../db.ts'
import { HttpError } from '../files.ts'
import { requireUser } from './auth-guard.ts'

const SYNC_TYPES = new Set(['dict', 'setting', 'practice_word', 'practice_article'])
const MAX_DATA_CHARS = 6 * 1024 * 1024

type MetaRow = { type: string; data_version: number | null; updated_at: string }
type FullRow = MetaRow & { data: string | null }

function parseData(raw: string | null): unknown {
  if (raw === null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function registerTypeWordsRoutes(app: FastifyInstance): void {
  app.get('/api/typewords/sync', async (req) => {
    const user = requireUser(req)
    const metaOnly = (req.query as { meta?: string } | undefined)?.meta === '1'
    const db = getDb()
    if (metaOnly) {
      const rows = db
        .prepare('SELECT type, data_version, updated_at FROM typewords_sync WHERE user_id = ? ORDER BY type')
        .all(user.id) as unknown as MetaRow[]
      return { rows }
    }
    const rows = db
      .prepare('SELECT type, data, data_version, updated_at FROM typewords_sync WHERE user_id = ? ORDER BY type')
      .all(user.id) as unknown as FullRow[]
    return { rows: rows.map((row) => ({ ...row, data: parseData(row.data) })) }
  })

  app.put('/api/typewords/sync', async (req) => {
    const user = requireUser(req)
    const body = req.body as { rows?: unknown } | null
    if (!body || !Array.isArray(body.rows)) throw new HttpError(400, 'rows 必须是数组')
    if (body.rows.length > SYNC_TYPES.size) throw new HttpError(400, '单次最多同步 4 条记录')

    const rows: Array<{ type: string; data: string | null; data_version: number | null; updated_at: string }> = []
    for (const raw of body.rows) {
      if (!raw || typeof raw !== 'object') throw new HttpError(400, '同步行格式不合法')
      const { type, data, data_version, updated_at } = raw as Record<string, unknown>
      if (typeof type !== 'string' || !SYNC_TYPES.has(type)) throw new HttpError(400, '同步类型不合法')
      const version = data_version === null || data_version === undefined ? null : Number(data_version)
      if (version !== null && (!Number.isInteger(version) || version < 0 || version > 100_000)) {
        throw new HttpError(400, 'data_version 不合法')
      }
      if (typeof updated_at !== 'string' || !updated_at || updated_at.length > 64 || Number.isNaN(Date.parse(updated_at))) {
        throw new HttpError(400, 'updated_at 不合法')
      }
      let json: string
      try {
        json = JSON.stringify(data ?? null)
      } catch {
        throw new HttpError(400, 'data 无法序列化')
      }
      if (json.length > MAX_DATA_CHARS) throw new HttpError(413, '单条同步数据过大')
      rows.push({ type, data: json, data_version: version, updated_at })
    }

    const db = getDb()
    const stmt = db.prepare(
      `INSERT INTO typewords_sync (user_id, type, data, data_version, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, type) DO UPDATE SET
         data = excluded.data,
         data_version = excluded.data_version,
         updated_at = excluded.updated_at`,
    )
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const row of rows) {
        stmt.run(user.id, row.type, row.data, row.data_version, row.updated_at)
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return { ok: true }
  })
}
