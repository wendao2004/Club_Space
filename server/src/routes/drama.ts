/**
 * 在线短剧路由。真正的逻辑在 drama-online.ts，这里只做鉴权、参数校验、限流与转发。
 *
 * 与在线曲库（routes/music-online.ts）同一套边界：
 *   - 列表接口在上游不可用时仍然 200 + degraded:true，绝不出 5xx；
 *   - 流接口不叠限流（<video> 拖动进度条会瞬间打出几十个 Range 请求）；
 *   - 所有外网地址只存在于服务端，前端只认 /api/drama/stream/... 这一个同源地址。
 */
import type { FastifyInstance } from 'fastify'
import {
  DEFAULT_DEFINITION,
  DRAMA_NOT_READY_MESSAGE,
  createDramaFileStream,
  discoverDramas,
  fetchDramaCover,
  getDramaDetail,
  getEpisodePlayback,
  isValidEpisodeId,
  normalizeDefinition,
  openDramaStream,
  parseRangeHeader,
  searchDramas,
} from '../drama-online.ts'
import { HttpError } from '../files.ts'
import { enforceRateLimit, requireUser } from './auth-guard.ts'

/** 搜索关键词上限：够打一句剧名，又不至于把整段简介塞进上游查询。 */
const MAX_QUERY_LENGTH = 40
const MAX_CURSOR_LENGTH = 512

function queryString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function registerDramaRoutes(app: FastifyInstance): void {
  /**
   * 推荐流（书城"推荐"频道）。
   *
   * 上游不可用 → 200 + degraded:true + message，原因见 music-online.ts 同名接口。
   */
  app.get('/api/drama/discover', async (req) => {
    const user = requireUser(req)
    const q = req.query as { cursor?: unknown }
    const cursor = queryString(q.cursor)
    if (cursor.length > MAX_CURSOR_LENGTH) throw new HttpError(400, '翻页参数过长')
    enforceRateLimit(req, 'dramaSearch', `:${user.id}`, true)
    return await discoverDramas(cursor || undefined)
  })

  /** 关键词搜剧。空结果 / degraded 都是 200，由前端展示 message。 */
  app.get('/api/drama/search', async (req) => {
    const user = requireUser(req)
    const q = req.query as { q?: unknown; cursor?: unknown }
    const keyword = queryString(q.q)
    if (keyword.length < 1 || keyword.length > MAX_QUERY_LENGTH) {
      throw new HttpError(400, `搜索关键词长度必须是 1-${MAX_QUERY_LENGTH} 个字`)
    }
    const cursor = queryString(q.cursor)
    if (cursor.length > MAX_CURSOR_LENGTH) throw new HttpError(400, '翻页参数过长')

    // 先校验再限流：400 的请求没打到上游，不该占配额。按账号计（办公室共用 NAT）。
    enforceRateLimit(req, 'dramaSearch', `:${user.id}`, true)
    return await searchDramas(keyword, cursor || undefined)
  })

  /** 剧详情 + 全部分集。 */
  app.get('/api/drama/series/:id', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id?: unknown }
    const seriesId = queryString(id)
    if (!isValidEpisodeId(seriesId)) throw new HttpError(400, '剧 ID 不合法')
    enforceRateLimit(req, 'dramaSearch', `:${user.id}`, true)
    return await getDramaDetail(seriesId)
  })

  /**
   * 某一集的播放状态：ready / queued / transcoding / failed。
   *
   * 第一次问一集时服务端会启动转码；前端拿到非 ready 时每隔一两秒再问一次，
   * 变成 ready 后把 streamUrl 交给 <video>。失败时 error/message 就是给用户看的话。
   */
  app.get('/api/drama/episodes/:episodeId/playback', async (req) => {
    const user = requireUser(req)
    const { episodeId: rawId } = req.params as { episodeId?: unknown }
    const episodeId = queryString(rawId)
    if (!isValidEpisodeId(episodeId)) throw new HttpError(400, '分集 ID 不合法')
    const q = req.query as { def?: unknown; warm?: unknown }
    const def = normalizeDefinition(queryString(q.def) || DEFAULT_DEFINITION)
    // warm=1：预热请求（详情页预热 / 下一集预取）。真实播放请求到来时预热会被抢占取消。
    const warm = queryString(q.warm) === '1'
    enforceRateLimit(req, 'dramaPlayback', `:${user.id}`, true)
    return await getEpisodePlayback(episodeId, def, { warm })
  })

  /**
   * 已转码分集的 MP4 流（支持 Range）。
   *
   * ⚠️ 不叠限流：拖动进度条会瞬间产生大量 Range 请求，限流会把播放掐断
   * （routes/music-online.ts 里记着同一个坑）。
   */
  app.get('/api/drama/stream/:episodeId', async (req, reply) => {
    requireUser(req)
    const { episodeId: rawId } = req.params as { episodeId?: unknown }
    const episodeId = queryString(rawId)
    if (!isValidEpisodeId(episodeId)) throw new HttpError(400, '分集 ID 不合法')
    const q = req.query as { def?: unknown }
    const def = normalizeDefinition(queryString(q.def) || DEFAULT_DEFINITION)

    const file = await openDramaStream(episodeId, def)
    if (!file) throw new HttpError(409, DRAMA_NOT_READY_MESSAGE)

    const range = parseRangeHeader(req.headers.range, file.size)
    if (range === 'unsatisfiable') {
      reply.code(416).header('content-range', `bytes */${file.size}`)
      return reply.send('')
    }

    reply.header('content-type', 'video/mp4')
    reply.header('accept-ranges', 'bytes')
    reply.header('x-content-type-options', 'nosniff')
    // 内容是服务端自己的转码缓存（同源、已鉴权），允许浏览器私有缓存一小会儿，
    // 让站内拖进度条 / 切集回来时少打几次请求；不能 public —— 那会让共享代理缓存。
    reply.header('cache-control', 'private, max-age=3600')

    if (!range) {
      reply.code(200).header('content-length', String(file.size))
      // HEAD 也照常 send 同一个流：Node 的 http 层对 HEAD 请求不写响应体，
      // 但会保留我们设的 content-length —— 播放器/下载器先探 HEAD 时靠它。
      return reply.send(createDramaFileStream(file.path, 0, file.size - 1))
    }

    const length = range.end - range.start + 1
    reply.code(206)
    reply.header('content-range', `bytes ${range.start}-${range.end}/${file.size}`)
    reply.header('content-length', String(length))
    return reply.send(createDramaFileStream(file.path, range.start, range.end))
  })

  /**
   * 封面代理（HEIC → 同一路径的 JPEG 变体，内存缓存）。
   *
   * 只认 slug 白名单（见 isCoverSlug），外网主机写死在 drama-online.ts 里，
   * 这里不接受任何完整 URL —— 不存在把服务端当任意图床代理的口子。
   */
  app.get('/api/drama/cover', async (req, reply) => {
    requireUser(req)
    const q = req.query as { p?: unknown }
    const slug = queryString(q.p)
    const image = await fetchDramaCover(slug)
    if (!image) throw new HttpError(404, '封面不存在')
    reply.header('content-type', image.type)
    reply.header('cache-control', 'private, max-age=86400')
    reply.header('x-content-type-options', 'nosniff')
    return reply.send(image.body)
  })
}
