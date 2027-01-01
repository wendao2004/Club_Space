/**
 * 局域网投屏（屏幕广播）中继。
 *
 * 要解决的问题：把一台电脑的屏幕画面通过本平台实时广播给局域网里的其他设备
 * （浏览器 / PC 客户端 / Android TV 客户端），后续再做「观看端反向控制」。
 *
 * ## 为什么是「服务端中继压缩帧」而不是 WebRTC
 *
 *   1. **形状对不上。** WebRTC 是点对点（或需要 SFU），N 个观众就是 N 条上行
 *      媒体流；这台 NAS 是 6 核 ARM、512MB 容器，跑不了 SFU，而社团/教室场景
 *      恰恰是「一个人投、很多人看」。
 *   2. **接收端要能覆盖客户端。** 项目里真实的接收端除了浏览器还有 Android TV
 *      原生客户端（无 WebView、无 WebRTC）。中继的是**标准 JPEG 帧**：浏览器
 *      / PC 客户端用 WebSocket 拿二进制帧，TV 这种只能用 HttpURLConnection 的
 *      客户端用 `multipart/x-mixed-replace`（MJPEG）流——几十行就能解码。
 *   3. **服务端几乎零 CPU。** 只做转发，不解码不转码；发送端（电脑）在浏览器
 *      里用 canvas 把画面缩到目标分辨率、压成 JPEG，服务端原样转给观看端。
 *      带宽也落在局域网内：720p@10fps 大约 2-5 Mbps。
 *   4. **给「后续控制」留了同一根管子。** 观看端 → 发送端的输入事件（鼠标
 *      归一化坐标 / 按键）走同一条 WebSocket 的 JSON 文本消息，服务端只做
 *      白名单校验与转发，不需要再引入一条信令链路。
 *
 * ## 协议速览
 *
 * - 发送端：`GET /api/screen/cast?title=...`（WebSocket，Cookie 会话鉴权）
 *   - 服务端 → 发送端：`{type:'started', castId, ...}` / `{type:'viewers', count}` /
 *     `{type:'control', from, fromName, event}`（仅当允许控制）/ `{type:'stopped', reason}`
 *   - 发送端 → 服务端：二进制 JPEG 帧；文本 JSON `{type:'meta', width, height, fps, title?}`、
 *     `{type:'control', enabled:boolean}`（允许观看端控制）、`{type:'stop'}`
 * - 音频：与画面同一条 WebSocket（发送端 → 服务端 → 观看端），二进制消息首字节 0x01
 *   为音频包（JPEG 首字节是 0xFF，天然区分，旧客户端/旧视频帧不受影响）：
 *   `[0x01][u16 LE sampleRate][u8 channels][u16 LE pcmBytes][s16le PCM...]`
 *   采用 **未压缩 16bit PCM 48kHz**（与 scrcpy `--audio-codec=raw`、LanCast 无损档同思路）：
 *   局域网带宽充裕（立体声 1.5Mbps）时零编码延迟、浏览器与老电视都能直接播，
 *   不依赖 Opus 编码器（老 Android API 21 的 MediaCodec Opus 支持不稳）。
 *   TV 端不走 WebSocket，另有 `GET /api/screen/casts/:id/audio`（同一音频包格式的 HTTP 长流）。
 * - H.264 模式（WebCodecs 编码，低延迟高帧率首选）：二进制消息首字节 0x02：
 *   `[0x02][u8 flags(bit0=key)][u32 LE ptsMs][u16 LE width][u16 LE height][u32 LE dataLen][Annex-B H.264...]`
 *   发送端用 WebCodecs `VideoEncoder`（`avc.format:'annexb'`，`latencyMode:'realtime'`，2 秒一个关键帧）；
 *   浏览器观看端走同一条 WebSocket，用 `VideoDecoder`（不传 description → 按 Annex-B 解析，`optimizeForLatency`）解码；
 *   TV 端走 `GET /api/screen/casts/:id/h264`（同样的 14 字节头包序列，MediaCodec 硬解直出 SurfaceView）。
 *   服务端为 H.264 维护**最近一个 GOP 缓存**（从最新关键帧起，≤8MB）：新观众/新 TV 连接先补发整段 GOP，
 *   不用等下一个关键帧；慢客户端不是丢单帧（会花屏），而是跳过直到下一个关键帧再恢复（waitKey）。
 * - 观看端（浏览器/PC 客户端）：`GET /api/screen/watch?castId=...`（WebSocket）
 *   - 服务端 → 观看端：`{type:'ready', ...}` / 二进制 JPEG 帧 / 二进制音频包 / `{type:'meta', ...}` /
 *     `{type:'ended', reason}` / `{type:'viewers', count}`
 *   - 观看端 → 服务端：`{type:'control', event}`（仅在发送端开启了允许控制时转发）
 * - 观看端（TV 等简单客户端）：`GET /api/screen/casts/:id/stream`（MJPEG 长流）
 *   与 `GET /api/screen/casts/:id/frame`（最新一帧快照）
 * - 发现/管理：`GET /api/screen/casts`、`POST /api/screen/casts/:id/stop`
 * - 列表变化通过 SSE 广播 `screen-cast` 事件（{reason, castId}），客户端重拉列表。
 *
 * ## 安全与资源边界
 *
 * - **所有入口都要求登录**（WebSocket 在建连时用 Cookie 会话鉴权，失败以 4401 关闭；
 *   HTTP 路由走 requireUser）。投屏只存在于内存，不落盘，进程重启即清空。
 * - Cookie 鉴权 + Origin 校验（有 Origin 头时必须同 Host），防跨站 WebSocket
 *   劫持（CSWSH）。
 * - 帧大小上限 `MAX_FRAME_BYTES`（同时是 ws 插件的 maxPayload）；只接受 JPEG
 *   （SOI 头 `FF D8`），避免把任意二进制塞进 MJPEG 流里喂坏观看端。
 * - 同时投屏数、单个投屏的观看人数都有上限；每个观看连接有背压丢弃（发送缓冲
 *   超过阈值就跳过这一帧，慢客户端只会看到帧率变低，不会把 NAS 内存撑爆）。
 * - 发送端最快帧率被服务端限到 ~120fps（8ms 间隔），防止恶意/异常发送端刷屏；
 *   正常高帧率投屏（30/60fps）不会撞到这个上限。
 * - 心跳 30s ping，收不到 pong 就 terminate，清理半开连接（以及对应的投屏）。
 */
import fastifyWebsocket from '@fastify/websocket'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomBytes } from 'node:crypto'
import { currentUser, roleAtLeast, type User } from './auth.ts'
import { HttpError } from './files.ts'
import { broadcast } from './realtime.ts'
import { requireUser } from './routes/auth-guard.ts'

/** 单帧上限（也是 ws 插件的 maxPayload）。720p/1080p 的 JPEG 通常 60-300KB。 */
export const MAX_FRAME_BYTES = 2 * 1024 * 1024
/** 同时存在的投屏数上限。 */
export const MAX_CASTS = 4
/** 单个投屏的观看人数上限（WebSocket 与 MJPEG 合计）。 */
export const MAX_VIEWERS_PER_CAST = 24
/** MJPEG 分帧边界（multipart/x-mixed-replace）。 */
export const MJPEG_BOUNDARY = 'wlframe'

const MAX_TITLE_CHARS = 60
/** 服务端转发帧的最小间隔（≈120fps 上限；30/60fps 投屏远低于它）。 */
const MIN_FRAME_INTERVAL_MS = 8
/**
 * WebSocket 观众发送缓冲超过它就跳过这一帧。
 *
 * 取值思路：约等于「1-2 帧」的量级（720p JPEG 约 40-100KB，1080p 约 100-250KB）。
 * 阈值给太大，慢客户端会在缓冲里排队，延迟越滚越大；给太小，正常抖动就会误丢帧。
 * 256KB 在局域网下既能吸收瞬时不均，又能把积压延迟压在 ~0.1s 量级。
 */
const WS_BACKPRESSURE_BYTES = 256 * 1024
/** MJPEG 响应缓冲超过它就跳过这一帧（电视端解码慢时宁可掉帧，也不积压延迟）。 */
const MJPEG_BACKPRESSURE_BYTES = 256 * 1024
/** 音频包魔数：二进制消息首字节 0x01 = 音频（JPEG 首字节是 0xFF）。 */
export const AUDIO_MAGIC = 0x01
/** 单个音频包上限（6 字节头 + PCM；20ms 48kHz 立体声 16bit = 3840 字节）。 */
const MAX_AUDIO_PACKET_BYTES = 8192
/** 音频流响应缓冲超过它就跳过这一包（音频包很小，64KB 已能吸收不少抖动）。 */
const AUDIO_BACKPRESSURE_BYTES = 64 * 1024
/** TV 端音频长流连接上限（独立于画面观看人数，不占观众名额）。 */
const MAX_AUDIO_STREAMS = 24
/** 音频包最小间隔（≈250 包/秒上限，挡住异常发送端刷屏；正常 20ms 一包）。 */
const MIN_AUDIO_INTERVAL_MS = 4
/** H.264 视频包魔数：二进制消息首字节 0x02。 */
export const VIDEO_MAGIC = 0x02
/** H.264 包固定头长度：[magic 1][flags 1][ptsMs 4][width 2][height 2][dataLen 4]。 */
export const VIDEO_HEADER_BYTES = 14
/** H.264 包最小间隔（4ms 很宽松：60fps 才 16ms 一包，这里只挡异常刷屏）。 */
const MIN_H264_INTERVAL_MS = 4
/** 最近一个 GOP 的缓存上限（新观众从关键帧起补发；超出则等下一个关键帧）。 */
const MAX_GOP_BYTES = 8 * 1024 * 1024
/** TV 的 H.264 长流缓冲阈值（超过则跳过直到下一个关键帧，防止旧帧排队）。 */
const H264_BACKPRESSURE_BYTES = 512 * 1024
/** TV 的 H.264 长流连接上限（不占画面观众名额？占：与 MJPEG 同样计入观众人数上限校验）。 */
const MAX_H264_STREAMS = 24
const HEARTBEAT_MS = 30_000

/** 只声明用到的 WebSocket 成员，避免引入 @types/ws（项目里没有装）。 */
interface WsLike {
  readyState: number
  bufferedAmount: number
  send(data: Buffer | string, options?: { binary?: boolean }): void
  close(code?: number, reason?: string): void
  terminate(): void
  ping(): void
  on(event: string, listener: (...args: never[]) => void): void
}

interface ViewerConn {
  id: string
  userId: string
  name: string
  socket: WsLike
  joinedAt: number
  /** H.264 模式下该观众因背压被跳过，等下一个关键帧再恢复发送（丢单帧会花屏）。 */
  waitKey: boolean
}

interface H264Conn {
  id: string
  userId: string
  res: import('node:http').ServerResponse
  skipUntilKey: boolean
}

interface MjpegConn {
  id: string
  userId: string
  res: import('node:http').ServerResponse
}

interface AudioConn {
  id: string
  userId: string
  res: import('node:http').ServerResponse
}

interface Cast {
  id: string
  ownerId: string
  ownerName: string
  title: string
  width: number
  height: number
  fps: number
  startedAt: number
  sender: WsLike
  viewers: Map<string, ViewerConn>
  mjpeg: Set<MjpegConn>
  /** 音频流订阅者（TV 端走 HTTP 长流听声音；不占画面观看人数）。 */
  audioStreams: Set<AudioConn>
  /** 是否已经收到过合法音频包（列表/meta 用来显示「有声」）。 */
  hasAudio: boolean
  lastAudioAt: number
  /** 最新一帧 JPEG：供新加入的观众立刻出图，以及 /frame 快照。 */
  lastFrame: Buffer | null
  frameSeq: number
  /** 上一次真正转发的帧时刻（用于服务端节流）。 */
  lastFrameAt: number
  framesRelayed: number
  bytesRelayed: number
  /** 是否允许观看端发送控制事件（默认关闭，由发送端显式开启）。 */
  allowControl: boolean
  /** 视频编码：jpeg（兼容回落）或 h264（WebCodecs / MediaCodec 硬解）。 */
  videoCodec: 'jpeg' | 'h264'
  /** H.264 模式的 codec 字符串（如 avc1.640028），供浏览器 VideoDecoder 配置。 */
  codecString: string
  /** 是否收到过任意一种视频帧（JPEG 或 H.264）。 */
  hasVideo: boolean
  /** 最近一个 GOP（从最新关键帧起的全部 H.264 包），新观众/新 TV 连接补发用。 */
  gop: Buffer[]
  gopBytes: number
  /** TV 的 H.264 长流订阅者。 */
  h264Streams: Set<H264Conn>
  lastH264At: number
}

const casts = new Map<string, Cast>()

// ---------------------------------------------------------------- 小工具

function sendJson(socket: WsLike | null | undefined, payload: unknown): void {
  if (!socket || socket.readyState !== 1) return
  try {
    socket.send(JSON.stringify(payload))
  } catch {
    // 连接刚断；close 回调会做清理
  }
}

function closeWith(socket: WsLike, code: number, reason: string): void {
  try {
    socket.close(code, reason)
  } catch {
    try {
      socket.terminate()
    } catch {
      // 忽略
    }
  }
}

function wsUser(req: FastifyRequest): User | null {
  const user = currentUser(req)
  if (!user || user.status !== 'active') return null
  return user
}

/** 有 Origin 头时必须与请求的 Host 同源（防跨站 WebSocket 劫持）。 */
function originAllowed(req: FastifyRequest): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

function toBuffer(raw: unknown): Buffer | null {
  if (Buffer.isBuffer(raw)) return raw
  if (raw instanceof ArrayBuffer) return Buffer.from(raw)
  if (ArrayBuffer.isView(raw)) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  if (Array.isArray(raw) && raw.every(Buffer.isBuffer)) return Buffer.concat(raw)
  return null
}

function toText(raw: unknown): string | null {
  if (typeof raw === 'string') return raw
  const buf = toBuffer(raw)
  return buf ? buf.toString('utf8') : null
}

function sanitizeTitle(raw: string, user: User): string {
  // 去掉控制字符（换行/终端转义等），裁剪长度；空标题回落到「某某 的屏幕」
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARS)
  return cleaned || `${user.display_name || user.username} 的屏幕`
}

function displayNameOf(user: User): string {
  return user.display_name || user.username
}

/** 每一路连接独立的心跳：30s ping，收不到 pong 就 terminate。 */
function armHeartbeat(socket: WsLike): NodeJS.Timeout {
  let alive = true
  socket.on('pong', () => {
    alive = true
  })
  const timer = setInterval(() => {
    if (!alive) {
      try {
        socket.terminate()
      } catch {
        // 忽略
      }
      return
    }
    alive = false
    try {
      socket.ping()
    } catch {
      // 连接已断，交给 close 处理
    }
  }, HEARTBEAT_MS)
  timer.unref?.()
  return timer
}

function summaryOf(cast: Cast) {
  return {
    id: cast.id,
    title: cast.title,
    ownerId: cast.ownerId,
    ownerName: cast.ownerName,
    width: cast.width,
    height: cast.height,
    fps: cast.fps,
    viewers: cast.viewers.size + cast.mjpeg.size,
    hasFrame: cast.hasVideo,
    hasAudio: cast.hasAudio,
    videoCodec: cast.videoCodec,
    allowControl: cast.allowControl,
    startedAt: cast.startedAt,
    frameSeq: cast.frameSeq,
  }
}

function metaOf(cast: Cast) {
  const meta: Record<string, unknown> = {
    type: 'meta',
    title: cast.title,
    width: cast.width,
    height: cast.height,
    fps: cast.fps,
    allowControl: cast.allowControl,
    hasAudio: cast.hasAudio,
    videoCodec: cast.videoCodec,
  }
  if (cast.codecString) meta.codec = cast.codecString
  return meta
}

function notifyViewerCount(cast: Cast): void {
  const count = cast.viewers.size + cast.mjpeg.size
  sendJson(cast.sender, { type: 'viewers', count })
  for (const v of cast.viewers.values()) sendJson(v.socket, { type: 'viewers', count })
}

// ---------------------------------------------------------------- 帧转发

function writeMjpegPart(conn: MjpegConn, frame: Buffer, seq: number): boolean {
  const res = conn.res
  if (res.writableEnded || res.destroyed) return false
  if (res.writableLength > MJPEG_BACKPRESSURE_BYTES) return true // 跳过这一帧（流仍然对齐）
  try {
    res.write(`--${MJPEG_BOUNDARY}\r\n`)
    res.write(`Content-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\nX-Frame-Seq: ${seq}\r\n\r\n`)
    res.write(frame)
    res.write('\r\n')
    return true
  } catch {
    return false
  }
}

function relayFrame(cast: Cast, frame: Buffer): void {
  cast.lastFrame = frame
  cast.hasVideo = true
  cast.frameSeq++
  cast.framesRelayed++
  cast.bytesRelayed += frame.length

  for (const v of cast.viewers.values()) {
    const s = v.socket
    if (s.readyState !== 1) continue
    // 慢客户端直接跳过这一帧：JPEG 每帧独立，丢帧只是画面更卡，不会花屏
    if (s.bufferedAmount > WS_BACKPRESSURE_BYTES) continue
    try {
      s.send(frame, { binary: true })
    } catch {
      // close 回调里清理
    }
  }

  for (const m of [...cast.mjpeg]) {
    if (!writeMjpegPart(m, frame, cast.frameSeq)) cast.mjpeg.delete(m)
  }
}

// ---------------------------------------------------------------- H.264 视频包中继

interface H264HeaderParsed {
  key: boolean
  ptsMs: number
  width: number
  height: number
  dataLen: number
}

/** 校验 H.264 包 14 字节头。 */
export function parseH264PacketHeader(buf: Buffer): H264HeaderParsed | null {
  if (buf.length < VIDEO_HEADER_BYTES + 1 || buf[0] !== VIDEO_MAGIC) return null
  if (buf.length > MAX_FRAME_BYTES) return null
  const key = ((buf[1] ?? 0) & 1) === 1
  const ptsMs = buf.readUInt32LE(2)
  const width = buf.readUInt16LE(6)
  const height = buf.readUInt16LE(8)
  const dataLen = buf.readUInt32LE(10)
  if (width < 16 || width > 7680 || height < 16 || height > 7680) return null
  if (dataLen <= 0 || dataLen > MAX_FRAME_BYTES - VIDEO_HEADER_BYTES) return null
  if (buf.length !== VIDEO_HEADER_BYTES + dataLen) return null
  return { key, ptsMs, width, height, dataLen }
}

function relayH264Packet(cast: Cast, packet: Buffer, key: boolean): void {
  for (const v of cast.viewers.values()) {
    const s = v.socket
    if (s.readyState !== 1) continue
    if (s.bufferedAmount > WS_BACKPRESSURE_BYTES) {
      // H.264 不能像 JPEG 那样丢单帧（会花屏/参考链断裂）：等下一个关键帧再恢复
      v.waitKey = true
      continue
    }
    if (v.waitKey) {
      if (!key) continue
      v.waitKey = false
    }
    try {
      s.send(packet, { binary: true })
    } catch {
      // close 回调会清理
    }
  }
  for (const h of [...cast.h264Streams]) {
    const res = h.res
    if (res.writableEnded || res.destroyed) {
      cast.h264Streams.delete(h)
      continue
    }
    if (res.writableLength > H264_BACKPRESSURE_BYTES) h.skipUntilKey = true
    if (h.skipUntilKey) {
      if (!key) continue
      h.skipUntilKey = false
    }
    try {
      res.write(packet)
    } catch {
      cast.h264Streams.delete(h)
    }
  }
}

function onSenderH264(cast: Cast, packet: Buffer): void {
  const header = parseH264PacketHeader(packet)
  if (!header) return
  const now = Date.now()
  if (now - cast.lastH264At < MIN_H264_INTERVAL_MS) return
  cast.lastH264At = now

  let metaChanged = false
  if (cast.videoCodec !== 'h264') {
    cast.videoCodec = 'h264'
    metaChanged = true
  }
  if (!cast.hasVideo) {
    cast.hasVideo = true
    metaChanged = true
  }
  if (header.width !== cast.width || header.height !== cast.height) {
    cast.width = header.width
    cast.height = header.height
    metaChanged = true
  }
  if (metaChanged) {
    const meta = metaOf(cast)
    for (const v of cast.viewers.values()) sendJson(v.socket, meta)
    broadcast({ type: 'screen-cast', data: { reason: 'updated', castId: cast.id } })
  }

  // GOP 缓存：关键帧重置；之后累积增量帧；超过上限就清空等下一个关键帧（避免补发一段残缺 GOP）
  if (header.key) {
    cast.gop = [packet]
    cast.gopBytes = packet.length
  } else if (cast.gop.length > 0) {
    if (cast.gopBytes + packet.length <= MAX_GOP_BYTES) {
      cast.gop.push(packet)
      cast.gopBytes += packet.length
    } else {
      cast.gop = []
      cast.gopBytes = 0
    }
  }

  cast.frameSeq++
  cast.framesRelayed++
  cast.bytesRelayed += packet.length
  relayH264Packet(cast, packet, header.key)
}

// ---------------------------------------------------------------- 控制事件（为后续「反向控制」预留）

interface ControlEvent {
  type: 'pointer' | 'button' | 'wheel' | 'key'
  x?: number
  y?: number
  action?: 'down' | 'up'
  button?: number
  dx?: number
  dy?: number
  key?: string
  code?: string
}

function clampNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(max, Math.max(min, value))
}

function shortString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, maxLen)
  return cleaned.length > 0 ? cleaned : undefined
}

/**
 * 白名单校验观看端发来的控制事件。
 *
 * 坐标一律归一化到 0..1（相对发送端共享画面的内容区域），由发送端自己换算成
 * 像素——这样观看端的窗口尺寸/全屏与否都不影响落点，也避免服务端知道任何
 * 屏幕像素信息。无法识别或字段越界的事件返回 null（丢弃）。
 */
export function sanitizeControlEvent(raw: unknown): ControlEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const input = raw as Record<string, unknown>
  const type = input.type
  if (type === 'pointer') {
    const x = clampNumber(input.x, 0, 1)
    const y = clampNumber(input.y, 0, 1)
    if (x === null || y === null) return null
    return { type, x, y }
  }
  if (type === 'button') {
    if (input.action !== 'down' && input.action !== 'up') return null
    const x = clampNumber(input.x, 0, 1)
    const y = clampNumber(input.y, 0, 1)
    if (x === null || y === null) return null
    const button = clampNumber(input.button ?? 0, 0, 4) ?? 0
    return { type, action: input.action, button: Math.round(button), x, y }
  }
  if (type === 'wheel') {
    const dx = clampNumber(input.dx ?? 0, -20, 20)
    const dy = clampNumber(input.dy ?? 0, -20, 20)
    if (dx === null || dy === null) return null
    return { type, dx, dy }
  }
  if (type === 'key') {
    if (input.action !== 'down' && input.action !== 'up') return null
    const key = shortString(input.key, 32)
    if (!key) return null
    const code = shortString(input.code, 32)
    return code ? { type, action: input.action, key, code } : { type, action: input.action, key }
  }
  return null
}

// ---------------------------------------------------------------- 投屏生命周期

function endCast(
  cast: Cast,
  reason: string,
  opts: { notifySender?: boolean; broadcastChange?: boolean } = {},
): void {
  if (casts.get(cast.id) !== cast) return
  casts.delete(cast.id)

  for (const v of [...cast.viewers.values()]) {
    sendJson(v.socket, { type: 'ended', reason })
    closeWith(v.socket, 4000, 'ended')
  }
  cast.viewers.clear()

  for (const m of [...cast.mjpeg]) {
    try {
      m.res.end()
    } catch {
      // 忽略
    }
  }
  cast.mjpeg.clear()

  for (const a of [...cast.audioStreams]) {
    try {
      a.res.end()
    } catch {
      // 忽略
    }
  }
  cast.audioStreams.clear()

  for (const h of [...cast.h264Streams]) {
    try {
      h.res.end()
    } catch {
      // 忽略
    }
  }
  cast.h264Streams.clear()

  if (opts.notifySender) sendJson(cast.sender, { type: 'stopped', reason })
  closeWith(cast.sender, 4000, 'ended')
  cast.lastFrame = null

  if (opts.broadcastChange !== false) {
    broadcast({ type: 'screen-cast', data: { reason: 'ended', castId: cast.id } })
  }
}

function onSenderFrame(cast: Cast, frame: Buffer): void {
  if (frame.length < 4 || frame.length > MAX_FRAME_BYTES) return
  // 只接受 JPEG（SOI = FF D8）：MJPEG 观看端按 image/jpeg 解析，别的格式会喂坏它
  if (frame[0] !== 0xff || frame[1] !== 0xd8) return
  const now = Date.now()
  if (now - cast.lastFrameAt < MIN_FRAME_INTERVAL_MS) return
  cast.lastFrameAt = now
  relayFrame(cast, frame)
}

/** 校验音频包头：`[0x01][u16 LE sampleRate][u8 channels][u16 LE pcmBytes][s16le...]`。 */
export function parseAudioPacket(buf: Buffer): { sampleRate: number; channels: number; payloadBytes: number } | null {
  if (buf.length < 8 || buf.length > MAX_AUDIO_PACKET_BYTES || buf[0] !== AUDIO_MAGIC) return null
  const sampleRate = buf.readUInt16LE(1)
  const channels = buf[3] ?? 0
  const payloadBytes = buf.readUInt16LE(4)
  if (sampleRate < 8000 || sampleRate > 48000) return null
  if (channels !== 1 && channels !== 2) return null
  if (payloadBytes === 0 || payloadBytes % (2 * channels) !== 0) return null
  if (buf.length !== 6 + payloadBytes) return null
  return { sampleRate, channels, payloadBytes }
}

function relayAudio(cast: Cast, packet: Buffer): void {
  for (const v of cast.viewers.values()) {
    const s = v.socket
    if (s.readyState !== 1) continue
    if (s.bufferedAmount > WS_BACKPRESSURE_BYTES) continue
    try {
      s.send(packet, { binary: true })
    } catch {
      // close 回调会清理
    }
  }
  for (const a of [...cast.audioStreams]) {
    const res = a.res
    if (res.writableEnded || res.destroyed) {
      cast.audioStreams.delete(a)
      continue
    }
    if (res.writableLength > AUDIO_BACKPRESSURE_BYTES) continue
    try {
      res.write(packet)
    } catch {
      cast.audioStreams.delete(a)
    }
  }
}

function onSenderAudio(cast: Cast, packet: Buffer): void {
  if (!parseAudioPacket(packet)) return
  const now = Date.now()
  if (now - cast.lastAudioAt < MIN_AUDIO_INTERVAL_MS) return
  cast.lastAudioAt = now
  if (!cast.hasAudio) {
    cast.hasAudio = true
    // 首次收到声音：通知观看端与列表（UI 可显示「有声」）
    const meta = metaOf(cast)
    for (const v of cast.viewers.values()) sendJson(v.socket, meta)
    broadcast({ type: 'screen-cast', data: { reason: 'updated', castId: cast.id } })
  }
  relayAudio(cast, packet)
}

function onSenderText(cast: Cast, text: string): void {
  if (text.length > 4096) return
  let msg: unknown
  try {
    msg = JSON.parse(text)
  } catch {
    return
  }
  if (!msg || typeof msg !== 'object') return
  const data = msg as Record<string, unknown>
  if (data.type === 'meta') {
    let changed = false
    const width = clampNumber(data.width, 0, 7680)
    const height = clampNumber(data.height, 0, 7680)
    const fps = clampNumber(data.fps, 0, 60)
    if (width !== null && Math.round(width) !== cast.width) {
      cast.width = Math.min(7680, Math.max(0, Math.round(width)))
      changed = true
    }
    if (height !== null && Math.round(height) !== cast.height) {
      cast.height = Math.min(7680, Math.max(0, Math.round(height)))
      changed = true
    }
    if (fps !== null && Math.round(fps) !== cast.fps) {
      cast.fps = Math.min(60, Math.max(0, Math.round(fps)))
      changed = true
    }
    if (typeof data.title === 'string' && data.title.trim()) {
      const next = data.title.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARS)
      if (next && next !== cast.title) {
        cast.title = next
        changed = true
      }
    }
    if (data.videoCodec === 'h264' || data.videoCodec === 'jpeg') {
      if (cast.videoCodec !== data.videoCodec) {
        cast.videoCodec = data.videoCodec
        changed = true
      }
    }
    if (typeof data.codec === 'string' && /^[A-Za-z0-9.]{1,32}$/.test(data.codec)) {
      if (cast.codecString !== data.codec) {
        cast.codecString = data.codec
        changed = true
      }
    }
    if (changed) {
      const meta = metaOf(cast)
      sendJson(cast.sender, meta)
      for (const v of cast.viewers.values()) sendJson(v.socket, meta)
      broadcast({ type: 'screen-cast', data: { reason: 'updated', castId: cast.id } })
    }
    return
  }
  if (data.type === 'control') {
    const enabled = data.enabled === true
    if (enabled === cast.allowControl) return
    cast.allowControl = enabled
    const meta = metaOf(cast)
    for (const v of cast.viewers.values()) sendJson(v.socket, meta)
    broadcast({ type: 'screen-cast', data: { reason: 'updated', castId: cast.id } })
    return
  }
  if (data.type === 'stop') {
    endCast(cast, 'stopped', { notifySender: false })
  }
}

function onViewerText(cast: Cast, viewer: ViewerConn, text: string): void {
  if (!cast.allowControl) return
  if (text.length > 1024) return
  let msg: unknown
  try {
    msg = JSON.parse(text)
  } catch {
    return
  }
  if (!msg || typeof msg !== 'object') return
  const data = msg as Record<string, unknown>
  if (data.type !== 'control') return
  const event = sanitizeControlEvent(data.event)
  if (!event) return
  sendJson(cast.sender, { type: 'control', from: viewer.userId, fromName: viewer.name, event })
}

// ---------------------------------------------------------------- 路由注册

export async function registerScreenCastRoutes(app: FastifyInstance): Promise<void> {
  // game-bridge 也注册了同一个插件（它先注册的话 maxPayload 会是 4KB，大帧进不来），
  // 所以这里做一次「已装就不重复装」的守卫；index.ts 里本模块的注册顺序在 bridgeGame 之前。
  if (!app.hasDecorator('websocketServer')) {
    await app.register(fastifyWebsocket, { options: { maxPayload: MAX_FRAME_BYTES } })
  }

  // 进程关闭前结束所有进行中的投屏：MJPEG 是长响应，不主动 end 会让
  // fastify close 一直挂着（docker compose down 等到 SIGKILL）。
  app.addHook('preClose', (done) => {
    for (const cast of [...casts.values()]) {
      endCast(cast, 'shutdown', { broadcastChange: false })
    }
    done()
  })

  // ---------------------------------------------------------------- 发现 / 管理（HTTP）

  app.get('/api/screen/casts', async (req) => {
    requireUser(req)
    const list = [...casts.values()].sort((a, b) => b.startedAt - a.startedAt).map(summaryOf)
    return { casts: list }
  })

  app.post('/api/screen/casts/:id/stop', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    const cast = casts.get(id)
    if (!cast) throw new HttpError(404, '投屏不存在或已结束')
    if (cast.ownerId !== user.id && !roleAtLeast(user.role, 'admin')) {
      throw new HttpError(403, '只有投屏发起人或管理员可以结束投屏')
    }
    endCast(cast, 'stopped', { notifySender: true })
    return { ok: true }
  })

  // 最新一帧快照：给「先看一张静态图 / 轮询式客户端」用，也可当连通性探针
  app.get('/api/screen/casts/:id/frame', async (req, reply) => {
    requireUser(req)
    const { id } = req.params as { id: string }
    const cast = casts.get(id)
    if (!cast) throw new HttpError(404, '投屏不存在或已结束')
    if (!cast.lastFrame) return reply.code(204).send()
    return reply
      .header('Content-Type', 'image/jpeg')
      .header('Cache-Control', 'no-store')
      .header('X-Frame-Seq', String(cast.frameSeq))
      .send(cast.lastFrame)
  })

  // MJPEG 长流：multipart/x-mixed-replace，每个 part 是一帧完整 JPEG。
  // Android TV 原生客户端直接用 HttpURLConnection 的输入流按边界解析即可。
  app.get('/api/screen/casts/:id/stream', async (req, reply) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    const cast = casts.get(id)
    if (!cast) throw new HttpError(404, '投屏不存在或已结束')
    if (cast.videoCodec === 'h264') {
      throw new HttpError(409, '当前投屏使用 H.264，请改连 /api/screen/casts/:id/h264')
    }
    if (cast.viewers.size + cast.mjpeg.size >= MAX_VIEWERS_PER_CAST) {
      throw new HttpError(429, '观看人数已满')
    }

    reply.hijack()
    const res = reply.raw
    res.writeHead(200, {
      'Content-Type': `multipart/x-mixed-replace; boundary=${MJPEG_BOUNDARY}`,
      'Cache-Control': 'no-store, no-transform',
      Pragma: 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    // 立刻把响应头冲出去：还没有帧/音频时客户端 fetch 也要能拿到 200 开始读流，
    // 否则 Node 会把响应头攒到第一次 write 才发，客户端读流与首包互相等成死锁。
    res.flushHeaders()
    const conn: MjpegConn = { id: randomBytes(8).toString('hex'), userId: user.id, res }
    cast.mjpeg.add(conn)
    notifyViewerCount(cast)

    if (cast.lastFrame) writeMjpegPart(conn, cast.lastFrame, cast.frameSeq)

    res.on('close', () => {
      cast.mjpeg.delete(conn)
      if (casts.get(cast.id) === cast) notifyViewerCount(cast)
    })
    res.on('error', () => {
      cast.mjpeg.delete(conn)
    })
  })

  // H.264 长流：给 TV 等不用 WebSocket 的客户端。内容是 14 字节头 + Annex-B 访问单元的连续包；
  // 连接建立后先补发服务端缓存的整个 GOP（从最新关键帧起），新连接的电视不用等下一个关键帧。
  app.get('/api/screen/casts/:id/h264', async (req, reply) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    const cast = casts.get(id)
    if (!cast) throw new HttpError(404, '投屏不存在或已结束')
    if (cast.videoCodec !== 'h264' && cast.gop.length === 0) {
      throw new HttpError(409, '当前投屏不是 H.264 模式')
    }
    if (cast.h264Streams.size >= MAX_H264_STREAMS) throw new HttpError(429, '观看人数已满')

    reply.hijack()
    const res = reply.raw
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store, no-transform',
      Pragma: 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders()
    const conn: H264Conn = { id: randomBytes(8).toString('hex'), userId: user.id, res, skipUntilKey: false }
    cast.h264Streams.add(conn)
    // 补发缓存 GOP：从关键帧开始
    for (const p of cast.gop) {
      if (res.writableLength > H264_BACKPRESSURE_BYTES) {
        conn.skipUntilKey = true
        break
      }
      try {
        res.write(p)
      } catch {
        break
      }
    }
    res.on('close', () => {
      cast.h264Streams.delete(conn)
    })
    res.on('error', () => {
      cast.h264Streams.delete(conn)
    })
  })

  // 音频长流：给 TV 等不用 WebSocket 的客户端。流内容是一串首尾相接的音频包
  // （与 WebSocket 音频包同一格式：6 字节头 + PCM16LE）。没有声音时连接保持静默。
  app.get('/api/screen/casts/:id/audio', async (req, reply) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    const cast = casts.get(id)
    if (!cast) throw new HttpError(404, '投屏不存在或已结束')
    if (cast.audioStreams.size >= MAX_AUDIO_STREAMS) throw new HttpError(429, '音频连接数已满')

    reply.hijack()
    const res = reply.raw
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store, no-transform',
      Pragma: 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders()
    const conn: AudioConn = { id: randomBytes(8).toString('hex'), userId: user.id, res }
    cast.audioStreams.add(conn)
    res.on('close', () => {
      cast.audioStreams.delete(conn)
    })
    res.on('error', () => {
      cast.audioStreams.delete(conn)
    })
  })

  // ---------------------------------------------------------------- 发送端（WebSocket）

  app.get('/api/screen/cast', { websocket: true }, (socket, req) => {
    const ws = socket as unknown as WsLike
    const user = wsUser(req)
    if (!user) {
      closeWith(ws, 4401, '请先登录')
      return
    }
    if (!originAllowed(req)) {
      closeWith(ws, 4403, '来源不被允许')
      return
    }
    for (const c of casts.values()) {
      if (c.ownerId === user.id) {
        closeWith(ws, 4409, '你已有正在进行的投屏')
        return
      }
    }
    if (casts.size >= MAX_CASTS) {
      closeWith(ws, 4429, '同时投屏数已达上限，请稍后再试')
      return
    }

    const query = (req.query ?? {}) as { title?: string }
    const cast: Cast = {
      id: randomBytes(12).toString('base64url'),
      ownerId: user.id,
      ownerName: displayNameOf(user),
      title: sanitizeTitle(typeof query.title === 'string' ? query.title : '', user),
      width: 0,
      height: 0,
      fps: 0,
      startedAt: Date.now(),
      sender: ws,
      viewers: new Map(),
      mjpeg: new Set(),
      audioStreams: new Set(),
      hasAudio: false,
      lastAudioAt: 0,
      lastFrame: null,
      frameSeq: 0,
      lastFrameAt: 0,
      framesRelayed: 0,
      bytesRelayed: 0,
      allowControl: false,
      videoCodec: 'jpeg',
      codecString: '',
      hasVideo: false,
      gop: [],
      gopBytes: 0,
      h264Streams: new Set(),
      lastH264At: 0,
    }
    casts.set(cast.id, cast)

    const heartbeat = armHeartbeat(ws)
    ws.on('error', () => {
      // 连接错误随后必有 close；这里只是避免未处理的 error 事件打崩进程
    })
    ws.on('message', (raw: unknown, isBinary: boolean) => {
      if (casts.get(cast.id) !== cast) return
      if (isBinary) {
        const buf = toBuffer(raw)
        if (!buf) return
        if (buf[0] === AUDIO_MAGIC) {
          onSenderAudio(cast, buf)
        } else if (buf[0] === VIDEO_MAGIC) {
          onSenderH264(cast, buf)
        } else {
          onSenderFrame(cast, buf)
        }
      } else {
        const text = toText(raw)
        if (text !== null) onSenderText(cast, text)
      }
    })
    ws.on('close', () => {
      clearInterval(heartbeat)
      if (casts.get(cast.id) === cast) endCast(cast, 'sender-closed')
    })

    sendJson(ws, {
      type: 'started',
      castId: cast.id,
      title: cast.title,
      ownerId: cast.ownerId,
      ownerName: cast.ownerName,
      hasAudio: cast.hasAudio,
      startedAt: cast.startedAt,
    })
    broadcast({ type: 'screen-cast', data: { reason: 'started', castId: cast.id } })
  })

  // ---------------------------------------------------------------- 观看端（WebSocket）

  app.get('/api/screen/watch', { websocket: true }, (socket, req) => {
    const ws = socket as unknown as WsLike
    const user = wsUser(req)
    if (!user) {
      closeWith(ws, 4401, '请先登录')
      return
    }
    if (!originAllowed(req)) {
      closeWith(ws, 4403, '来源不被允许')
      return
    }
    const query = (req.query ?? {}) as { castId?: string }
    const castId = typeof query.castId === 'string' ? query.castId : ''
    const cast = castId ? casts.get(castId) : undefined
    if (!cast) {
      closeWith(ws, 4404, '投屏不存在或已结束')
      return
    }
    if (cast.viewers.size + cast.mjpeg.size >= MAX_VIEWERS_PER_CAST) {
      closeWith(ws, 4429, '观看人数已满')
      return
    }

    const viewer: ViewerConn = {
      id: randomBytes(8).toString('hex'),
      userId: user.id,
      name: displayNameOf(user),
      socket: ws,
      joinedAt: Date.now(),
      waitKey: false,
    }
    cast.viewers.set(viewer.id, viewer)

    const heartbeat = armHeartbeat(ws)
    ws.on('error', () => {
      // 同上：错误后必有 close
    })
    ws.on('message', (raw: unknown, isBinary: boolean) => {
      if (casts.get(castId) !== cast) return
      if (isBinary) return // 观看端→服务端没有二进制消息
      const text = toText(raw)
      if (text !== null) onViewerText(cast, viewer, text)
    })
    ws.on('close', () => {
      clearInterval(heartbeat)
      cast.viewers.delete(viewer.id)
      if (casts.get(cast.id) === cast) notifyViewerCount(cast)
    })

    sendJson(ws, {
      type: 'ready',
      castId: cast.id,
      title: cast.title,
      ownerId: cast.ownerId,
      ownerName: cast.ownerName,
      width: cast.width,
      height: cast.height,
      fps: cast.fps,
      allowControl: cast.allowControl,
      hasAudio: cast.hasAudio,
      videoCodec: cast.videoCodec,
      ...(cast.codecString ? { codec: cast.codecString } : {}),
      viewers: cast.viewers.size + cast.mjpeg.size,
      startedAt: cast.startedAt,
    })
    // 先补画面：JPEG 补最新一帧；H.264 从最新关键帧起补整个 GOP（否则新观众只能等下一个关键帧）
    if (cast.videoCodec === 'h264') {
      for (const p of cast.gop) {
        if (ws.bufferedAmount > WS_BACKPRESSURE_BYTES) {
          viewer.waitKey = true
          break
        }
        try {
          ws.send(p, { binary: true })
        } catch {
          break
        }
      }
    } else if (cast.lastFrame) {
      try {
        ws.send(cast.lastFrame, { binary: true })
      } catch {
        // 忽略
      }
    }
    notifyViewerCount(cast)
  })
}

/** 仅供测试/自检：当前内存里的投屏数量。 */
export function screenCastCount(): number {
  return casts.size
}
