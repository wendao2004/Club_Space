/**
 * 听歌房歌单（在线曲目为主，也支持文件区音频）。
 *
 * 歌单和队列是两件事：队列是"今晚厅里放什么"，歌单是"以后还想听什么"。
 * 歌单持久化在服务端、全站可见，成员共建：
 *   · 任何登录成员都能新建歌单、往任何歌单里加歌；
 *   · 加歌的人能把自己加的歌移出；歌单创建者和管理员能移出任何一首；
 *   · 改名、删除歌单仅限创建者或管理员。
 * 这套权限与听歌厅的社交契约一致（谁都能切歌/暂停，但撤别人的歌要自己人），
 * 对 8 人社团来说协作收益大于防破坏成本。
 *
 * 条目引用符与 music_queue 完全相同：文件曲目 = nodes.id，在线曲目 = bi:BV...。
 * 歌单里的在线曲目保存搜索时拿到的标题/UP 主/时长快照，显示时不用再打外网。
 */
import { getDb, newId, now, transaction } from './db.ts'
import { HttpError, canRead, getNode } from './files.ts'
import { parseOnlineTrackId } from './music-online.ts'
import { enqueueManyTracks, requireMember, type MusicTrackSource } from './music.ts'

const MAX_NAME = 60
const MAX_DESC = 200
const MAX_TITLE = 200
const MAX_META = 200
const MAX_ITEMS = 200
const MAX_PLAYLISTS = 100

export interface MusicPlaylistSummary {
  id: string
  name: string
  description: string
  creatorId: string
  creatorName: string
  itemCount: number
  createdAt: number
  updatedAt: number
}

export interface MusicPlaylistItem {
  id: string
  playlistId: string
  /** 不透明引用符：nodes.id 或 bi:BV... */
  nodeId: string
  source: MusicTrackSource
  title: string
  artist: string
  album: string
  durationMs: number
  addedBy: string
  addedByName: string
  addedAt: number
}

export interface MusicPlaylistDetail extends MusicPlaylistSummary {
  items: MusicPlaylistItem[]
}

export interface AddPlaylistItemInput {
  onlineId?: unknown
  nodeId?: unknown
  title?: unknown
  artist?: unknown
  album?: unknown
  durationMs?: unknown
}

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') throw new HttpError(400, '歌单名不能为空')
  const name = raw.trim()
  if (!name) throw new HttpError(400, '歌单名不能为空')
  if (name.length > MAX_NAME) throw new HttpError(400, `歌单名最多 ${MAX_NAME} 个字`)
  return name
}

function cleanDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new HttpError(400, '歌单简介格式不对')
  const desc = raw.trim()
  if (desc.length > MAX_DESC) throw new HttpError(400, `歌单简介最多 ${MAX_DESC} 个字`)
  return desc
}

function cleanMeta(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, MAX_META) : ''
}

function cleanDuration(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return 0
  return Math.min(Math.round(raw), 24 * 60 * 60 * 1000)
}

function playlistExists(id: string): void {
  const row = getDb().prepare('SELECT id FROM music_playlists WHERE id = ?').get(id)
  if (!row) throw new HttpError(404, '歌单不存在')
}

interface PlaylistRow {
  id: string
  name: string
  description: string
  created_by: string
  creator_name: string
  created_at: number
  updated_at: number
  item_count: number
}

function rowToSummary(row: PlaylistRow): MusicPlaylistSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    creatorId: row.created_by,
    creatorName: row.creator_name,
    itemCount: row.item_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const SUMMARY_SELECT = `
  SELECT p.id, p.name, p.description, p.created_by, u.display_name AS creator_name,
         p.created_at, p.updated_at,
         (SELECT COUNT(*) FROM music_playlist_items i WHERE i.playlist_id = p.id) AS item_count
    FROM music_playlists p
    JOIN users u ON u.id = p.created_by
`

export function listPlaylists(): MusicPlaylistSummary[] {
  const rows = getDb()
    .prepare(`${SUMMARY_SELECT} ORDER BY p.updated_at DESC, p.created_at DESC`)
    .all() as unknown as PlaylistRow[]
  return rows.map(rowToSummary)
}

function requirePlaylist(id: string): PlaylistRow {
  const row = getDb().prepare(`${SUMMARY_SELECT} WHERE p.id = ?`).get(id) as unknown as
    | PlaylistRow
    | undefined
  if (!row) throw new HttpError(404, '歌单不存在')
  return row
}

function itemsOf(playlistId: string): MusicPlaylistItem[] {
  const rows = getDb()
    .prepare(
      `SELECT i.id, i.playlist_id, i.node_id, i.source, i.title, i.artist, i.album,
              i.duration_ms, i.added_by, i.added_at, u.display_name AS added_by_name
         FROM music_playlist_items i
         JOIN users u ON u.id = i.added_by
        WHERE i.playlist_id = ?
        ORDER BY i.added_at ASC, i.rowid ASC`,
    )
    .all(playlistId) as unknown as Array<{
    id: string
    playlist_id: string
    node_id: string
    source: string
    title: string
    artist: string
    album: string
    duration_ms: number
    added_by: string
    added_at: number
    added_by_name: string
  }>
  return rows.map((r) => ({
    id: r.id,
    playlistId: r.playlist_id,
    nodeId: r.node_id,
    source: r.source === 'online' ? 'online' : 'file',
    title: r.title,
    artist: r.artist,
    album: r.album,
    durationMs: r.duration_ms,
    addedBy: r.added_by,
    addedByName: r.added_by_name,
    addedAt: r.added_at,
  }))
}

export function getPlaylist(id: string): MusicPlaylistDetail {
  const row = requirePlaylist(id)
  return { ...rowToSummary(row), items: itemsOf(id) }
}

export function createPlaylist(
  rawName: unknown,
  rawDescription: unknown,
  userId: string,
): MusicPlaylistDetail {
  const name = cleanName(rawName)
  const description = cleanDescription(rawDescription)
  const db = getDb()
  const total = (db.prepare('SELECT COUNT(*) AS c FROM music_playlists').get() as { c: number }).c
  if (total >= MAX_PLAYLISTS) throw new HttpError(400, `歌单数量最多 ${MAX_PLAYLISTS} 个`)
  const id = newId('mpl')
  const ts = now()
  db.prepare(
    `INSERT INTO music_playlists (id, name, description, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, name, description, userId, ts, ts)
  return getPlaylist(id)
}

export function updatePlaylist(
  id: string,
  patch: { name?: unknown; description?: unknown },
  userId: string,
  isAdmin: boolean,
): MusicPlaylistDetail {
  const row = requirePlaylist(id)
  if (row.created_by !== userId && !isAdmin) throw new HttpError(403, '只有歌单创建者或管理员能修改歌单')
  const name = patch.name !== undefined ? cleanName(patch.name) : row.name
  const description =
    patch.description !== undefined ? cleanDescription(patch.description) : row.description
  getDb()
    .prepare('UPDATE music_playlists SET name = ?, description = ?, updated_at = ? WHERE id = ?')
    .run(name, description, now(), id)
  return getPlaylist(id)
}

export function deletePlaylist(id: string, userId: string, isAdmin: boolean): void {
  const row = requirePlaylist(id)
  if (row.created_by !== userId && !isAdmin) throw new HttpError(403, '只有歌单创建者或管理员能删除歌单')
  // 条目靠 ON DELETE CASCADE，这里显式删一次以防外键开关被谁改过。
  transaction(() => {
    getDb().prepare('DELETE FROM music_playlist_items WHERE playlist_id = ?').run(id)
    getDb().prepare('DELETE FROM music_playlists WHERE id = ?').run(id)
  })
}

export function addPlaylistItem(
  playlistId: string,
  input: AddPlaylistItemInput,
  userId: string,
  isAdmin: boolean,
): { playlist: MusicPlaylistDetail; added: boolean } {
  requirePlaylist(playlistId)
  const db = getDb()

  let source: MusicTrackSource
  let nodeRef: string
  let title: string
  let artist = ''
  let album = ''
  let durationMs = 0

  if (input.onlineId !== undefined) {
    const bvid = parseOnlineTrackId(input.onlineId)
    if (!bvid) throw new HttpError(400, '在线曲目 ID 不合法（只接受 bi:BV...）')
    title = cleanMeta(input.title)
    if (!title) throw new HttpError(400, '在线曲目缺少歌名')
    source = 'online'
    nodeRef = `bi:${bvid}`
    artist = cleanMeta(input.artist)
    album = cleanMeta(input.album)
    durationMs = cleanDuration(input.durationMs)
  } else if (input.nodeId !== undefined) {
    const nodeId = typeof input.nodeId === 'string' ? input.nodeId : ''
    const node = getNode(nodeId)
    if (!node || node.kind !== 'file' || node.deleted_at !== null) {
      throw new HttpError(404, '这个文件不存在')
    }
    if (!node.mime?.startsWith('audio/')) throw new HttpError(400, '只能把音频文件加入歌单')
    if (!canRead(node, userId, isAdmin)) throw new HttpError(403, '这个文件你没有权限访问')
    source = 'file'
    nodeRef = node.id
    title = node.name.slice(0, MAX_TITLE)
  } else {
    throw new HttpError(400, '缺少曲目信息（onlineId 或 nodeId）')
  }

  const existing = db
    .prepare('SELECT id FROM music_playlist_items WHERE playlist_id = ? AND node_id = ?')
    .get(playlistId, nodeRef) as { id: string } | undefined
  if (existing) return { playlist: getPlaylist(playlistId), added: false }

  const count = (
    db.prepare('SELECT COUNT(*) AS c FROM music_playlist_items WHERE playlist_id = ?').get(playlistId) as {
      c: number
    }
  ).c
  if (count >= MAX_ITEMS) throw new HttpError(400, `一个歌单最多收藏 ${MAX_ITEMS} 首`)

  transaction(() => {
    db.prepare(
      `INSERT INTO music_playlist_items
         (id, playlist_id, node_id, source, title, artist, album, duration_ms, added_by, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(newId('mplitem'), playlistId, nodeRef, source, title, artist, album, durationMs, userId, now())
    db.prepare('UPDATE music_playlists SET updated_at = ? WHERE id = ?').run(now(), playlistId)
  })
  return { playlist: getPlaylist(playlistId), added: true }
}

export function removePlaylistItem(
  playlistId: string,
  itemId: string,
  userId: string,
  isAdmin: boolean,
): MusicPlaylistDetail {
  const playlist = requirePlaylist(playlistId)
  const item = getDb()
    .prepare('SELECT id, playlist_id, added_by FROM music_playlist_items WHERE id = ?')
    .get(itemId) as { id: string; playlist_id: string; added_by: string } | undefined
  if (!item || item.playlist_id !== playlistId) throw new HttpError(404, '歌单里没有这首歌')
  if (item.added_by !== userId && playlist.created_by !== userId && !isAdmin) {
    throw new HttpError(403, '只能移出自己加的歌（歌单创建者和管理员除外）')
  }
  transaction(() => {
    getDb().prepare('DELETE FROM music_playlist_items WHERE id = ?').run(itemId)
    getDb().prepare('UPDATE music_playlists SET updated_at = ? WHERE id = ?').run(now(), playlistId)
  })
  return getPlaylist(playlistId)
}

/**
 * 歌单「播放全部」：按收录顺序整单排进听歌房队列。
 *
 * 需要先在厅里（和手动排歌同一条规则），部分失效的文件跳过并如实返回 skipped。
 */
export function enqueuePlaylist(
  playlistId: string,
  userId: string,
  isAdmin: boolean,
): { room: ReturnType<typeof enqueueManyTracks>['room']; added: number; skipped: number } {
  requireMember(userId)
  const playlist = getPlaylist(playlistId)
  if (playlist.items.length === 0) throw new HttpError(400, '歌单里还没有歌')
  const result = enqueueManyTracks(
    playlist.items.map((item) => ({
      source: item.source,
      nodeId: item.nodeId,
      title: item.title,
    })),
    userId,
    isAdmin,
  )
  return { room: result.room, added: result.added, skipped: result.skipped }
}
