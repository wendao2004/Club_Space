/**
 * 听歌房路由。模式与 poll.ts 一致：鉴权、审计、广播在路由层，逻辑在 music.ts。
 *
 * 投歌不审计（太频繁），跳歌/上报也不审计 —— 这些是"听歌厅里的日常动作"，
 * 不是破坏性操作；唯一有存证价值的是"排了歌/撤了歌"，但那本身就是公开
 * 状态（队列人人可见），审计意义不大。文件删除对听歌房的波及在
 * purgeDeletedNode 里处理（见 music.ts）。
 */
import type { FastifyInstance } from 'fastify'
import {
  enqueueOnlineTrack,
  enqueueTrack,
  musicRoomView,
  pauseRoom,
  purgeDeletedNode,
  removeQueued,
  joinRoom,
  leaveRoom,
  reportEnded,
  requireMember,
  resumeRoom,
  seekRoom,
  skipTrack,
  touchMember,
} from '../music.ts'
import { broadcast } from '../realtime.ts'
import {
  addPlaylistItem,
  createPlaylist,
  deletePlaylist,
  enqueuePlaylist,
  getPlaylist,
  listPlaylists,
  removePlaylistItem,
  updatePlaylist,
} from '../music-playlist.ts'
import { roleAtLeast } from '../auth.ts'
import { getDb } from '../db.ts'
import { HttpError, canRead, getNode } from '../files.ts'
import { requireUser } from './auth-guard.ts'

/** 变化广播：payload 只带原因，客户端重拉整个房间（数据量是几十条）。 */
function notify(reason: string): void {
  broadcast({ type: 'music', data: { reason } })
}

/** 歌单变化单独一个事件：听众端不需要因为别人改歌单就重拉房间。 */
function notifyPlaylists(reason: string): void {
  broadcast({ type: 'music-playlists', data: { reason } })
}

export function registerMusicRoutes(app: FastifyInstance): void {
  /**
   * 服务端时间（毫秒）。
   *
   * 客户端**不能**拿自己的 Date.now() 去减服务端的 startedAt —— 两台机器
   * 时钟差几秒，"同步播放"就变成各听各的。客户端拿这个接口采样几次算出
   * 偏移量，之后所有进度推算都走"服务端时钟"。
   */
  app.get('/api/music/time', async () => ({ now: Date.now() }))

  app.post('/api/music/pause', async (req) => {
    const user = requireUser(req)
    const view = pauseRoom(user.id)
    broadcast({ type: 'music', data: {} })
    return view
  })

  app.post('/api/music/resume', async (req) => {
    const user = requireUser(req)
    requireMember(user.id)
    const view = resumeRoom(user.id)
    broadcast({ type: 'music', data: {} })
    return view
  })

  /**
   * 拖动进度条：全厅一起跳到 positionMs。
   *
   * 权限与暂停/切歌一致（requireMember 在 seekRoom 里校验）。广播后
   * 各客户端重新拉房间，用新的 startedAt 校正自己的播放位置。
   */
  app.post('/api/music/seek', async (req) => {
    const user = requireUser(req)
    const body = req.body as { positionMs?: unknown }
    if (
      typeof body.positionMs !== 'number' ||
      !Number.isFinite(body.positionMs) ||
      body.positionMs < 0
    ) {
      throw new HttpError(400, '进度不合法')
    }
    const view = seekRoom(user.id, body.positionMs)
    broadcast({ type: 'music', data: { reason: 'seek' } })
    return view
  })

  app.get('/api/music/room', async (req) => {
    const user = requireUser(req)
    // 带上"我在不在厅里"和在场成员 —— 前端据此决定是显示加入按钮还是播放器
    return musicRoomView(user.id)
  })

  /** 加入听歌房（幂等）。 */
  app.post('/api/music/join', async (req) => {
    const user = requireUser(req)
    const view = joinRoom(user.id)
    broadcast({ type: 'music', data: {} })
    return view
  })

  /** 心跳：不进广播（40 秒一次会把 SSE 刷满）。 */
  app.post('/api/music/heartbeat', async (req) => {
    const user = requireUser(req)
    // 返回 inRoom 而不是只回 ok：客户端需要知道自己在不在厅里。
    // 后台标签页的定时器可能被节流到 1 次/分钟，120 秒的 TTL 仍然可能
    // 在两次心跳之间到期 —— 没有这个字段，人会"被离开"而界面毫不知情。
    const inRoom = touchMember(user.id)
    return { ok: true, inRoom }
  })

  /** 离开听歌房。 */
  app.post('/api/music/leave', async (req) => {
    const user = requireUser(req)
    const view = leaveRoom(user.id)
    broadcast({ type: 'music', data: {} })
    return view
  })

  /** 可排播的音频：文件系统里用户读得到的 audio 文件（社团规模全量扫足够快）。 */
  app.get('/api/music/tracks', async (req) => {
    const user = requireUser(req)
    const isAdmin = roleAtLeast(user.role, 'admin')
    const rows = getDb()
      .prepare(
        `SELECT n.id, n.name, n.owner_id, u.display_name AS owner_name
           FROM nodes n JOIN users u ON u.id = n.owner_id
          WHERE n.kind = 'file' AND n.deleted_at IS NULL AND n.mime LIKE 'audio/%'
          ORDER BY n.updated_at DESC LIMIT 500`,
      )
      .all() as unknown as Array<{
      id: string
      name: string
      owner_id: string
      owner_name: string
      mime: string | null
    }>
    // 权限在应用层过滤：canRead 的规则（私有/空间成员）不适合塞进 SQL
    const tracks = rows
      .map((r) => ({ ...r, node: getNode(r.id)! }))
      .filter((t) => t.node && canRead(t.node, user.id, isAdmin))
      .map((t) => ({ id: t.id, name: t.name, ownerName: t.owner_name }))
    return { tracks }
  })

  /**
   * 排歌。两种曲目共用这一个接口，靠 body 的字段区分：
   *   · 文件曲目 → { nodeId }（照旧）
   *   · 在线曲目 → { onlineId: 'bi:BV...', title }
   * 分成两个 URL 才是错的：前端只想知道"排进去没有"，而 nodeId 在两种情况下
   * 都是那个不透明引用符（见 MusicQueueItem.nodeId 的注释），一条路径最省事。
   */
  app.post('/api/music/queue', async (req) => {
    const user = requireUser(req)
    const body = req.body as { nodeId?: unknown; onlineId?: unknown; title?: unknown }
    // 在线曲目没有节点行，走 nodeId 那条路会先 getNode 然后 404 —— 所以必须
    // 按字段分支，而不是让 enqueueTrack 去猜引用符的前缀。
    const view =
      body.onlineId !== undefined
        ? enqueueOnlineTrack(
            typeof body.onlineId === 'string' ? body.onlineId : '',
            typeof body.title === 'string' ? body.title : '',
            user.id,
          )
        : enqueueTrack(typeof body.nodeId === 'string' ? body.nodeId : '', user.id, roleAtLeast(user.role, 'admin'))
    notify('enqueued')
    return view
  })

  app.delete('/api/music/queue/:itemId', async (req) => {
    const user = requireUser(req)
    const { itemId } = req.params as { itemId: string }
    const view = removeQueued(itemId, user.id, roleAtLeast(user.role, 'admin'))
    notify('removed')
    return view
  })

  app.post('/api/music/skip', async (req) => {
    const user = requireUser(req)
    const view = skipTrack(user.id)
    notify('skipped')
    return view
  })

  app.post('/api/music/ended', async (req) => {
    const user = requireUser(req)
    const body = req.body as { playedToken?: unknown }
    const { advanced } = reportEnded(user.id, typeof body.playedToken === 'number' ? body.playedToken : -1)
    if (advanced) notify('ended')
    return { advanced }
  })

  // ---------------------------------------------------------------- 歌单

  app.get('/api/music/playlists', async (req) => {
    requireUser(req)
    return { playlists: listPlaylists() }
  })

  app.post('/api/music/playlists', async (req) => {
    const user = requireUser(req)
    const body = (req.body ?? {}) as { name?: unknown; description?: unknown }
    const playlist = createPlaylist(body.name, body.description, user.id)
    notifyPlaylists('created')
    return { playlist }
  })

  app.get('/api/music/playlists/:id', async (req) => {
    requireUser(req)
    const { id } = req.params as { id: string }
    return { playlist: getPlaylist(id) }
  })

  app.patch('/api/music/playlists/:id', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    const body = (req.body ?? {}) as { name?: unknown; description?: unknown }
    const playlist = updatePlaylist(id, body, user.id, roleAtLeast(user.role, 'admin'))
    notifyPlaylists('updated')
    return { playlist }
  })

  app.delete('/api/music/playlists/:id', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    deletePlaylist(id, user.id, roleAtLeast(user.role, 'admin'))
    notifyPlaylists('deleted')
    return { ok: true }
  })

  /** 往歌单里加一首：在线曲目传 { onlineId, title, artist, album, durationMs }，文件曲目传 { nodeId }。 */
  app.post('/api/music/playlists/:id/items', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    const body = (req.body ?? {}) as {
      onlineId?: unknown
      nodeId?: unknown
      title?: unknown
      artist?: unknown
      album?: unknown
      durationMs?: unknown
    }
    const result = addPlaylistItem(id, body, user.id, roleAtLeast(user.role, 'admin'))
    if (result.added) notifyPlaylists('item-added')
    return result
  })

  app.delete('/api/music/playlists/:id/items/:itemId', async (req) => {
    const user = requireUser(req)
    const { id, itemId } = req.params as { id: string; itemId: string }
    const playlist = removePlaylistItem(id, itemId, user.id, roleAtLeast(user.role, 'admin'))
    notifyPlaylists('item-removed')
    return { playlist }
  })

  /** 播放全部：按收录顺序整单排进听歌房队列（要求已在厅里）。 */
  app.post('/api/music/playlists/:id/queue', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    const result = enqueuePlaylist(id, user.id, roleAtLeast(user.role, 'admin'))
    notify('enqueued')
    return result
  })
}

/** 文件删除前清听歌房引用 —— 由 index.ts 的删除路径调用（在删除之前）。 */
export function musicPurgeDeleted(nodeId: string): void {
  const before = musicRoomView()
  purgeDeletedNode(nodeId)
  const after = musicRoomView()
  if (
    before.nowPlaying?.nodeId !== after.nowPlaying?.nodeId ||
    before.queue.length !== after.queue.length
  ) {
    notify('purged')
  }
}
