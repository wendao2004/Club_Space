/**
 * 在线短剧（红果短剧，经开源 SDK openhongguo 匿名访问 + 服务端转码代理）。
 *
 * 为什么是"服务端取模型 + 服务端解密转码 + 服务端出流"，而不是把上游地址丢给 <video>：
 *   ① 上游给的分集全是 cenc-aes-ctr 加密 + bytevc1（HEVC 系）编码的 MP4。
 *      浏览器既解不开密、Chrome 在大多数机器上也解不了 HEVC —— 直接播必然
 *      "有声音没画面"或者干脆黑屏。
 *   ② 上游播放地址带签名且约 1 小时过期，透给前端等于把一份会过期的链接
 *      和每家每户的网络出口都摊开；走本服务是同源 https，鉴权边界留在自己手里。
 *   ③ 同一集转一次码缓存在磁盘上，全社团共用一份：第二个人点开是磁盘直读，
 *      不再打上游、也不再吃一遍 CPU。
 *
 * 和源项目（短剧播放器.exe，Wails）的关系：
 *   源程序在每台 Windows 本机装 HEVC 扩展 / 跑自带 hevcdec.wasm / 拉 ffmpeg.exe
 *   来解 H.265。本模块把这套"本机解码"挪到了服务端：一次 ffmpeg（带 libx264）
 *   解密 + 转成 H.264/AAC 的 faststart MP4，任何浏览器、手机、Tauri 客户端都直接播。
 *   代价是服务端需要 ffmpeg（见 DRAMA_FFMPEG_MISSING_MESSAGE 的降级文案）。
 *
 * 匿名设备：SDK 第一次请求时注册一台匿名设备（自称小米 14），档案存在
 * data/drama/anonymous.json。服务端基本只给每台设备返回一次播放模型，之后
 * 同一台设备再要就会 ANONYMOUS_LIMITED —— SDK 默认会自动换设备重试，但这层
 * 很薄，所以这里把 resolvePlayback 的结果在内存里缓存几分钟，且转码后的
 * 文件落盘：重复看同一集不会再触发解析。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createClient, OpenhongguoError } from 'openhongguo'
import type { Client, ContentKey, Playback, Stream } from 'openhongguo'
import { DATA_DIR, MIN_FREE_BYTES, TMP_DIR } from './config.ts'

/** 唯一的 provider。与 music-online.ts 的 MUSIC_ONLINE_PROVIDER 同一个用意。 */
export const DRAMA_PROVIDER = 'hongguo' as const

/**
 * 上行不可用（没网 / 被限流 / 匿名设备被拒）时的固定文案。
 *
 * 「搜不到剧」不是本服务的故障 —— 和在线曲库同一条约定：列表接口仍然 200 +
 * degraded:true，让前端原样把这句话显示出去，而不是弹一个"服务错误"。
 */
export const DRAMA_DEGRADED_MESSAGE = '短剧源暂时连不上（这台机器可能出不了网），稍后再试'

/** 剧或分集确实取不到（下架 / 不存在）。 */
export const DRAMA_NOT_FOUND_MESSAGE = '这部剧或这一集暂时取不到（可能已下架）'

/** 服务端没有可用的 ffmpeg：不是"稍后再试"能好的事，要管理员处理。 */
export const DRAMA_FFMPEG_MISSING_MESSAGE =
  '服务端没有可用的 ffmpeg（需要带 libx264/aac 的完整版），短剧暂时不能播放'

/** 加密分集取不到内容密钥：宁可诚实地说不能播，也不吐一段花屏的字节流。 */
export const DRAMA_KEY_MISSING_MESSAGE = '这一集取不到解密密钥，暂时不能播放'

/** ffmpeg 转码失败（多半是上游地址过期或上游拒绝）。 */
export const DRAMA_TRANSCODE_FAILED_MESSAGE = '这一集转码失败，稍后再试'

/** 还没转码完成时流接口的固定文案。 */
export const DRAMA_NOT_READY_MESSAGE = '这一集还在转码，请稍等'

/** 上游风控/限流后的冷却文案（与参考项目 hongguo-open-player 的"风控冷却中"同义）。 */
export const DRAMA_RISK_COOLDOWN_MESSAGE = '短剧源正在风控冷却，约 1 分钟后自动恢复'

/** 上游风控冷却窗口：命中后这段时间内不再向播放接口要新地址，避免把设备配额和惩罚窗口越刷越长。 */
const RISK_COOLDOWN_MS = 60_000

/** 单集已完成转码的时长上限：超过这个值的任务强制结束，避免僵尸进程占着队列。 */
const TRANSCODE_TIMEOUT_MS = Number.parseInt(process.env.WL_DRAMA_TRANSCODE_TIMEOUT_MS ?? '', 10) || 180_000

/** 缓存目录：转码产物与设备档案分开放（tmp 可被清理，设备档案丢了要重新注册）。 */
export const DRAMA_CACHE_DIR = process.env.WL_DRAMA_CACHE_DIR ?? join(TMP_DIR, 'drama')

/** 转码缓存上限（字节）。超了按 mtime 从旧到新删，和在线曲库一个策略。 */
export const DRAMA_CACHE_MAX_BYTES =
  Number.parseInt(process.env.WL_DRAMA_CACHE_BYTES ?? '', 10) || 1536 * 1024 * 1024

/** 匿名设备档案：丢了就重新注册一台，但会多一次注册请求，所以要持久化。 */
const DRAMA_DEVICE_FILE = process.env.WL_DRAMA_DEVICE_FILE ?? join(DATA_DIR, 'drama', 'anonymous.json')

/** ffmpeg 可执行文件。测试/部署可以用 WL_FFMPEG_PATH 指到完整版。 */
const FFMPEG_PATH = process.env.WL_FFMPEG_PATH ?? 'ffmpeg'

/**
 * 上游地址覆盖：只为了测试能确定性地模拟"外网连不上"（与 WL_MUSIC_ONLINE_* 同理）。
 */
const API_ORIGIN = process.env.WL_DRAMA_API_ORIGIN ?? undefined
const REGISTER_ORIGIN = process.env.WL_DRAMA_REGISTER_ORIGIN ?? undefined
const DISTRIBUTION_ORIGIN = process.env.WL_DRAMA_DISTRIBUTION_ORIGIN ?? undefined

/**
 * 清晰度档位 → 输出高度。
 *
 * 只认这几档：上游的 definition 就是这几个字符串；输出高度决定了转码的 CPU
 * 开销，所以默认从 480p 起步（见 DEFAULT_DEFINITION）。
 */
export const DRAMA_DEFINITION_HEIGHTS: Readonly<Record<string, number>> = {
  '360p': 360,
  '480p': 480,
  '540p': 540,
  '720p': 720,
  '1080p': 1080,
}

/** 默认清晰度：NAS 上 480p 一集约 3 秒转完，清晰度对手机/桌面窗口够用。 */
export const DEFAULT_DEFINITION = '480p'

// ---------------------------------------------------------------- 设备档案

/**
 * 设备档案的文件存储。
 *
 * 自己实现而不是把路径直接交给 SDK 的默认文件实现：默认实现落在用户配置目录
 * （C:\Users\...\AppData / ~/.config），而本项目的数据目录是挂载的 data/ ——
 * 部署时只有 data/ 是持久化卷，放别处容器一重建就丢了。
 */
const deviceStore = {
  async load(): Promise<string | null> {
    try {
      return await readFile(DRAMA_DEVICE_FILE, 'utf8')
    } catch {
      return null
    }
  },
  async save(json: string): Promise<void> {
    await mkdir(join(DRAMA_DEVICE_FILE, '..'), { recursive: true })
    await writeFile(DRAMA_DEVICE_FILE, json, 'utf8')
  },
  async reset(): Promise<void> {
    await rm(DRAMA_DEVICE_FILE, { force: true })
  },
}

let clientPromise: Promise<Client> | null = null

/** 懒加载客户端：首次调用才加载 wasm（几百毫秒）并注册匿名设备。 */
function getClient(): Promise<Client> {
  if (!clientPromise) {
    clientPromise = createClient({
      profile: deviceStore,
      apiOrigin: API_ORIGIN,
      registerOrigin: REGISTER_ORIGIN,
      distributionOrigin: DISTRIBUTION_ORIGIN,
      timeoutMs: 15_000,
      log: (line) => {
        // 只在显式开诊断时落日志：SDK 每次请求都会打一行，默认太吵。
        if (process.env.WL_DRAMA_LOG === '1') console.error('[drama]', line)
      },
    }).catch((err) => {
      // 失败不钉死：下一次请求重新尝试，而不是让整个进程永远拿着一个 rejected promise。
      clientPromise = null
      throw err
    })
  }
  return clientPromise
}

// ---------------------------------------------------------------- 错误映射

/** 把 SDK 的错误翻成"人话 + 是否是上游不可用（degraded）"。 */
export function describeDramaError(err: unknown): {
  degraded: boolean
  message: string
  code: string
} {
  if (err instanceof OpenhongguoError) {
    switch (err.code) {
      case 'CONTENT_UNAVAILABLE':
      case 'PARAM_INVALID':
        return { degraded: false, message: DRAMA_NOT_FOUND_MESSAGE, code: err.code }
      case 'INVALID_OPTIONS':
        return { degraded: false, message: '短剧请求参数不合法', code: err.code }
      case 'RATE_LIMITED':
      case 'ANONYMOUS_LIMITED':
        return { degraded: true, message: DRAMA_RISK_COOLDOWN_MESSAGE, code: err.code }
      default:
        // TRANSPORT / RATE_LIMITED / DEVICE_REJECTED / ANONYMOUS_LIMITED /
        // SIGNER_UNAVAILABLE / SIGNATURE_REJECTED / CHALLENGE_REQUIRED /
        // AUTHENTICATION_REQUIRED / END_OF_LIST ……
        // 这些要么是"这台机器出不去网"，要么是上游风控变了 —— 对用户都是
        // "短剧源暂时连不上"，而不是本服务的 bug。
        return { degraded: true, message: DRAMA_DEGRADED_MESSAGE, code: err.code }
    }
  }
  return { degraded: true, message: DRAMA_DEGRADED_MESSAGE, code: 'UNKNOWN' }
}

// ---------------------------------------------------------------- 风控冷却

let riskCooldownUntil = 0

/** 记一次上游风控/限流（从此刻起 60 秒内不再向播放接口要新地址）。 */
export function noteDramaRiskCooldown(): void {
  riskCooldownUntil = Date.now() + RISK_COOLDOWN_MS
}

/** 还要冷却多久（毫秒，0 = 未冷却）。 */
export function dramaRiskCooldownRemainingMs(): number {
  return Math.max(0, riskCooldownUntil - Date.now())
}

/** 测试用：清掉冷却状态。 */
export function resetDramaRiskCooldownForTest(): void {
  riskCooldownUntil = 0
}

// ---------------------------------------------------------------- 封面

/**
 * 封面地址整形。
 *
 * SDK 返回的封面是 p3-reading-sign.fqnovelpic.com 上的 **.heic**（带签名、会过期），
 * Chrome/Firefox 都显示不了。同一张图在 p3-novel.byteimg.com 上有免签的
 * `~tplv-shrink:360:0.image`（JPEG）版本，路径里那串 novel-pic/<hash> 就是它的
 * 唯一标识。这里只把 <hash> 抠出来，前端永远只见 /api/drama/cover?p=<path>。
 */
export function coverPathFromUrl(coverUrl: string | undefined | null): string | null {
  if (!coverUrl) return null
  let pathname: string
  try {
    pathname = new URL(coverUrl).pathname
  } catch {
    return null
  }
  // 去掉图片处理模板后缀（~tplv-...）只留 /novel-pic/<hash>
  const slug = pathname.replace(/^\/+/, '').split('~')[0] ?? ''
  return isCoverSlug(slug) ? slug : null
}

/** 封面 slug 白名单：只认 `a/b` 这种纯字母数字路径段，杜绝 `..` 和空段。 */
export function isCoverSlug(slug: string): boolean {
  if (slug.length < 4 || slug.length > 200) return false
  if (slug.includes('..') || slug.includes('//')) return false
  return /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)+$/.test(slug)
}

/** 前端拿到的封面地址（走本服务代理）。 */
export function coverUrlFor(slug: string | null): string | null {
  return slug ? `/api/drama/cover?p=${encodeURIComponent(slug)}` : null
}

const COVER_BASE = 'https://p3-novel.byteimg.com'
const COVER_MAX_BYTES = 2 * 1024 * 1024
const coverCache = new Map<string, { type: string; body: Buffer; at: number }>()
const COVER_CACHE_MAX = 256

export interface CoverImage {
  type: string
  body: Buffer
}

/** 取封面（HEIC → 同一路径的 JPEG 变体），内存 LRU 缓存。取不到返回 null。 */
export async function fetchDramaCover(slug: string): Promise<CoverImage | null> {
  if (!isCoverSlug(slug)) return null
  const cached = coverCache.get(slug)
  if (cached) return cached
  try {
    const res = await fetch(`${COVER_BASE}/${slug}~tplv-shrink:360:0.image`, {
      headers: {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return null
    const type = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
    if (!type.startsWith('image/')) return null
    const body = Buffer.from(await res.arrayBuffer())
    if (body.byteLength === 0 || body.byteLength > COVER_MAX_BYTES) return null
    if (coverCache.size >= COVER_CACHE_MAX) {
      const oldest = coverCache.keys().next().value
      if (oldest !== undefined) coverCache.delete(oldest)
    }
    coverCache.set(slug, { type, body, at: Date.now() })
    return { type, body }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 列表与详情

export interface DramaCard {
  id: string
  title: string
  description: string
  episodeCount: number
  /** 走本服务代理的封面地址；搜索接口不给封面时为 null，前端用占位图。 */
  coverUrl: string | null
}

export interface DramaListResult {
  provider: typeof DRAMA_PROVIDER
  items: DramaCard[]
  cursor: string | null
  hasMore: boolean
  /** 上游不可用：仍然 200，交由前端把 message 显示出来。 */
  degraded: boolean
  message: string | null
}

function toCard(s: {
  id: string
  title: string
  description?: string
  cover_url?: string
  episode_count?: number
}): DramaCard {
  return {
    id: s.id,
    title: s.title,
    description: s.description ?? '',
    episodeCount: s.episode_count ?? 0,
    coverUrl: coverUrlFor(coverPathFromUrl(s.cover_url)),
  }
}

/** 推荐流（书城"推荐"频道）。 */
export async function discoverDramas(cursor?: string): Promise<DramaListResult> {
  try {
    const client = await getClient()
    const page = await client.discover(cursor ? { cursor } : {})
    return {
      provider: DRAMA_PROVIDER,
      items: page.items.map(toCard),
      cursor: page.cursor ?? null,
      hasMore: Boolean(page.has_more) && Boolean(page.cursor),
      degraded: false,
      message: null,
    }
  } catch (err) {
    const info = describeDramaError(err)
    return {
      provider: DRAMA_PROVIDER,
      items: [],
      cursor: null,
      hasMore: false,
      degraded: true,
      message: info.message,
    }
  }
}

/** 关键词搜剧。上游搜索分页给的是游标（search_id/passback 合成的字符串）。 */
export async function searchDramas(keyword: string, cursor?: string): Promise<DramaListResult> {
  try {
    const client = await getClient()
    const page = await client.search(keyword, cursor ? { cursor } : {})
    return {
      provider: DRAMA_PROVIDER,
      items: page.items.map(toCard),
      cursor: page.cursor ?? null,
      hasMore: Boolean(page.has_more) && Boolean(page.cursor),
      degraded: false,
      message: null,
    }
  } catch (err) {
    const info = describeDramaError(err)
    return {
      provider: DRAMA_PROVIDER,
      items: [],
      cursor: null,
      hasMore: false,
      degraded: true,
      message: info.message,
    }
  }
}

export interface DramaEpisode {
  id: string
  number: number
  title: string
  playable: boolean
}

export interface DramaDetail {
  provider: typeof DRAMA_PROVIDER
  degraded: boolean
  message: string | null
  drama: {
    id: string
    title: string
    description: string
    episodeCount: number
    coverUrl: string | null
    tags: string[]
    /** 热度（红果热度值），取不到给 0。 */
    heat: number
    /** 简介下方的"全 N 集"之类的一句短标；没有就不显示。 */
    rightText: string
    /** 多季短剧的全部季（按季序升序）；单季剧为空数组。 */
    seasons: DramaSeason[]
    episodes: DramaEpisode[]
  } | null
}

export interface DramaSeason {
  id: string
  title: string
  index: number
  episodeCount: number
  coverUrl: string | null
  /** 是不是当前正在看的这一季。 */
  current: boolean
}

/**
 * 剧详情 + 全部分集。
 *
 * 分两跳：getSeries 给简介/封面/标签，listEpisodes 给分集。上游的分集接口
 * 不分页（一次给全，最长见过 300+ 集），所以不做翻页。
 */
export async function getDramaDetail(seriesId: string): Promise<DramaDetail> {
  try {
    const client = await getClient()
    // 第 3 跳（全季）是锦上添花：拿不到就退化成单季，不影响详情与分集。
    const [series, eps, album] = await Promise.all([
      client.getSeries(seriesId),
      client.listEpisodes(seriesId),
      client.seasons(seriesId).catch(() => null),
    ])
    const seasons: DramaSeason[] = (album?.seasons ?? [])
      .slice()
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((x) => ({
        id: x.series_id,
        title: (x.title ?? '').trim(),
        index: Number(x.index) || 0,
        episodeCount: Number(x.episode_count) || 0,
        coverUrl: coverUrlFor(coverPathFromUrl(x.cover_url)),
        current: x.series_id === seriesId,
      }))
    const tags = (series.rows ?? [])
      .filter((r) => r.kind === 3 && typeof r.text === 'string' && r.text.trim().length > 0)
      .map((r) => r.text.trim())
      .slice(0, 8)
    return {
      provider: DRAMA_PROVIDER,
      degraded: false,
      message: null,
      drama: {
        id: series.id,
        title: series.title,
        description: series.description ?? '',
        episodeCount: series.episode_count ?? eps.items.length,
        coverUrl: coverUrlFor(coverPathFromUrl(series.cover_url)),
        tags,
        heat: Number(series.heat) || 0,
        rightText: (series.right_text ?? '').trim(),
        seasons: seasons.length > 1 ? seasons : [],
        episodes: eps.items.map((e) => ({
          id: e.id,
          number: e.number,
          title: (e.title ?? '').trim() || `第${e.number}集`,
          playable: e.playable !== false,
        })),
      },
    }
  } catch (err) {
    const info = describeDramaError(err)
    return {
      provider: DRAMA_PROVIDER,
      degraded: info.degraded,
      message: info.message,
      drama: null,
    }
  }
}

// ---------------------------------------------------------------- 播放模型与转码

/** 单集播放模型的内存缓存（3 分钟）：同一集反复要时不再打上游解析接口。 */
const PLAYBACK_CACHE_TTL_MS = 3 * 60_000
const playbackCache = new Map<string, { at: number; value: PlaybackResultLite }>()
const resolving = new Map<string, Promise<PlaybackResultLite>>()

interface PlaybackResultLite {
  playback: Playback
  key: string | null
}

/** 从上游解析一集的可播地址与内容密钥（带缓存和并发去重）。 */
async function resolvePlaybackCached(episodeId: string): Promise<PlaybackResultLite> {
  const hit = playbackCache.get(episodeId)
  if (hit && Date.now() - hit.at < PLAYBACK_CACHE_TTL_MS) return hit.value
  const inflight = resolving.get(episodeId)
  if (inflight) return inflight
  const p = (async () => {
    const client = await getClient()
    const res = await client.resolvePlayback(episodeId)
    const key: ContentKey | undefined = res.contentKey
    const value: PlaybackResultLite = {
      playback: res.playback,
      // 只有加密分集需要密钥；ffmpeg 的 -decryption_key 认小写 16 字节 hex。
      key: res.playback.protected ? (key?.key ?? null) : null,
    }
    playbackCache.set(episodeId, { at: Date.now(), value })
    // 控制 map 大小：每部剧看起来每集都会进来，上限 200 条足够，超了淘汰最早的。
    if (playbackCache.size > 200) {
      const oldest = playbackCache.keys().next().value
      if (oldest !== undefined) playbackCache.delete(oldest)
    }
    return value
  })()
  resolving.set(episodeId, p)
  try {
    return await p
  } finally {
    resolving.delete(episodeId)
  }
}

/** 按清晰度选流；请求的档位不存在时落到最接近的档位（优先不高于请求值）。 */
export function pickDramaStream(streams: Stream[], definition: string): { stream: Stream; definition: string } | null {
  if (streams.length === 0) return null
  const wanted = DRAMA_DEFINITION_HEIGHTS[definition] ?? DRAMA_DEFINITION_HEIGHTS[DEFAULT_DEFINITION]!
  const withHeight = streams
    .map((s) => ({ s, h: DRAMA_DEFINITION_HEIGHTS[s.definition ?? ''] ?? s.height ?? 0 }))
    .filter((x) => x.s.url)
    .sort((a, b) => a.h - b.h)
  if (withHeight.length === 0) return null
  const exact = withHeight.find((x) => x.s.definition === definition)
  if (exact) return { stream: exact.s, definition: definition }
  const below = [...withHeight].reverse().find((x) => x.h <= wanted)
  const chosen = below ?? withHeight[0]!
  return { stream: chosen.s, definition: chosen.s.definition ?? `${chosen.h ? chosen.h + 'p' : DEFAULT_DEFINITION}` }
}

/** 分集可选的清晰度（按高度升序）。 */
export function availableDefinitions(streams: Stream[]): string[] {
  return [...new Set(streams.map((s) => s.definition).filter((d): d is string => Boolean(d)))]
    .filter((d) => d in DRAMA_DEFINITION_HEIGHTS)
    .sort((a, b) => DRAMA_DEFINITION_HEIGHTS[a]! - DRAMA_DEFINITION_HEIGHTS[b]!)
}

/** 分集 / 清晰度参数的合法形状（也是缓存路径的安全边界）。 */
export function isValidEpisodeId(id: string): boolean {
  return /^\d{5,25}$/.test(id)
}

export function normalizeDefinition(def: string | undefined | null): string {
  if (def && def in DRAMA_DEFINITION_HEIGHTS) return def
  return DEFAULT_DEFINITION
}

/** 转码产物路径。两个参数都先过白名单，杜绝路径穿越。 */
export function dramaCacheFilePath(episodeId: string, definition: string): string | null {
  if (!isValidEpisodeId(episodeId)) return null
  const def = normalizeDefinition(definition)
  return join(DRAMA_CACHE_DIR, `${episodeId}-${def}.mp4`)
}

// ---- 上游片源下载（并行 Range）

/**
 * 片源地址白名单：只允许 https 公网地址（测试用 `http://0.0.0.0:<port>` 是唯一例外，
 * 与在线曲库测试里的 stub 约定一致）。片源 URL 来自上游接口而非用户输入，但把
 * "服务端拿着外网地址去 fetch" 这件事再收一道口，成本几乎为零。
 */
export function isAllowedMediaUrl(raw: string): boolean {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  const host = u.hostname.toLowerCase()
  if (u.protocol === 'http:') return host === '0.0.0.0'
  if (u.protocol !== 'https:') return false
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false
  if (host.startsWith('127.') || host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.')) {
    return false
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false
  return true
}

/** 下载片源的 UA：CDN 对浏览器 UA 与空 UA 都可能给非 200，统一用桌面 Chrome。 */
const MEDIA_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 单集片源大小上限：短剧一集 60~90 秒，正常 1~5MB；上限只防上游异常给出巨型文件。 */
const MAX_SOURCE_BYTES = 64 * 1024 * 1024

/**
 * 上游 CDN 对单连接有速率限制（参考项目 hongguo-open-player 实测约 256KB/s）。
 * 一集 1080p 约 3MB，单连接要拉十几秒；并发 3~6 个 Range 并发拉通常 1 秒左右。
 * 所以这里先并行把加密片源整集下到本地，再让 ffmpeg 从磁盘读 —— ffmpeg 的
 * http 输入是单连接顺序读，享受不到并行。
 */

async function fetchMediaChunk(url: string, start: number, end: number): Promise<Buffer> {
  let lastErr: unknown = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          range: `bytes=${start}-${end}`,
          'accept-encoding': 'identity',
          'user-agent': MEDIA_UA,
        },
        signal: AbortSignal.timeout(15_000),
      })
      if (res.status !== 206) throw new Error(`分片 ${start}-${end} 返回 ${res.status}`)
      const cr = res.headers.get('content-range') ?? ''
      if (!cr.startsWith(`bytes ${start}-${end}/`)) throw new Error(`分片 ${start}-${end} content-range 异常：${cr}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.byteLength !== end - start + 1) throw new Error(`分片 ${start}-${end} 长度不符：${buf.byteLength}`)
      return buf
    } catch (err) {
      lastErr = err
      if (attempt < 2) await sleep(250 * (attempt + 1))
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('分片下载失败')
}

/** 拉取并对齐写入一个片源地址（支持 Range 就并行分片，不支持就整包读）。 */
async function downloadOneMediaUrl(url: string, destPath: string): Promise<number> {
  // 探测：只请求第 1 个字节，看它是否支持 Range 以及总长。
  const probe = await fetch(url, {
    headers: { range: 'bytes=0-0', 'accept-encoding': 'identity', 'user-agent': MEDIA_UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (probe.status === 200) {
    // 不支持 Range（或忽略了 Range 直接给整份）：整包拿走即可。
    const buf = Buffer.from(await probe.arrayBuffer())
    if (buf.byteLength === 0 || buf.byteLength > MAX_SOURCE_BYTES) throw new Error('片源大小异常')
    await writeFile(destPath, buf)
    return buf.byteLength
  }
  if (probe.status !== 206) {
    await probe.body?.cancel().catch(() => {})
    throw new Error(`片源探测返回 ${probe.status}`)
  }
  const cr = probe.headers.get('content-range') ?? ''
  await probe.body?.cancel().catch(() => {})
  const m = /^bytes 0-0\/(\d+)$/.exec(cr)
  const total = m ? Number(m[1]) : NaN
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_SOURCE_BYTES) throw new Error('片源大小异常：' + cr)

  // 并发数跟着文件大小走：小文件（<512KB）单连接就够，避免为几百 KB 发 6 个请求。
  const concurrency = Math.min(6, Math.max(1, Math.ceil(total / (512 * 1024))))
  if (concurrency === 1) {
    const buf = await fetchMediaChunk(url, 0, total - 1)
    await writeFile(destPath, buf)
    return total
  }
  const chunkSize = Math.ceil(total / concurrency)
  const tasks: Array<Promise<Buffer>> = []
  for (let i = 0; i < concurrency; i += 1) {
    const start = i * chunkSize
    const end = Math.min(start + chunkSize - 1, total - 1)
    if (start > end) break
    tasks.push(fetchMediaChunk(url, start, end))
  }
  const chunks = await Promise.all(tasks)
  const joined = Buffer.concat(chunks)
  if (joined.byteLength !== total) throw new Error('片源总长不符')
  await writeFile(destPath, joined)
  return total
}

/**
 * 把加密片源整集下到本地文件：主地址失败就按顺序试备用地址（backup_url）。
 * 导出给测试用（stub 上游验证并行 Range 与字节一致）。
 */
export async function downloadDramaSource(urls: string[], destPath: string): Promise<number> {
  const candidates = urls.filter((u) => typeof u === 'string' && isAllowedMediaUrl(u))
  if (candidates.length === 0) throw new Error(DRAMA_TRANSCODE_FAILED_MESSAGE)
  let lastErr: unknown = null
  for (const url of candidates) {
    try {
      return await downloadOneMediaUrl(url, destPath)
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(DRAMA_TRANSCODE_FAILED_MESSAGE)
}

// ---- ffmpeg 探测

let ffmpegProbe: { ok: boolean; at: number } | null = null

/** ffmpeg 是否可用（结果缓存 60 秒；安装后不用重启服务）。 */
export function ffmpegAvailable(): boolean {
  if (ffmpegProbe && Date.now() - ffmpegProbe.at < 60_000) return ffmpegProbe.ok
  let ok = false
  try {
    const r = spawnSync(FFMPEG_PATH, ['-hide_banner', '-version'], { windowsHide: true, timeout: 5000 })
    ok = r.status === 0 && /ffmpeg version/i.test(String(r.stdout ?? ''))
  } catch {
    ok = false
  }
  ffmpegProbe = { ok, at: Date.now() }
  return ok
}

/** 测试用：丢掉探测缓存。 */
export function resetFfmpegProbeForTest(): void {
  ffmpegProbe = null
}

// ---- 转码任务队列

type JobState = 'queued' | 'transcoding' | 'failed'

interface TranscodeTask {
  urls: string[]
  key: string | null
  height: number
  durationSeconds: number
}

interface TranscodeJob {
  key: string
  episodeId: string
  definition: string
  state: JobState
  error: string | null
  errorCode: string | null
  failedAt: number
  /** 预热任务（详情页预热 / 下一集预取）：优先级低，真实播放请求到来时会被抢占取消。 */
  warm: boolean
  /** 转码进度 0-100（解析 ffmpeg -progress），排队中为 0。 */
  progress: number
  /** 子进程拉起后挂上的终止回调（取消预热时用）。 */
  kill: (() => void) | null
}

const jobs = new Map<string, TranscodeJob>()
const waiters: Array<{ job: TranscodeJob; start: () => void }> = []
let active = 0
const MAX_CONCURRENCY = Math.max(1, Number.parseInt(process.env.WL_DRAMA_TRANSCODE_CONCURRENCY ?? '', 10) || 1)

/**
 * x264 参数（可调，默认值是 NAS 实测出来的甜点）：
 *   - 实测机：Amlogic S922X（6 核 ARMv8）+ wl-app 配额 3 核；
 *     480p / veryfast / crf26 / 2 线程 = 约 16 秒一集（55 秒片长），产物约 1.8MB；
 *     ultrafast 快 5 秒但产物涨到 5.7MB（3 倍多），superfast 不省时反而更肥，所以不用；
 *   - 线程数不是越大越快：4 线程反而比 2 线程慢（20s vs 16s），2 线程已吃满 3 核配额。
 */
const X264_PRESET = process.env.WL_DRAMA_X264_PRESET ?? 'veryfast'
const X264_CRF = process.env.WL_DRAMA_X264_CRF ?? '26'
const X264_THREADS = String(Math.max(1, Number.parseInt(process.env.WL_DRAMA_THREADS ?? '', 10) || 2))

function jobKey(episodeId: string, definition: string): string {
  return `${episodeId}:${definition}`
}

/** 失败任务保留一小会儿（让前端连轮询时看到同一个失败），之后允许重新尝试。 */
const FAILED_JOB_RETENTION_MS = 60_000

function pump(): void {
  while (active < MAX_CONCURRENCY && waiters.length > 0) {
    const next = waiters.shift()!
    active += 1
    next.start()
  }
}

/**
 * 取消所有预热任务（排队中的 + 正在跑的）。
 *
 * 为什么需要：NAS 上转一集约 16 秒，同一时刻只跑一个任务。详情页/下一集预热
 * 是为了让用户少等，但用户随时可能直接点另一集 —— 如果预热还占着唯一的转码位，
 * 真实请求就得白等十几秒。所以真实请求一到，先把预热让位（不是失败，只是取消）。
 */
function cancelWarmJobs(): void {
  for (let i = waiters.length - 1; i >= 0; i -= 1) {
    const item = waiters[i]!
    if (!item.job.warm) continue
    waiters.splice(i, 1)
    if (jobs.get(item.job.key) === item.job) jobs.delete(item.job.key)
  }
  for (const job of [...jobs.values()]) {
    if (!job.warm || job.state !== 'transcoding') continue
    if (jobs.get(job.key) === job) jobs.delete(job.key)
    job.kill?.()
  }
}

function enqueueTranscode(
  episodeId: string,
  definition: string,
  task: TranscodeTask,
  warm: boolean,
): TranscodeJob {
  const key = jobKey(episodeId, definition)
  const existing = jobs.get(key)
  if (existing && (existing.state !== 'failed' || Date.now() - existing.failedAt < FAILED_JOB_RETENTION_MS)) {
    // 同 key 的真实请求命中正在预热/排队的任务：升级为高优先级，继续用这同一个任务。
    if (!warm) existing.warm = false
    return existing
  }

  if (!warm) cancelWarmJobs()

  const job: TranscodeJob = {
    key,
    episodeId,
    definition,
    state: 'queued',
    error: null,
    errorCode: null,
    failedAt: 0,
    warm,
    progress: 0,
    kill: null,
  }
  jobs.set(key, job)

  const run = async (): Promise<void> => {
    job.state = 'transcoding'
    try {
      await runFfmpegTranscode(episodeId, definition, task, job)
      if (jobs.get(key) === job) jobs.delete(key)
      await evictDramaCache().catch(() => {})
    } catch (err) {
      // 已被取消（预热让位）：不是失败 —— 不写 failed 状态，也不作废解析缓存。
      if (jobs.get(key) !== job) return
      job.state = 'failed'
      job.failedAt = Date.now()
      const message = err instanceof Error ? err.message : DRAMA_TRANSCODE_FAILED_MESSAGE
      job.error = message
      job.errorCode = 'TRANSCODE_FAILED'
      // 解析缓存作废：下一次尝试会重新向 SDK 要一份新的播放地址。
      playbackCache.delete(episodeId)
    } finally {
      job.kill = null
      active -= 1
      pump()
    }
  }

  waiters.push({ job, start: () => void run() })
  pump()
  return job
}

/** 真正拉起 ffmpeg：下载 → 解密（cenc-aes-ctr）→ 转 H.264/AAC faststart MP4。 */
async function runFfmpegTranscode(
  episodeId: string,
  definition: string,
  task: TranscodeTask,
  job: TranscodeJob,
): Promise<void> {
  const finalPath = dramaCacheFilePath(episodeId, definition)
  if (!finalPath) throw new Error(DRAMA_NOT_FOUND_MESSAGE)
  await mkdir(DRAMA_CACHE_DIR, { recursive: true })

  // 磁盘余量守卫：和上传/在线曲库同一条底线 —— 别把 NAS 的盘写满。
  try {
    const { statfs } = await import('node:fs/promises')
    const fsInfo = await statfs(DRAMA_CACHE_DIR)
    const free = Number(fsInfo.bavail) * Number(fsInfo.bsize)
    if (free < MIN_FREE_BYTES) {
      throw new Error('磁盘剩余空间不足，暂时不能缓存短剧')
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('磁盘剩余空间不足')) throw err
    // statfs 不可用的平台不拦：余量守卫是保护，不是功能的前置条件。
  }

  const partPath = `${finalPath}.part`
  // 加密片源先并行分片下到本地（.src.part），再让 ffmpeg 从磁盘读：
  // 单连接 CDN 限速下这是首播等待时间的大头；失败时由 downloadDramaSource
  // 依次换 backup_url。无论后面成不成，finally 都会把这个中间文件删掉。
  const sourcePath = `${finalPath}.src.part`
  try {
    await downloadDramaSource(task.urls, sourcePath)
  } catch (err) {
    await rm(sourcePath, { force: true }).catch(() => {})
    throw err instanceof Error ? err : new Error(DRAMA_TRANSCODE_FAILED_MESSAGE)
  }

  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats']
  if (task.key) args.push('-decryption_key', task.key)
  args.push('-i', sourcePath)
  args.push('-map', '0:v:0', '-map', '0:a:0?')
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    X264_PRESET,
    '-crf',
    X264_CRF,
    '-pix_fmt',
    'yuv420p',
    // 默认 2 线程：NAS 实测 2 线程就能吃满 3 核配额，再多反而因抢占变慢。
    '-threads',
    X264_THREADS,
    '-vf',
    `scale=-2:${Math.max(2, task.height - (task.height % 2))}`,
  )
  args.push('-c:a', 'aac', '-b:a', '96k', '-ac', '2')
  args.push('-movflags', '+faststart', '-f', 'mp4', partPath)

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(FFMPEG_PATH, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let stderrTail = ''
      const timer = setTimeout(() => {
        stderrTail += '\n[timeout]'
        child.kill('SIGKILL')
      }, TRANSCODE_TIMEOUT_MS)
      // 让"取消预热"能杀掉正在跑的 ffmpeg（不是失败，是用户点了别的集）
      job.kill = () => child.kill('SIGKILL')

      // ffmpeg -progress 每约 0.5 秒在 stdout 打一行 key=value：
      //   out_time_us / out_time_ms（历史原因两者都是微秒）→ 用来算百分比。
      let outAcc = ''
      child.stdout?.on('data', (chunk: Buffer) => {
        outAcc += chunk.toString('utf8')
        let nl: number
        while ((nl = outAcc.indexOf('\n')) >= 0) {
          const line = outAcc.slice(0, nl).trim()
          outAcc = outAcc.slice(nl + 1)
          const m = /^out_time_(?:us|ms)=(\d+)$/.exec(line)
          if (m && task.durationSeconds > 0) {
            const done = Number(m[1]) / 1_000_000
            job.progress = Math.max(0, Math.min(99, Math.floor((done / task.durationSeconds) * 100)))
          } else if (line === 'progress=end') {
            job.progress = 99
          }
        }
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-800)
      })
      child.on('error', (err) => {
        clearTimeout(timer)
        reject(new Error(DRAMA_TRANSCODE_FAILED_MESSAGE + '（' + err.message + '）'))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) {
          resolve()
          return
        }
        // 被取消的预热任务（jobs 里已不是它）不当作错误刷日志
        if (jobs.get(job.key) === job) {
          console.error('[drama] ffmpeg 退出码', code, stderrTail.trim().slice(-300))
        }
        reject(new Error(DRAMA_TRANSCODE_FAILED_MESSAGE))
      })
    })
  } catch (err) {
    // 失败或被取消：半成品 part 立刻删掉，别让它占着盘等到下次重启才被清。
    await rm(partPath, { force: true }).catch(() => {})
    throw err
  } finally {
    // 中间片源文件（加密的）用完就删：盘上只留可播放的 H.264 产物。
    await rm(sourcePath, { force: true }).catch(() => {})
  }

  await rename(partPath, finalPath)
  const now = new Date()
  await utimes(finalPath, now, now).catch(() => {})
}

/** 缓存超过上限时按 mtime 从旧到新删（跳过正在写的 .part）。 */
export async function evictDramaCache(maxBytes = DRAMA_CACHE_MAX_BYTES): Promise<void> {
  let names: string[]
  try {
    names = (await readdir(DRAMA_CACHE_DIR)).filter((n) => n.endsWith('.mp4'))
  } catch {
    return
  }
  const entries: Array<{ path: string; size: number; mtimeMs: number }> = []
  for (const name of names) {
    const p = join(DRAMA_CACHE_DIR, name)
    try {
      const st = await stat(p)
      entries.push({ path: p, size: st.size, mtimeMs: st.mtimeMs })
    } catch {
      /* 文件刚被删，忽略 */
    }
  }
  let total = entries.reduce((sum, e) => sum + e.size, 0)
  if (total <= maxBytes) return
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
  for (const e of entries) {
    if (total <= maxBytes) break
    await rm(e.path, { force: true }).catch(() => {})
    total -= e.size
  }
}

/** 启动时清掉上次进程被强杀留下的 .part（与在线曲库的 cleanupStaleOnlineCache 同理）。 */
export async function cleanupDramaCache(): Promise<void> {
  try {
    const names = await readdir(DRAMA_CACHE_DIR)
    await Promise.all(
      names
        .filter((n) => n.endsWith('.part'))
        .map((n) => rm(join(DRAMA_CACHE_DIR, n), { force: true }).catch(() => {})),
    )
  } catch {
    /* 目录还不存在，没什么可清的 */
  }
}

// ---- 播放接口

export interface EpisodePlaybackInfo {
  provider: typeof DRAMA_PROVIDER
  episodeId: string
  definition: string
  definitions: string[]
  /**
   * ready = 缓存文件已就位，可以直接把 streamUrl 交给 <video>；
   * transcoding/queued = 服务端正在转码，前端过一两秒再问一次；
   * failed = 不能播，message 里写着原因。
   */
  state: 'ready' | 'queued' | 'transcoding' | 'failed'
  durationSeconds: number
  /** 转码进度 0-100（ready=100，排队中=0）；前端用来显示"正在转码 45%"。 */
  progress: number
  streamUrl: string
  error: string | null
  errorCode: string | null
  /** 服不可用（没网/风控）：仍然 200，前端展示 message。 */
  degraded: boolean
  message: string | null
}

function failedPlayback(
  episodeId: string,
  definition: string,
  definitions: string[],
  message: string,
  errorCode: string,
  degraded = false,
): EpisodePlaybackInfo {
  return {
    provider: DRAMA_PROVIDER,
    episodeId,
    definition,
    definitions,
    state: 'failed',
    durationSeconds: 0,
    progress: 0,
    streamUrl: '',
    error: message,
    errorCode,
    degraded,
    message,
  }
}

/**
 * 问某一集"现在能不能播 / 正在转码 / 转失败了"。
 *
 * 副作用：如果缓存里还没有这一集，这里会**启动**转码任务（排队或立刻跑）。
 * 前端轮询这个接口，直到 state 变成 ready 再把 streamUrl 交给 <video>。
 */
export async function getEpisodePlayback(
  episodeId: string,
  definitionInput?: string | null,
  opts?: { warm?: boolean },
): Promise<EpisodePlaybackInfo> {
  const definition = normalizeDefinition(definitionInput)
  const warm = opts?.warm === true
  if (!isValidEpisodeId(episodeId)) {
    return failedPlayback(episodeId, definition, [], DRAMA_NOT_FOUND_MESSAGE, 'BAD_EPISODE')
  }

  // ① 已经转好（或正在转）就先看缓存文件，不必重新解析播放模型。
  const cachedPath = dramaCacheFilePath(episodeId, definition)
  if (cachedPath) {
    const hit = await stat(cachedPath).catch(() => null)
    if (hit && hit.size > 0) {
      return {
        provider: DRAMA_PROVIDER,
        episodeId,
        definition,
        definitions: definitionsOf(episodeId),
        state: 'ready',
        durationSeconds: 0,
        progress: 100,
        streamUrl: streamUrlFor(episodeId, definition),
        error: null,
        errorCode: null,
        degraded: false,
        message: null,
      }
    }
  }

  // ①.5 风控冷却中：不再向播放接口要新地址（缓存文件已在上一步放行），
  // 免得把匿名设备配额和上游惩罚窗口越刷越长。
  const coolMs = dramaRiskCooldownRemainingMs()
  if (coolMs > 0) {
    return failedPlayback(
      episodeId,
      definition,
      definitionsOf(episodeId),
      `短剧源正在风控冷却，约 ${Math.ceil(coolMs / 1000)} 秒后自动恢复`,
      'RISK_COOLDOWN',
      true,
    )
  }

  // ② 查已有的失败任务（短时间内不重复烧 CPU）
  const existing = jobs.get(jobKey(episodeId, definition))
  if (existing && existing.state === 'failed' && Date.now() - existing.failedAt < FAILED_JOB_RETENTION_MS) {
    return {
      ...failedPlayback(episodeId, definition, definitionsOf(episodeId), existing.error ?? DRAMA_TRANSCODE_FAILED_MESSAGE, existing.errorCode ?? 'TRANSCODE_FAILED'),
    }
  }
  if (existing) {
    // 真实播放请求命中正在预热/排队的任务：升级为高优先级，后续不再被 cancelWarmJobs 取消。
    if (!warm) existing.warm = false
    return {
      provider: DRAMA_PROVIDER,
      episodeId,
      definition,
      definitions: definitionsOf(episodeId),
      state: existing.state,
      durationSeconds: 0,
      progress: existing.progress,
      streamUrl: '',
      error: null,
      errorCode: null,
      degraded: false,
      message: null,
    }
  }

  // ③ 必须向上游解析播放模型
  let resolved: PlaybackResultLite
  try {
    resolved = await resolvePlaybackCached(episodeId)
  } catch (err) {
    const info = describeDramaError(err)
    if (info.code === 'ANONYMOUS_LIMITED' || info.code === 'RATE_LIMITED') noteDramaRiskCooldown()
    return failedPlayback(episodeId, definition, [], info.message, info.code, info.degraded)
  }

  const streams = resolved.playback.streams ?? []
  const definitions = availableDefinitions(streams)
  const picked = pickDramaStream(streams, definition)
  if (!picked || !picked.stream.url) {
    return failedPlayback(episodeId, definition, definitions, DRAMA_NOT_FOUND_MESSAGE, 'NO_STREAM')
  }
  const chosenDef = picked.definition
  const chosenPath = dramaCacheFilePath(episodeId, chosenDef)
  const durationSeconds = Number(resolved.playback.duration_seconds) || 0

  if (resolved.playback.protected && !resolved.key) {
    return failedPlayback(episodeId, chosenDef, definitions, DRAMA_KEY_MISSING_MESSAGE, 'KEY_MISSING')
  }

  // 请求的档位没命中缓存，但选中的档位（可能被降档）其实已经转好了：
  // 直接说 ready，绝不为一份已经躺在盘上的文件再排一次转码。
  if (chosenPath) {
    const done = await stat(chosenPath).catch(() => null)
    if (done && done.size > 0) {
      return {
        provider: DRAMA_PROVIDER,
        episodeId,
        definition: chosenDef,
        definitions,
        state: 'ready',
        durationSeconds,
        progress: 100,
        streamUrl: streamUrlFor(episodeId, chosenDef),
        error: null,
        errorCode: null,
        degraded: false,
        message: null,
      }
    }
  }

  if (!ffmpegAvailable()) {
    return failedPlayback(episodeId, chosenDef, definitions, DRAMA_FFMPEG_MISSING_MESSAGE, 'FFMPEG_MISSING')
  }

  const height = DRAMA_DEFINITION_HEIGHTS[chosenDef] ?? DRAMA_DEFINITION_HEIGHTS[DEFAULT_DEFINITION]!
  const job = enqueueTranscode(
    episodeId,
    chosenDef,
    {
      urls: [picked.stream.url, picked.stream.backup_url].filter((u): u is string => typeof u === 'string' && u.length > 0),
      key: resolved.playback.protected ? resolved.key : null,
      height,
      durationSeconds,
    },
    warm,
  )

  return {
    provider: DRAMA_PROVIDER,
    episodeId,
    definition: chosenDef,
    definitions,
    state: job.state,
    durationSeconds,
    progress: job.progress,
    streamUrl: job.state === 'failed' ? '' : streamUrlFor(episodeId, chosenDef),
    error: job.error,
    errorCode: job.errorCode,
    degraded: false,
    message: job.error,
  }
}

/** 播放接口里"这一集有哪些清晰度"：从内存缓存里翻（没解析过就给空数组）。 */
function definitionsOf(episodeId: string): string[] {
  const hit = playbackCache.get(episodeId)
  if (!hit) return []
  return availableDefinitions(hit.value.playback.streams ?? [])
}

export function streamUrlFor(episodeId: string, definition: string): string {
  return `/api/drama/stream/${encodeURIComponent(episodeId)}?def=${encodeURIComponent(definition)}`
}

/** 已转码文件的只读流（供路由层出 Range）。文件不存在返回 null。 */
export async function openDramaStream(
  episodeId: string,
  definitionInput?: string | null,
): Promise<{ path: string; size: number } | null> {
  const definition = normalizeDefinition(definitionInput)
  const path = dramaCacheFilePath(episodeId, definition)
  if (!path) return null
  const st = await stat(path).catch(() => null)
  if (!st || !st.isFile() || st.size === 0) return null
  return { path, size: st.size }
}

/** 给路由层用：打开 Range 文件流。 */
export function createDramaFileStream(path: string, start: number, end: number): NodeJS.ReadableStream {
  return createReadStream(path, { start, end })
}

/** Range 头解析（bytes=a-b / bytes=a- / bytes=-n），与在线曲库/文件服务同一套语义。 */
export function parseRangeHeader(
  header: string | undefined,
  total: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return null
  const rawStart = m[1] ?? ''
  const rawEnd = m[2] ?? ''
  if (!rawStart && !rawEnd) return null
  let start: number
  let end: number
  if (!rawStart) {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable'
    start = Math.max(0, total - suffix)
    end = total - 1
  } else {
    start = Number(rawStart)
    end = rawEnd ? Math.min(Number(rawEnd), total - 1) : total - 1
    if (!Number.isFinite(start) || start >= total || start > end) return 'unsatisfiable'
  }
  return { start, end }
}
