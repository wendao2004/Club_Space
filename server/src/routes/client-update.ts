/**
 * 桌面客户端热更新源。
 *
 * 更新包与清单放在 NAS 的持久化数据目录（data/updates/），不在代码仓库里：
 * 发布一次更新只要把 `*.nsis.zip` 与 `manifest.json` 传上去，无需重建服务端镜像。
 *
 * 清单接口不要求登录：Tauri updater 的请求没有浏览器 Cookie；真正的完整性由
 * 安装包上的 minisign 签名保护（客户端内置公钥，签名不对绝不安装）。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DATA_DIR } from '../config.ts'
import { HttpError } from '../files.ts'

const UPDATE_DIR = join(DATA_DIR, 'updates')

interface UpdateManifest {
  version: string
  notes?: string
  pub_date?: string
  file: string
  signature: string
}

async function readManifest(): Promise<UpdateManifest | null> {
  try {
    const raw = await readFile(join(UPDATE_DIR, 'manifest.json'), 'utf8')
    const data = JSON.parse(raw) as Partial<UpdateManifest>
    if (typeof data.version !== 'string' || !data.version.trim()) return null
    if (typeof data.file !== 'string' || !/^[A-Za-z0-9._-]+$/.test(data.file)) return null
    if (typeof data.signature !== 'string' || !data.signature.trim()) return null
    return {
      version: data.version.trim(),
      notes: typeof data.notes === 'string' ? data.notes : '',
      pub_date: typeof data.pub_date === 'string' ? data.pub_date : undefined,
      file: data.file,
      signature: data.signature.trim(),
    }
  } catch {
    return null
  }
}

function requestOrigin(req: FastifyRequest): string {
  const host = req.headers.host
  if (!host) throw new HttpError(500, '无法确定更新地址')
  return `${req.protocol}://${host}`
}

export function registerClientUpdateRoutes(app: FastifyInstance): void {
  /** Tauri updater 查询：没有发布过更新时返回 204（updater 视为"无更新"）。 */
  app.get('/api/client/update', async (req, reply) => {
    reply.header('cache-control', 'no-store')
    const manifest = await readManifest()
    if (!manifest) return reply.code(204).send()
    let pubDate = manifest.pub_date
    if (!pubDate) {
      const info = await stat(join(UPDATE_DIR, manifest.file)).catch(() => null)
      pubDate = new Date(info?.mtimeMs ?? Date.now()).toISOString()
    }
    return {
      version: manifest.version,
      notes: manifest.notes ?? '',
      pub_date: pubDate,
      url: `${requestOrigin(req)}/api/client/update/download/${encodeURIComponent(manifest.file)}`,
      signature: manifest.signature,
    }
  })

  app.get('/api/client/update/download/:file', async (req, reply) => {
    const { file } = req.params as { file: string }
    const manifest = await readManifest()
    if (!manifest || file !== manifest.file) throw new HttpError(404, '更新文件不存在')
    const path = join(UPDATE_DIR, manifest.file)
    const info = await stat(path).catch(() => null)
    if (!info || !info.isFile()) throw new HttpError(404, '更新文件不存在')
    reply
      .header('content-type', 'application/octet-stream')
      .header('content-length', String(info.size))
      .header('cache-control', 'no-store')
    return reply.send(createReadStream(path))
  })
}
