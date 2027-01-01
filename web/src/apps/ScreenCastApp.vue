<!--
  局域网投屏。

  两件事在同一个窗口里：
    1. 发送端（左侧）：用 getDisplayMedia 捕获本机屏幕 → canvas 缩到目标分辨率 →
       压成 JPEG → 走 WebSocket 发给服务端中继（见 server/src/screen-cast.ts）。
    2. 观看端：列表来自 /api/screen/casts（SSE `screen-cast` 事件 + 轮询兜底），
       点「观看」后连 WebSocket 收二进制 JPEG 帧，画到 canvas 上。

  Android TV 原生客户端不走 WebSocket，而是消费同一个投屏的 MJPEG 长流
  （/api/screen/casts/:id/stream），协议见服务端注释。

  关于「后续做控制」：服务端已经预留了控制通道（发送端发 {type:'control',enabled:true}
  后，观看端的 {type:'control',event:{...}} 会被校验并转发到发送端）。这里先只做投屏，
  界面不暴露控制入口。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import Icon from '@/components/Icon.vue'
import {
  fetchScreenCasts,
  stopScreenCast,
  type ScreenCastSummary,
} from '@/api'
import { useAuth } from '@/stores/auth'
import { useRealtime } from '@/stores/realtime'
import { useUi } from '@/stores/ui'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()

const ui = useUi()
const auth = useAuth()
const rt = useRealtime()

// ---------------------------------------------------------------- 画质 / 帧率预设

interface QualityPreset {
  id: string
  label: string
  /** 目标画面最大宽度（不超过源画面，不放大）。 */
  maxW: number
  /** JPEG 质量 0-1（仅 JPEG 回落模式用）。 */
  q: number
  /** H.264 在 30fps 下的目标码率（kbps）；按实际帧率线性缩放。 */
  kbps: number
}

/**
 * 画质与帧率。
 *
 * 低延迟高帧率的取舍：
 *   - 720p@30fps / JPEG 0.68 是默认档，大约 8-20Mbps，局域网（尤其有线/5G WiFi）够用；
 *   - 1080p 帧更大（30fps 约 20-40Mbps），编码更吃 CPU，帧率更容易掉；
 *   - 720p@60fps 适合演示鼠标操作，对发送端 CPU 与 Wi-Fi 要求都更高；
 *   - 480p 留给带宽紧张或弱设备（电视解码 720p JPEG 也比 1080p 轻松）。
 * 服务端只转发不转码，瓶颈在发送端编码与观看端解码，不在 NAS。
 */
const QUALITY: QualityPreset[] = [
  { id: 'hd', label: '高清 · 1080p', maxW: 1920, q: 0.72, kbps: 6000 },
  { id: 'sd', label: '标准 · 720p', maxW: 1280, q: 0.68, kbps: 3500 },
  { id: 'low', label: '流畅 · 480p', maxW: 960, q: 0.6, kbps: 1500 },
]
const FPS_OPTIONS = [10, 15, 24, 30, 60]

const qualityId = ref('sd')
const fpsTarget = ref(30)
const titleInput = ref('')
/** 编码方式：auto 优先 WebCodecs H.264（低延迟高帧率）；jpeg 为兼容模式（旧电视/不支持 H.264 硬解时用）。 */
const encodeMode = ref<'auto' | 'jpeg'>('auto')

// ---------------------------------------------------------------- 投屏列表

const casts = ref<ScreenCastSummary[]>([])
const listLoading = ref(false)
const listLoaded = ref(false)
let pollTimer: number | null = null
let refreshSeq = 0
let offScreenEvent: (() => void) | null = null

async function refreshCasts(): Promise<void> {
  const seq = ++refreshSeq
  listLoading.value = true
  try {
    const res = await fetchScreenCasts()
    if (seq === refreshSeq) casts.value = res.casts
  } catch {
    // 列表刷新失败保持上一次结果；SSE / 轮询会再试，不打扰用户
  } finally {
    if (seq === refreshSeq) {
      listLoading.value = false
      listLoaded.value = true
    }
  }
}

function canStop(c: ScreenCastSummary): boolean {
  return auth.user?.id === c.ownerId || auth.isAdmin
}

async function stopOther(id: string): Promise<void> {
  try {
    await stopScreenCast(id)
    await refreshCasts()
  } catch (err) {
    ui.notify('error', '结束投屏失败', err instanceof Error ? err.message : String(err))
  }
}

// ---------------------------------------------------------------- 发送端

const capturePending = ref(false)
const casting = ref(false)
const captureError = ref('')
const castId = ref<string | null>(null)
const castStats = reactive({ width: 0, height: 0, fps: 0, bitrateMbps: 0, bytes: 0, dropped: 0, viewers: 0 })
const previewEl = ref<HTMLVideoElement | null>(null)
const qualitySelect = computed(() => QUALITY.find((q) => q.id === qualityId.value) ?? QUALITY[1]!)

let mediaStream: MediaStream | null = null
let senderWs: WebSocket | null = null
let senderStarted = false
let senderStopping = false
let frameTimer: number | null = null
let frameLoopAlive = false
let frameReader: ReadableStreamDefaultReader<VideoFrameLike> | null = null
const captureMode = ref<'track' | 'video'>('video')
let captureCanvas: OffscreenCanvas | HTMLCanvasElement | null = null
let inflightEncodes = 0
let lastCaptureAt = 0
let minFrameGap = 0
let sentBytes = 0
let sentFrames = 0
let droppedFrames = 0
let fpsWindowStart = 0
let fpsWindowFrames = 0
let bitrateWindowStart = 0
let bitrateWindowBytes = 0
let metaSent = false
let activePreset: QualityPreset = QUALITY[1]!

/** 当前视频编码方式（H.264 走 WebCodecs 硬编；不支持的环境回落到 JPEG 帧中继）。 */
const senderMode = ref<'jpeg' | 'h264'>('jpeg')
let encoder: VideoEncoder | null = null
let encoderCodec = ''
let encoderW = 0
let encoderH = 0
let h264EncoderFramesSinceKey = 0
const H264_CODEC_CANDIDATES = ['avc1.640028', 'avc1.4d0028', 'avc1.42E01F']
const H264_KEYFRAME_INTERVAL_MS = 2000

/** 同时最多几帧在编码/发送：给 60fps 留一点流水线，积压两帧还没发完就丢新帧（保低延迟）。 */
const MAX_INFLIGHT_ENCODES = 2
/** 发送缓冲超过它就先跳过采集：宁可掉帧，也不让延迟越积越大。 */
const SEND_BACKPRESSURE_BYTES = 256 * 1024

/** 只声明用到的成员，避免依赖 WebCodecs 的完整 TS 类型（各 TS 版本 DOM lib 覆盖不一致）。 */
interface VideoFrameLike {
  displayWidth: number
  displayHeight: number
  close(): void
}
interface TrackProcessorLike {
  readable: ReadableStream<VideoFrameLike>
}
type TrackProcessorCtor = new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => TrackProcessorLike

// ---------------------------------------------------------------- 音频（PCM16，与画面同一条 WebSocket）

const PCM_WORKLET_CODE = `
class WlPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunkFrames = Math.max(1, Math.round(sampleRate * 0.02))
    this.len = 0
    this.bufL = new Float32Array(this.chunkFrames)
    this.bufR = new Float32Array(this.chunkFrames)
  }
  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0) return true
    const l = input[0]
    const r = input.length > 1 ? input[1] : input[0]
    if (!l) return true
    for (let i = 0; i < l.length; i++) {
      this.bufL[this.len] = l[i]
      this.bufR[this.len] = r[i]
      this.len++
      if (this.len >= this.chunkFrames) {
        const out = new Int16Array(this.chunkFrames * 2)
        for (let j = 0; j < this.chunkFrames; j++) {
          const a = Math.max(-1, Math.min(1, this.bufL[j]))
          const b = Math.max(-1, Math.min(1, this.bufR[j]))
          out[j * 2] = a < 0 ? a * 32768 : a * 32767
          out[j * 2 + 1] = b < 0 ? b * 32768 : b * 32767
        }
        this.port.postMessage(out.buffer, [out.buffer])
        this.len = 0
      }
    }
    return true
  }
}
registerProcessor('wl-pcm-capture', WlPcmCapture)
`

const audioReady = ref(false)
let audioCtx: AudioContext | null = null
let audioSourceNode: MediaStreamAudioSourceNode | null = null
let audioWorkletNode: AudioWorkletNode | null = null
let audioScriptNode: ScriptProcessorNode | null = null
let audioSilentGain: GainNode | null = null
let audioWorkletUrl: string | null = null

/**
 * 打包一个音频包：
 * `[0x01][u16 LE sampleRate][u8 channels][u16 LE pcmBytes][s16le PCM...]`
 * 首字节 0x01 与 JPEG 的 0xFF 天然区分，服务端与观看端都靠它分流。
 */
function buildAudioPacket(pcm: ArrayBuffer, sampleRate: number, channels: number): ArrayBuffer {
  const out = new Uint8Array(6 + pcm.byteLength)
  const view = new DataView(out.buffer)
  out[0] = 0x01
  view.setUint16(1, sampleRate, true)
  out[3] = channels
  view.setUint16(4, pcm.byteLength, true)
  out.set(new Uint8Array(pcm), 6)
  return out.buffer
}

function sendAudioPcm(pcm: ArrayBuffer, sampleRate: number, channels: number): void {
  const ws = senderWs
  if (!ws || ws.readyState !== WebSocket.OPEN || !casting.value) return
  if (pcm.byteLength <= 0 || pcm.byteLength > 8000) return
  try {
    ws.send(buildAudioPacket(pcm, sampleRate, channels))
  } catch {
    // 连接断开由 onclose 收尾
  }
}

/**
 * 把共享流里的音轨接成 16bit PCM 采集链路。
 *
 * 用未压缩 PCM 而不是 Opus：局域网带宽不是瓶颈（立体声 48kHz 仅 1.5Mbps，
 * 远小于 720p JPEG），换来零编码延迟、浏览器与老 Android TV（AudioTrack）都能直接播，
 * 也不必赌老系统有没有 Opus 解码器——与 scrcpy 的 `--audio-codec=raw` 同思路。
 */
async function setupAudioPipeline(stream: MediaStream): Promise<void> {
  const tracks = stream.getAudioTracks()
  if (tracks.length === 0) {
    audioReady.value = false
    return
  }
  const Ctor =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return
  let ctx: AudioContext
  try {
    ctx = new Ctor({ sampleRate: 48000, latencyHint: 'interactive' })
  } catch {
    try {
      ctx = new Ctor()
    } catch {
      return
    }
  }
  audioCtx = ctx
  try {
    const src = ctx.createMediaStreamSource(new MediaStream(tracks))
    audioSourceNode = src
    const silent = ctx.createGain()
    silent.gain.value = 0
    audioSilentGain = silent
    let usedWorklet = false
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const blob = new Blob([PCM_WORKLET_CODE], { type: 'application/javascript' })
        audioWorkletUrl = URL.createObjectURL(blob)
        await ctx.audioWorklet.addModule(audioWorkletUrl)
        if (audioCtx !== ctx) return
        const node = new AudioWorkletNode(ctx, 'wl-pcm-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
        })
        node.port.onmessage = (event: MessageEvent) => {
          if (event.data instanceof ArrayBuffer) sendAudioPcm(event.data, ctx.sampleRate, 2)
        }
        src.connect(node)
        node.connect(silent)
        silent.connect(ctx.destination)
        audioWorkletNode = node
        usedWorklet = true
      } catch {
        // 某些环境 addModule 失败：走 ScriptProcessor 兜底
      }
    }
    if (!usedWorklet) {
      const proc = ctx.createScriptProcessor(1024, 2, 2)
      proc.onaudioprocess = (event: AudioProcessingEvent) => {
        if (!casting.value || audioCtx !== ctx) return
        const buf = event.inputBuffer
        const frames = buf.length
        const out = new Int16Array(frames * 2)
        const l = buf.getChannelData(0)
        const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l
        for (let i = 0; i < frames; i++) {
          const a = Math.max(-1, Math.min(1, l[i] ?? 0))
          const b = Math.max(-1, Math.min(1, r[i] ?? 0))
          out[i * 2] = a < 0 ? a * 32768 : a * 32767
          out[i * 2 + 1] = b < 0 ? b * 32768 : b * 32767
        }
        sendAudioPcm(out.buffer, ctx.sampleRate, 2)
      }
      src.connect(proc)
      proc.connect(silent)
      silent.connect(ctx.destination)
      audioScriptNode = proc
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    audioReady.value = true
  } catch {
    audioReady.value = false
  }
}

function teardownAudio(): void {
  try {
    audioSourceNode?.disconnect()
  } catch {
    // 忽略
  }
  audioSourceNode = null
  if (audioWorkletNode) {
    audioWorkletNode.port.onmessage = null
    try {
      audioWorkletNode.disconnect()
    } catch {
      // 忽略
    }
  }
  audioWorkletNode = null
  if (audioScriptNode) {
    audioScriptNode.onaudioprocess = null
    try {
      audioScriptNode.disconnect()
    } catch {
      // 忽略
    }
  }
  audioScriptNode = null
  try {
    audioSilentGain?.disconnect()
  } catch {
    // 忽略
  }
  audioSilentGain = null
  if (audioCtx) {
    const ctx = audioCtx
    audioCtx = null
    void ctx.close().catch(() => {})
  }
  if (audioWorkletUrl) {
    URL.revokeObjectURL(audioWorkletUrl)
    audioWorkletUrl = null
  }
  audioReady.value = false
}

function wsUrl(path: string, params: Record<string, string | undefined>): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value)
  }
  const qs = search.toString()
  return `${proto}//${window.location.host}${path}${qs ? `?${qs}` : ''}`
}

function describeCaptureError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '已取消选择屏幕，或当前环境不允许捕获屏幕。若在 PC 客户端内被拒绝，请改用 Chrome / Edge 打开站点投屏。'
  }
  if (name === 'NotFoundError') return '没有找到可共享的屏幕。'
  if (name === 'NotReadableError' || name === 'AbortError') {
    return '系统无法读取屏幕画面（可能被远程桌面或安全软件占用），请重试。'
  }
  return `无法开始屏幕共享：${err instanceof Error ? err.message : String(err)}`
}

function closeMessage(code: number): string {
  if (code === 4401) return '登录已过期，请刷新页面重新登录'
  if (code === 4403) return '当前页面来源不被允许发起投屏'
  if (code === 4409) return '你已有正在进行的投屏，请先结束它'
  if (code === 4429) return '同时投屏数已达上限，请稍后再试'
  return '无法连接投屏服务，请检查网络后重试'
}

/**
 * 请求共享屏幕 + 音频。
 *
 * 首选关闭回声消除/降噪/自动增益（系统声音原样采集，听歌/视频才不失真）；
 * 但部分浏览器/设备不支持关闭音频处理，或压根没有可用音频源，会直接 NotReadableError：
 * 这时逐级放宽（audio:true → 纯视频），保证「画面先能投出去」，声音没采到会在界面提示。
 * 用户取消（NotAllowedError/SecurityError）不重试，避免连环弹窗。
 */
async function requestDisplayStream(video: MediaTrackConstraints): Promise<MediaStream> {
  const preferred = {
    video,
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    systemAudio: 'include',
  } as unknown as MediaStreamConstraints
  try {
    return await navigator.mediaDevices.getDisplayMedia(preferred)
  } catch (err) {
    const name = err instanceof DOMException ? err.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') throw err
  }
  try {
    return await navigator.mediaDevices.getDisplayMedia({ video, audio: true, systemAudio: 'include' } as unknown as MediaStreamConstraints)
  } catch (err) {
    const name = err instanceof DOMException ? err.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') throw err
  }
  return await navigator.mediaDevices.getDisplayMedia({ video, audio: false })
}

async function startCast(): Promise<void> {
  if (capturePending.value || casting.value) return
  captureError.value = ''
  if (!navigator.mediaDevices?.getDisplayMedia) {
    captureError.value =
      '当前环境不支持屏幕捕获。请用 Chrome / Edge 通过 HTTPS 地址打开本页；若在 PC 客户端内失败，请改用浏览器投屏。'
    return
  }
  capturePending.value = true
  const preset = qualitySelect.value

  let stream: MediaStream
  try {
    stream = await requestDisplayStream({ frameRate: { ideal: fpsTarget.value, max: fpsTarget.value } })
  } catch (err) {
    capturePending.value = false
    captureError.value = describeCaptureError(err)
    return
  }

  mediaStream = stream
  activePreset = preset
  // 拿到流后立刻在左侧预览，不等信令握手
  const video = previewEl.value
  if (video) {
    video.srcObject = stream
    void video.play().catch(() => {})
  }
  stream.getVideoTracks()[0]?.addEventListener('ended', () => {
    if (casting.value || capturePending.value) stopCasting()
  })
  stream.getAudioTracks()[0]?.addEventListener('ended', () => {
    // 共享浮条里取消勾选音频：停掉音频链路，画面继续
    teardownAudio()
  })
  void setupAudioPipeline(stream).catch(() => {})

  const ws = new WebSocket(wsUrl('/api/screen/cast', { title: titleInput.value.trim() || undefined }))
  ws.binaryType = 'arraybuffer'
  senderWs = ws
  senderStarted = false
  senderStopping = false

  const connectTimer = window.setTimeout(() => {
    if (senderWs !== ws || senderStarted) return
    senderWs = null
    try {
      ws.close()
    } catch {
      // 忽略
    }
    cleanupCapture()
    captureError.value = '连接投屏服务超时，请检查网络后重试'
  }, 8000)

  ws.onmessage = (event: MessageEvent) => {
    if (senderWs !== ws || typeof event.data !== 'string') return
    let msg: { type?: string; castId?: string; count?: number }
    try {
      msg = JSON.parse(event.data) as typeof msg
    } catch {
      return
    }
    if (msg.type === 'started' && typeof msg.castId === 'string') {
      window.clearTimeout(connectTimer)
      senderStarted = true
      capturePending.value = false
      casting.value = true
      castId.value = msg.castId
      metaSent = false
      sentBytes = 0
      sentFrames = 0
      droppedFrames = 0
      fpsWindowStart = performance.now()
      fpsWindowFrames = 0
      bitrateWindowStart = performance.now()
      bitrateWindowBytes = 0
      castStats.width = 0
      castStats.height = 0
      castStats.fps = 0
      castStats.bitrateMbps = 0
      castStats.bytes = 0
      castStats.dropped = 0
      castStats.viewers = 0
      startFrameLoop()
      void refreshCasts()
    } else if (msg.type === 'viewers') {
      castStats.viewers = typeof msg.count === 'number' ? msg.count : 0
    } else if (msg.type === 'stopped') {
      ui.notify('info', '投屏已结束', '本次投屏已被结束')
      stopCasting(false)
    }
  }
  ws.onclose = (event: CloseEvent) => {
    window.clearTimeout(connectTimer)
    if (senderWs !== ws) return
    senderWs = null
    const wasStarted = senderStarted
    const wasStopping = senderStopping
    cleanupCapture()
    if (!wasStarted && !wasStopping) {
      captureError.value = closeMessage(event.code)
    } else if (wasStarted && !wasStopping) {
      ui.notify('warning', '投屏连接已断开', '网络波动或服务重启，共享已停止')
    }
  }
  ws.onerror = () => {
    // 错误后必有 close，统一在 onclose 里处理
  }
}

function stopFrameLoop(): void {
  frameLoopAlive = false
  if (frameTimer !== null) {
    window.clearTimeout(frameTimer)
    frameTimer = null
  }
  const reader = frameReader
  frameReader = null
  if (reader) {
    try {
      void reader.cancel().catch(() => {})
    } catch {
      // 忽略
    }
  }
  const enc = encoder
  encoder = null
  encoderW = 0
  encoderH = 0
  if (enc) {
    try {
      if (enc.state !== 'closed') enc.close()
    } catch {
      // 忽略
    }
  }
}

function cleanupCapture(): void {
  stopFrameLoop()
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      try {
        track.stop()
      } catch {
        // 忽略
      }
    }
    mediaStream = null
  }
  const video = previewEl.value
  if (video) {
    try {
      video.srcObject = null
    } catch {
      // 忽略
    }
  }
  casting.value = false
  capturePending.value = false
  castId.value = null
  captureCanvas = null
  inflightEncodes = 0
  captureMode.value = 'video'
  senderMode.value = 'jpeg'
  h264EncoderFramesSinceKey = 0
  h264KeyTime = 0
  senderStarted = false
  teardownAudio()
}

/** 结束投屏（用户点停止 / 浏览器共享浮条点停止 / 组件卸载）。 */
function stopCasting(sendStop = true): void {
  const ws = senderWs
  senderStopping = true
  if (ws && sendStop && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: 'stop' }))
    } catch {
      // 忽略
    }
  }
  senderWs = null
  cleanupCapture()
  if (ws) {
    try {
      ws.close()
    } catch {
      // 忽略
    }
  }
  void refreshCasts()
}

function ensureCaptureCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (!captureCanvas) {
    captureCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : document.createElement('canvas')
    captureCanvas.width = w
    captureCanvas.height = h
  } else if (captureCanvas.width !== w || captureCanvas.height !== h) {
    captureCanvas.width = w
    captureCanvas.height = h
  }
  return captureCanvas
}

async function encodeCanvas(canvas: OffscreenCanvas | HTMLCanvasElement, quality: number): Promise<Blob | null> {
  // OffscreenCanvas.convertToBlob 的 JPEG 编码在 Chromium 里走独立编码线程，比 <canvas>.toBlob 更快也更不卡主线程
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type: 'image/jpeg', quality })
  }
  return new Promise((resolve) => {
    ;(canvas as HTMLCanvasElement).toBlob((blob) => resolve(blob), 'image/jpeg', quality)
  })
}

function targetSize(sw: number, sh: number, preset: QualityPreset): { w: number; h: number } {
  const scale = Math.min(1, preset.maxW / sw)
  return {
    w: Math.max(2, Math.round((sw * scale) / 2) * 2),
    h: Math.max(2, Math.round((sh * scale) / 2) * 2),
  }
}

function recordSentBytes(nbytes: number, w: number, h: number): void {
  sentFrames++
  sentBytes += nbytes
  bitrateWindowBytes += nbytes
  castStats.bytes = sentBytes
  castStats.width = w
  castStats.height = h
  castStats.dropped = droppedFrames
  fpsWindowFrames++
  const now = performance.now()
  const elapsed = now - fpsWindowStart
  if (elapsed >= 1000) {
    castStats.fps = Math.round((fpsWindowFrames * 1000) / elapsed)
    fpsWindowFrames = 0
    fpsWindowStart = now
  }
  const bitElapsed = now - bitrateWindowStart
  if (bitElapsed >= 1000) {
    castStats.bitrateMbps = Math.round(((bitrateWindowBytes * 8) / (bitElapsed / 1000) / 1_000_000) * 10) / 10
    bitrateWindowBytes = 0
    bitrateWindowStart = now
  }
}

async function sendFrameBlob(ws: WebSocket, blob: Blob, w: number, h: number, fps: number): Promise<void> {
  let buf: ArrayBuffer
  try {
    buf = await blob.arrayBuffer()
  } catch {
    return
  }
  if (ws.readyState !== WebSocket.OPEN || senderWs !== ws) return
  if (!metaSent) {
    metaSent = true
    ws.send(JSON.stringify({ type: 'meta', videoCodec: 'jpeg', width: w, height: h, fps }))
  }
  try {
    ws.send(buf)
  } catch {
    return
  }
  recordSentBytes(buf.byteLength, w, h)
}

function bitrateFor(preset: QualityPreset, fps: number): number {
  return Math.round(preset.kbps * Math.max(0.5, Math.min(2, fps / 30)) * 1000)
}

function safeCloseFrame(frame: VideoFrameLike): void {
  try {
    frame.close()
  } catch {
    // 已经被关掉
  }
}

/** 把采集帧变成编码器输入帧：同尺寸尽量零拷贝引用原帧，否则画到 OffscreenCanvas 缩放后再包成 VideoFrame。 */
function makeEncoderFrame(
  frame: VideoFrameLike,
  w: number,
  h: number,
  timestampUs: number,
  durationUs: number,
): VideoFrame | null {
  const sw = frame.displayWidth
  const sh = frame.displayHeight
  if (sw === w && sh === h) {
    try {
      const vf = new VideoFrame(frame as unknown as VideoFrame, { timestamp: timestampUs, duration: durationUs })
      safeCloseFrame(frame)
      return vf
    } catch {
      // 回落 canvas 路径
    }
  }
  const canvas = ensureCaptureCanvas(w, h)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    safeCloseFrame(frame)
    return null
  }
  ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, w, h)
  safeCloseFrame(frame)
  return new VideoFrame(canvas as unknown as CanvasImageSource, { timestamp: timestampUs, duration: durationUs })
}

function onH264Chunk(enc: VideoEncoder, chunk: EncodedVideoChunk): void {
  if (!frameLoopAlive || encoder !== enc) return
  const ws = senderWs
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  try {
    const data = new Uint8Array(chunk.byteLength)
    chunk.copyTo(data)
    const packet = new Uint8Array(14 + data.byteLength)
    const view = new DataView(packet.buffer)
    packet[0] = 0x02
    packet[1] = chunk.type === 'key' ? 1 : 0
    view.setUint32(2, Math.round(chunk.timestamp / 1000) >>> 0, true)
    view.setUint16(6, encoderW, true)
    view.setUint16(8, encoderH, true)
    view.setUint32(10, data.byteLength, true)
    packet.set(data, 14)
    ws.send(packet)
    recordSentBytes(packet.byteLength, encoderW, encoderH)
  } catch {
    // 单帧失败不致命
  }
}

async function pumpH264Frames(
  reader: ReadableStreamDefaultReader<VideoFrameLike>,
  firstFrame: VideoFrameLike,
  preset: QualityPreset,
  targetFps: number,
): Promise<void> {
  const keyEvery = Math.max(15, Math.round(targetFps * 2))
  let framesSinceKey = keyEvery
  let pending: VideoFrameLike | null = firstFrame
  for (;;) {
    let frame: VideoFrameLike
    if (pending) {
      frame = pending
      pending = null
    } else {
      let result: ReadableStreamReadResult<VideoFrameLike>
      try {
        result = await reader.read()
      } catch {
        break
      }
      if (result.done) break
      frame = result.value
    }
    if (!frameLoopAlive) {
      safeCloseFrame(frame)
      break
    }
    const ws = senderWs
    const enc = encoder
    const now = performance.now()
    if (!ws || ws.readyState !== WebSocket.OPEN || !enc || enc.state !== 'configured') {
      safeCloseFrame(frame)
      continue
    }
    if (now - lastCaptureAt < minFrameGap) {
      droppedFrames++
      castStats.dropped = droppedFrames
      safeCloseFrame(frame)
      continue
    }
    // 编码队列 / 发送缓冲有积压就丢当前帧（下一个关键帧会自动补齐解码参考）
    if (enc.encodeQueueSize > 2 || ws.bufferedAmount > SEND_BACKPRESSURE_BYTES) {
      droppedFrames++
      castStats.dropped = droppedFrames
      safeCloseFrame(frame)
      continue
    }
    lastCaptureAt = now
    try {
      const { w, h } = targetSize(frame.displayWidth, frame.displayHeight, preset)
      const timestampUs = Math.round(now * 1000)
      const durationUs = Math.round(1_000_000 / targetFps)
      const vf = makeEncoderFrame(frame, w, h, timestampUs, durationUs)
      if (!vf) continue
      const needKey = framesSinceKey >= keyEvery || now - h264KeyTime >= H264_KEYFRAME_INTERVAL_MS
      try {
        enc.encode(vf, { keyFrame: needKey })
      } finally {
        vf.close()
      }
      framesSinceKey = needKey ? 1 : framesSinceKey + 1
      if (needKey) h264KeyTime = now
    } catch {
      safeCloseFrame(frame)
    }
  }
}

let h264KeyTime = 0

/** 尝试启用 WebCodecs H.264 编码（低延迟高帧率首选）；环境不支持时返回 false 由调用方回落 JPEG。 */
async function tryStartH264(
  track: MediaStreamTrack,
  processorCtor: TrackProcessorCtor,
  preset: QualityPreset,
  targetFps: number,
): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false
  let reader: ReadableStreamDefaultReader<VideoFrameLike> | null = null
  let firstFrame: VideoFrameLike | null = null
  try {
    const processor = new processorCtor({ track, maxBufferSize: 2 })
    reader = processor.readable.getReader()
    const first = await reader.read()
    if (first.done || !first.value) {
      try {
        void reader.cancel().catch(() => {})
      } catch {
        // 忽略
      }
      return false
    }
    firstFrame = first.value
    if (!frameLoopAlive) {
      safeCloseFrame(firstFrame)
      return false
    }
    const sw = firstFrame.displayWidth
    const sh = firstFrame.displayHeight
    if (!sw || !sh) {
      safeCloseFrame(firstFrame)
      try {
        void reader.cancel().catch(() => {})
      } catch {
        // 忽略
      }
      return false
    }
    const { w, h } = targetSize(sw, sh, preset)
    const bitrate = bitrateFor(preset, targetFps)
    let chosen: VideoEncoderConfig | null = null
    let chosenCodec = ''
    for (const codec of H264_CODEC_CANDIDATES) {
      const cfg: VideoEncoderConfig = {
        codec,
        width: w,
        height: h,
        bitrate,
        framerate: targetFps,
        latencyMode: 'realtime',
        hardwareAcceleration: 'no-preference',
        avc: { format: 'annexb' },
      }
      try {
        const sup = await VideoEncoder.isConfigSupported(cfg)
        if (sup.supported) {
          chosen = (sup.config as VideoEncoderConfig | undefined) ?? cfg
          chosenCodec = codec
          break
        }
      } catch {
        // 试下一个 profile
      }
    }
    if (!chosen || !frameLoopAlive) {
      safeCloseFrame(firstFrame)
      try {
        void reader.cancel().catch(() => {})
      } catch {
        // 忽略
      }
      return false
    }
    let enc: VideoEncoder
    enc = new VideoEncoder({
      output: (chunk: EncodedVideoChunk) => {
        onH264Chunk(enc, chunk)
      },
      error: () => {
        if (encoder === enc) {
          encoder = null
          encoderW = 0
          encoderH = 0
        }
      },
    })
    enc.configure(chosen)
    encoder = enc
    encoderCodec = chosenCodec
    encoderW = w
    encoderH = h
    h264EncoderFramesSinceKey = 0
    h264KeyTime = 0
    senderMode.value = 'h264'
    frameReader = reader
    const ws = senderWs
    if (ws && ws.readyState === WebSocket.OPEN) {
      metaSent = true
      ws.send(
        JSON.stringify({
          type: 'meta',
          videoCodec: 'h264',
          codec: encoderCodec,
          width: w,
          height: h,
          fps: targetFps,
        }),
      )
    }
    void pumpH264Frames(reader, firstFrame, preset, targetFps)
    firstFrame = null
    return true
  } catch {
    if (firstFrame) safeCloseFrame(firstFrame)
    try {
      void reader?.cancel().catch(() => {})
    } catch {
      // 忽略
    }
    return false
  }
}

/**
 * MediaStreamTrackProcessor 路径（Chromium 系：Chrome / Edge / WebView2）。
 *
 * 直接从视频轨拿 VideoFrame：比「<video> 解码再 drawImage」少一层拷贝，也不依赖
 * <video> 的播放节奏；再配合 OffscreenCanvas 的 JPEG 编码与 2 帧编码流水线，
 * 720p 在桌面 CPU 上跑到 30fps 很轻松，60fps 视机器而定。
 */
async function pumpTrackFrames(reader: ReadableStreamDefaultReader<VideoFrameLike>, preset: QualityPreset): Promise<void> {
  for (;;) {
    let result: ReadableStreamReadResult<VideoFrameLike>
    try {
      result = await reader.read()
    } catch {
      break
    }
    if (result.done) break
    const frame = result.value
    if (!frameLoopAlive) {
      try {
        frame.close()
      } catch {
        // 忽略
      }
      break
    }
    const ws = senderWs
    const now = performance.now()
    if (
      !ws ||
      ws.readyState !== WebSocket.OPEN ||
      now - lastCaptureAt < minFrameGap ||
      inflightEncodes >= MAX_INFLIGHT_ENCODES ||
      ws.bufferedAmount > SEND_BACKPRESSURE_BYTES
    ) {
      droppedFrames++
      castStats.dropped = droppedFrames
      try {
        frame.close()
      } catch {
        // 忽略
      }
      continue
    }
    lastCaptureAt = now
    const targetWs = ws
    inflightEncodes++
    void (async () => {
      let closed = false
      const closeFrame = (): void => {
        if (closed) return
        closed = true
        try {
          frame.close()
        } catch {
          // 忽略
        }
      }
      try {
        const sw = frame.displayWidth
        const sh = frame.displayHeight
        if (sw > 0 && sh > 0) {
          const { w, h } = targetSize(sw, sh, preset)
          const canvas = ensureCaptureCanvas(w, h)
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, w, h)
            closeFrame() // 画进 canvas 后立刻还给解码器，不等编码
            const blob = await encodeCanvas(canvas, preset.q)
            if (blob && frameLoopAlive) await sendFrameBlob(targetWs, blob, w, h, fpsTarget.value)
          }
        }
      } catch {
        // 单帧失败不致命，等下一帧
      } finally {
        closeFrame()
        if (inflightEncodes > 0) inflightEncodes--
      }
    })()
  }
}

/** 兜底路径（没有 MediaStreamTrackProcessor 的环境）：<video> + canvas 定时抓帧。 */
function startVideoFallbackLoop(interval: number, preset: QualityPreset): void {
  const tick = (): void => {
    if (!frameLoopAlive) return
    frameTimer = window.setTimeout(tick, interval)
    const video = previewEl.value
    const ws = senderWs
    if (!video || !ws || ws.readyState !== WebSocket.OPEN) return
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return
    const now = performance.now()
    if (now - lastCaptureAt < minFrameGap) return
    if (inflightEncodes >= MAX_INFLIGHT_ENCODES || ws.bufferedAmount > SEND_BACKPRESSURE_BYTES) {
      droppedFrames++
      castStats.dropped = droppedFrames
      return
    }
    lastCaptureAt = now
    const targetWs = ws
    inflightEncodes++
    const sw = video.videoWidth
    const sh = video.videoHeight
    const { w, h } = targetSize(sw, sh, preset)
    const canvas = ensureCaptureCanvas(w, h)
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      inflightEncodes--
      return
    }
    ctx.drawImage(video, 0, 0, w, h)
    void (async () => {
      try {
        const blob = await encodeCanvas(canvas, preset.q)
        if (blob && frameLoopAlive) await sendFrameBlob(targetWs, blob, w, h, fpsTarget.value)
      } catch {
        // 忽略，等下一拍
      } finally {
        if (inflightEncodes > 0) inflightEncodes--
      }
    })()
  }
  tick()
}

function startFrameLoop(): void {
  stopFrameLoop()
  frameLoopAlive = true
  inflightEncodes = 0
  senderMode.value = 'jpeg'
  const targetFps = Math.max(1, fpsTarget.value)
  const interval = Math.max(1, Math.round(1000 / targetFps))
  // 留 2ms 余量：源 60fps 时 16.7ms 间隔不会被 17ms 的定时误差误杀成 30fps
  minFrameGap = Math.max(0, interval - 2)
  lastCaptureAt = 0
  const preset = activePreset

  const track = mediaStream?.getVideoTracks()[0]
  const Processor = (window as unknown as { MediaStreamTrackProcessor?: TrackProcessorCtor }).MediaStreamTrackProcessor
  if (Processor && track) {
    const allowH264 = encodeMode.value === 'auto'
    void (async () => {
      // 首选 WebCodecs H.264（低延迟高帧率，观看端 VideoDecoder / TV MediaCodec 硬解）
      if (allowH264 && (await tryStartH264(track, Processor, preset, targetFps))) return
      if (!frameLoopAlive) return
      // 回落 1：MediaStreamTrackProcessor 直取帧 + JPEG 编码
      try {
        // maxBufferSize=2：源帧率高于目标帧率时，旧帧直接丢，不排队
        const processor = new Processor({ track, maxBufferSize: 2 })
        const reader = processor.readable.getReader()
        frameReader = reader
        captureMode.value = 'track'
        void pumpTrackFrames(reader, preset)
        return
      } catch {
        // 某些环境构造失败，继续回落
      }
      // 回落 2：<video> + canvas 定时抓帧
      if (!frameLoopAlive) return
      captureMode.value = 'video'
      startVideoFallbackLoop(interval, preset)
    })()
    return
  }
  captureMode.value = 'video'
  startVideoFallbackLoop(interval, preset)
}

const sentMegabytes = computed(() => {
  const mb = castStats.bytes / (1024 * 1024)
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`
  if (mb < 0.1) return `${Math.round(castStats.bytes / 1024)} KB`
  return `${mb.toFixed(1)} MB`
})

// ---------------------------------------------------------------- 观看端

type WatchState = 'connecting' | 'playing' | 'reconnecting' | 'ended'

const watching = ref(false)
const watchState = ref<WatchState>('connecting')
const watchCastId = ref<string | null>(null)
const watchTitle = ref('')
const watchOwner = ref('')
const watchViewers = ref(0)
const watchMeta = reactive({ width: 0, height: 0, fps: 0 })
const hasFrame = ref(false)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const stageEl = ref<HTMLElement | null>(null)
const isFullscreen = ref(false)

let watchWs: WebSocket | null = null
let reconnectTimer: number | null = null
let reconnectDelay = 1000
let decoding = false
let pendingBuffer: ArrayBuffer | null = null
let playAudioCtx: AudioContext | null = null
let nextAudioTime = 0
const watchMuted = ref(false)
const watchHasAudio = ref(false)

// H.264 观看端（WebCodecs VideoDecoder；Annex-B，无 description）
const watchVideoCodec = ref<'jpeg' | 'h264'>('jpeg')
let watchCodecString = ''
let videoDecoder: VideoDecoder | null = null
let decoderCodec = ''
let decoderWaitKey = true

function resetVideoDecoder(): void {
  const dec = videoDecoder
  videoDecoder = null
  decoderCodec = ''
  decoderWaitKey = true
  if (dec) {
    try {
      if (dec.state !== 'closed') dec.close()
    } catch {
      // 忽略
    }
  }
}

function ensureVideoDecoder(codec: string): VideoDecoder | null {
  if (videoDecoder && decoderCodec === codec && videoDecoder.state === 'configured') return videoDecoder
  resetVideoDecoder()
  let dec: VideoDecoder
  try {
    dec = new VideoDecoder({
      output: (frame: VideoFrame) => {
        const canvas = canvasEl.value
        if (canvas && watching.value) {
          if (canvas.width !== frame.displayWidth) canvas.width = frame.displayWidth
          if (canvas.height !== frame.displayHeight) canvas.height = frame.displayHeight
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.drawImage(frame, 0, 0, canvas.width, canvas.height)
            markFrame()
          }
        }
        frame.close()
      },
      error: () => {
        if (videoDecoder === dec) {
          try {
            if (dec.state !== 'closed') dec.close()
          } catch {
            // 忽略
          }
          videoDecoder = null
          decoderCodec = ''
          decoderWaitKey = true
        }
      },
    })
    dec.configure({ codec, optimizeForLatency: true })
    videoDecoder = dec
    decoderCodec = codec
    decoderWaitKey = true
    return dec
  } catch {
    return null
  }
}

/** Annex-B 关键帧里解析 SPS 的 profile_idc/constraints/level_idc 得到 codec 字符串（meta 没带时的兜底）。 */
function codecStringFromKeyframe(data: Uint8Array): string {
  const n = data.length
  let i = 0
  while (i + 4 < n) {
    let scLen = 0
    if (data[i] === 0 && data[i + 1] === 0) {
      if (data[i + 2] === 1) scLen = 3
      else if (data[i + 2] === 0 && data[i + 3] === 1) scLen = 4
    }
    if (scLen === 0) {
      i++
      continue
    }
    const nalIndex = i + scLen
    if (nalIndex < n && (data[nalIndex]! & 0x1f) === 7 && nalIndex + 3 < n) {
      const hex = (v: number): string => v.toString(16).padStart(2, '0')
      return `avc1.${hex(data[nalIndex + 1]!)}${hex(data[nalIndex + 2]!)}${hex(data[nalIndex + 3]!)}`
    }
    i = nalIndex + 1
  }
  return ''
}

function handleH264Packet(buf: ArrayBuffer): void {
  if (buf.byteLength < 15) return
  const view = new DataView(buf)
  const key = (view.getUint8(1) & 1) === 1
  const ptsMs = view.getUint32(2, true)
  const width = view.getUint16(6, true)
  const height = view.getUint16(8, true)
  const dataLen = view.getUint32(10, true)
  if (width < 16 || height < 16 || dataLen <= 0 || buf.byteLength !== 14 + dataLen) return
  if (watchVideoCodec.value !== 'h264') watchVideoCodec.value = 'h264'
  if (watchMeta.width !== width) watchMeta.width = width
  if (watchMeta.height !== height) watchMeta.height = height
  let codec = watchCodecString
  if (!codec && key) {
    const parsed = codecStringFromKeyframe(new Uint8Array(buf, 14, dataLen))
    if (parsed) {
      codec = parsed
      watchCodecString = parsed
    }
  }
  if (!codec) return
  const dec = ensureVideoDecoder(codec)
  if (!dec) return
  if (decoderWaitKey) {
    if (!key) return
    decoderWaitKey = false
  }
  // 解码队列积压：重置并从下一个关键帧重新同步（宁可短暂黑屏，也不让延迟滚雪球）
  if (dec.decodeQueueSize > 6) {
    try {
      dec.reset()
      dec.configure({ codec, optimizeForLatency: true })
    } catch {
      resetVideoDecoder()
      return
    }
    decoderWaitKey = !key
    if (!key) return
  }
  try {
    dec.decode(
      new EncodedVideoChunk({
        type: key ? 'key' : 'delta',
        timestamp: ptsMs * 1000,
        duration: Math.round(1_000_000 / Math.max(1, watchMeta.fps || 30)),
        data: new Uint8Array(buf, 14, dataLen),
      }),
    )
  } catch {
    decoderWaitKey = true
  }
}

function ensurePlayAudioContext(): AudioContext | null {
  if (!playAudioCtx) {
    const Ctor =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    try {
      playAudioCtx = new Ctor({ sampleRate: 48000, latencyHint: 'interactive' })
    } catch {
      try {
        playAudioCtx = new Ctor()
      } catch {
        return null
      }
    }
  }
  if (playAudioCtx.state === 'suspended') void playAudioCtx.resume().catch(() => {})
  return playAudioCtx
}

function toggleWatchMute(): void {
  watchMuted.value = !watchMuted.value
  if (!watchMuted.value) {
    nextAudioTime = 0
    ensurePlayAudioContext()
  }
}

/** 播放一个 PCM16 音频包：按 80ms 缓冲排程，积压超过 400ms 直接跳到当前时刻（保低延迟）。 */
function handleAudioPacket(buf: ArrayBuffer): void {
  if (buf.byteLength < 6) return
  const view = new DataView(buf)
  if (view.getUint8(0) !== 0x01) return
  const sampleRate = view.getUint16(1, true)
  const channels = view.getUint8(3)
  const payloadBytes = view.getUint16(4, true)
  if (channels < 1 || channels > 2 || payloadBytes <= 0 || buf.byteLength !== 6 + payloadBytes) return
  if (!watchHasAudio.value) watchHasAudio.value = true
  if (watchMuted.value) return
  const ctx = ensurePlayAudioContext()
  if (!ctx) return
  const sampleCount = payloadBytes / 2 / channels
  if (!Number.isInteger(sampleCount) || sampleCount <= 0) return
  try {
    const audioBuffer = ctx.createBuffer(channels, sampleCount, sampleRate)
    for (let ch = 0; ch < channels; ch++) {
      const out = audioBuffer.getChannelData(ch)
      for (let i = 0; i < sampleCount; i++) {
        out[i] = view.getInt16(6 + (i * channels + ch) * 2, true) / 32768
      }
    }
    const source = ctx.createBufferSource()
    source.buffer = audioBuffer
    source.connect(ctx.destination)
    const now = ctx.currentTime
    if (nextAudioTime < now + 0.02 || nextAudioTime > now + 0.4) nextAudioTime = now + 0.08
    source.start(nextAudioTime)
    nextAudioTime += audioBuffer.duration
  } catch {
    // 坏包丢弃，等下一包
  }
}

const watchInfoText = computed(() => {
  const parts: string[] = []
  if (watchOwner.value) parts.push(watchOwner.value)
  if (watchMeta.width > 0 && watchMeta.height > 0) parts.push(`${watchMeta.width}×${watchMeta.height}`)
  if (watchMeta.fps > 0) parts.push(`${watchMeta.fps} fps`)
  if (watchVideoCodec.value === 'h264') parts.push('H.264')
  if (watchHasAudio.value) parts.push('有声')
  parts.push(`${watchViewers.value} 人观看`)
  return parts.join(' · ')
})

async function startWatching(cast: ScreenCastSummary): Promise<void> {
  stopWatchingInternal()
  watching.value = true
  watchState.value = 'connecting'
  watchCastId.value = cast.id
  watchTitle.value = cast.title
  watchOwner.value = cast.ownerName
  watchViewers.value = cast.viewers
  watchMeta.width = cast.width
  watchMeta.height = cast.height
  watchMeta.fps = cast.fps
  hasFrame.value = false
  watchHasAudio.value = cast.hasAudio
  watchVideoCodec.value = cast.videoCodec === 'h264' ? 'h264' : 'jpeg'
  watchCodecString = ''
  resetVideoDecoder()
  nextAudioTime = 0
  // 观看是用户点击触发的：在这里创建/恢复 AudioContext，浏览器才允许出声
  const ctx = ensurePlayAudioContext()
  if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {})
  reconnectDelay = 1000
  await nextTick()
  openWatchSocket()
}

function openWatchSocket(): void {
  const id = watchCastId.value
  if (!id) return
  const ws = new WebSocket(wsUrl('/api/screen/watch', { castId: id }))
  // arraybuffer：少一层 Blob 包装；解码失败时再包回 Blob 兜底
  ws.binaryType = 'arraybuffer'
  watchWs = ws

  ws.onopen = () => {
    reconnectDelay = 1000
  }
  ws.onmessage = (event: MessageEvent) => {
    if (watchWs !== ws) return
    if (typeof event.data === 'string') {
      let msg: {
        type?: string
        title?: string
        ownerName?: string
        width?: number
        height?: number
        fps?: number
        viewers?: number
        count?: number
        hasAudio?: boolean
        videoCodec?: string
        codec?: string
      }
      try {
        msg = JSON.parse(event.data) as typeof msg
      } catch {
        return
      }
      if (msg.type === 'ready' || msg.type === 'meta') {
        if (typeof msg.title === 'string') watchTitle.value = msg.title
        if (typeof msg.ownerName === 'string') watchOwner.value = msg.ownerName
        if (typeof msg.width === 'number') watchMeta.width = msg.width
        if (typeof msg.height === 'number') watchMeta.height = msg.height
        if (typeof msg.fps === 'number') watchMeta.fps = msg.fps
        if (typeof msg.viewers === 'number') watchViewers.value = msg.viewers
        if (typeof msg.hasAudio === 'boolean') watchHasAudio.value = msg.hasAudio
        if (msg.videoCodec === 'h264' || msg.videoCodec === 'jpeg') watchVideoCodec.value = msg.videoCodec
        if (typeof msg.codec === 'string' && msg.codec) watchCodecString = msg.codec
      } else if (msg.type === 'viewers') {
        watchViewers.value = typeof msg.count === 'number' ? msg.count : 0
      } else if (msg.type === 'ended') {
        watchState.value = 'ended'
      }
    } else if (event.data instanceof ArrayBuffer) {
      // 首字节：0x01 音频包，0x02 H.264 视频包，0xFF 是 JPEG
      const magic = event.data.byteLength >= 1 ? new Uint8Array(event.data)[0] : 0
      if (magic === 0x01) handleAudioPacket(event.data)
      else if (magic === 0x02) handleH264Packet(event.data)
      else enqueueFrame(event.data)
    }
  }
  ws.onclose = (event: CloseEvent) => {
    if (watchWs !== ws) return
    watchWs = null
    if (!watching.value || watchState.value === 'ended') return
    if (event.code === 4404 || event.code === 4401 || event.code === 4403) {
      watchState.value = 'ended'
      return
    }
    watchState.value = 'reconnecting'
    resetVideoDecoder()
    scheduleReconnect()
  }
  ws.onerror = () => {
    // 交给 onclose
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null) return
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null
    if (!watching.value || !watchCastId.value) return
    openWatchSocket()
  }, reconnectDelay)
  reconnectDelay = Math.min(5000, reconnectDelay * 2)
}

function enqueueFrame(buf: ArrayBuffer): void {
  // 解码跟不上时只保留最新一帧：画面会掉帧，但延迟不会越积越大
  if (decoding) {
    pendingBuffer = buf
    return
  }
  decoding = true
  void (async () => {
    try {
      let current: ArrayBuffer | null = buf
      while (current) {
        await drawFrame(current)
        current = pendingBuffer
        pendingBuffer = null
      }
    } finally {
      decoding = false
    }
  })()
}

async function drawFrame(buf: ArrayBuffer): Promise<void> {
  const canvas = canvasEl.value
  if (!canvas || !watching.value) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  try {
    const bitmap = await createImageBitmap(new Blob([buf], { type: 'image/jpeg' }))
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    markFrame()
  } catch {
    // 个别环境没有 createImageBitmap 或解码失败：用 <img> 兜底一次
    const url = URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' }))
    try {
      const img = new Image()
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error('decode failed'))
        img.src = url
      })
      if (canvas.width !== img.naturalWidth) canvas.width = img.naturalWidth
      if (canvas.height !== img.naturalHeight) canvas.height = img.naturalHeight
      ctx.drawImage(img, 0, 0)
      markFrame()
    } catch {
      // 坏帧丢弃，等下一帧
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

function markFrame(): void {
  if (!hasFrame.value) hasFrame.value = true
  if (watchState.value !== 'playing') watchState.value = 'playing'
}

function stopWatchingInternal(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  const ws = watchWs
  watchWs = null
  if (ws) {
    try {
      ws.close()
    } catch {
      // 忽略
    }
  }
  pendingBuffer = null
  hasFrame.value = false
  watching.value = false
  watchCastId.value = null
  watchHasAudio.value = false
  watchVideoCodec.value = 'jpeg'
  watchCodecString = ''
  resetVideoDecoder()
  nextAudioTime = 0
  if (playAudioCtx) {
    const ctx = playAudioCtx
    playAudioCtx = null
    void ctx.close().catch(() => {})
  }
  watchState.value = 'connecting'
}

function stopWatching(): void {
  stopWatchingInternal()
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {})
  }
}

function toggleFullscreen(): void {
  const el = stageEl.value
  if (!el) return
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {})
  } else if (el.requestFullscreen) {
    void el.requestFullscreen().catch(() => {})
  }
}

function onFullscreenChange(): void {
  isFullscreen.value = document.fullscreenElement === stageEl.value
}

// ---------------------------------------------------------------- 生命周期

onMounted(() => {
  void refreshCasts()
  // SSE 是主通道（即时），5 秒轮询兜底（断线重连期间 / 事件漏收）
  pollTimer = window.setInterval(() => {
    void refreshCasts()
  }, 5000)
  offScreenEvent = rt.on('screen-cast', () => {
    void refreshCasts()
  })
  document.addEventListener('fullscreenchange', onFullscreenChange)
})

onBeforeUnmount(() => {
  if (pollTimer !== null) window.clearInterval(pollTimer)
  offScreenEvent?.()
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  stopWatchingInternal()
  if (senderWs || casting.value || capturePending.value) stopCasting(false)
})
</script>

<template>
  <div class="cast-app">
    <!-- 顶栏 -->
    <header class="topbar">
      <template v-if="watching">
        <button class="wl-icon-btn" title="返回投屏列表" @click="stopWatching">
          <Icon name="arrow-left" :size="16" />
        </button>
        <div class="topbar-title">{{ watchTitle || '观看投屏' }}</div>
        <span class="topbar-meta">{{ watchInfoText }}</span>
        <span class="spacer" />
        <button class="wl-btn" :title="watchMuted ? '取消静音' : '静音'" @click="toggleWatchMute">
          <Icon name="audio" :size="14" />
          <span>{{ watchMuted ? '已静音' : '声音' }}</span>
        </button>
        <button class="wl-btn" :title="isFullscreen ? '退出全屏' : '全屏观看'" @click="toggleFullscreen">
          <Icon name="maximize" :size="14" />
          <span>{{ isFullscreen ? '退出全屏' : '全屏' }}</span>
        </button>
      </template>
      <template v-else>
        <div class="brand"><Icon name="video" :size="18" /><span>投屏</span></div>
        <span class="spacer" />
        <button class="wl-icon-btn" title="刷新列表" @click="refreshCasts">
          <Icon name="refresh" :size="15" :class="{ spin: listLoading }" />
        </button>
      </template>
    </header>

    <!-- 观看画面 -->
    <section v-if="watching" ref="stageEl" class="watch-stage">
      <canvas ref="canvasEl" class="watch-canvas" />
      <div v-if="watchState !== 'playing' || !hasFrame" class="stage-overlay">
        <template v-if="watchState === 'ended'">
          <p class="overlay-title">投屏已结束</p>
          <button class="wl-btn wl-btn--primary" @click="stopWatching">返回列表</button>
        </template>
        <template v-else-if="watchState === 'reconnecting'">
          <p class="overlay-title">连接中断，正在重连…</p>
        </template>
        <template v-else-if="watchState === 'connecting'">
          <p class="overlay-title">正在连接投屏…</p>
        </template>
        <template v-else>
          <p class="overlay-title">等待画面…</p>
        </template>
      </div>
    </section>

    <!-- 常态：左发送 + 右列表 -->
    <div v-else class="cast-body">
      <!-- 发送端 -->
      <section class="panel sender-panel">
        <div class="panel-head">
          <h3>我的屏幕</h3>
          <span v-if="casting" class="live-badge"><i /> 投屏中</span>
        </div>

        <div v-show="capturePending || casting" class="preview-box">
          <video ref="previewEl" class="preview" muted playsinline autoplay />
        </div>

        <template v-if="capturePending && !casting">
          <p class="hint center">请在弹出的窗口中选择要共享的屏幕或窗口…</p>
        </template>

        <template v-else-if="!casting">
          <p class="hint">
            选择要共享的屏幕后，局域网内打开「投屏」应用的设备（浏览器、PC 客户端、电视客户端）即可实时观看。
            默认 720p@30fps（优先 WebCodecs H.264，浏览器不支持时自动回落 JPEG）；局域网有线或 5GHz Wi-Fi 可试 60fps。
            需要声音时，在共享弹窗里勾选「共享系统音频 / 标签页音频」。若个别老电视播放 H.264 异常，可把编码改成「兼容 · JPEG」。
          </p>
          <label class="field">
            <span>画质</span>
            <select v-model="qualityId" class="wl-select">
              <option v-for="q in QUALITY" :key="q.id" :value="q.id">{{ q.label }}</option>
            </select>
          </label>
          <label class="field">
            <span>帧率</span>
            <select v-model.number="fpsTarget" class="wl-select">
              <option v-for="f in FPS_OPTIONS" :key="f" :value="f">{{ f }} fps{{ f === 30 ? '（推荐）' : '' }}</option>
            </select>
          </label>
          <label class="field">
            <span>编码</span>
            <select v-model="encodeMode" class="wl-select">
              <option value="auto">自动 · H.264（推荐）</option>
              <option value="jpeg">兼容 · JPEG / MJPEG</option>
            </select>
          </label>
          <label class="field">
            <span>标题</span>
            <input
              v-model="titleInput"
              class="wl-input"
              maxlength="60"
              placeholder="例如：社团例会 PPT（可留空）"
              @keyup.enter="startCast"
            />
          </label>
          <button class="wl-btn wl-btn--primary start-btn" :disabled="capturePending" @click="startCast">
            开始投屏
          </button>
          <p v-if="captureError" class="error-text">{{ captureError }}</p>
        </template>

        <template v-else>
          <div class="stats-grid">
            <div class="stat">
              <span class="stat-label">画面</span>
              <b>{{ castStats.width ? `${castStats.width}×${castStats.height}` : '准备中' }}</b>
            </div>
            <div class="stat">
              <span class="stat-label">发送帧率</span>
              <b>{{ castStats.fps }} fps</b>
            </div>
            <div class="stat">
              <span class="stat-label">码率</span>
              <b>{{ castStats.bitrateMbps }} Mbps</b>
            </div>
            <div class="stat">
              <span class="stat-label">已发送</span>
              <b>{{ sentMegabytes }}</b>
            </div>
            <div class="stat">
              <span class="stat-label">丢帧</span>
              <b>{{ castStats.dropped }}</b>
            </div>
            <div class="stat">
              <span class="stat-label">观众</span>
              <b>{{ castStats.viewers }}</b>
            </div>
            <div class="stat">
              <span class="stat-label">声音</span>
              <b>{{ audioReady ? '有声' : '无音频' }}</b>
            </div>
            <div class="stat">
              <span class="stat-label">编码</span>
              <b>{{ senderMode === 'h264' ? 'H.264' : 'JPEG' }}</b>
            </div>
          </div>
          <button class="wl-btn wl-btn--danger start-btn" @click="stopCasting()">停止投屏</button>
          <p v-if="!audioReady" class="warn-text">
            没有捕获到声音：在浏览器的共享弹窗底部勾选「共享系统音频」（共享整屏时）或「共享标签页音频」（共享标签页时）后重新开始投屏。
          </p>
          <p class="hint">
            正在共享屏幕（{{ activePreset.label }} · {{ fpsTarget }} fps ·
            {{ senderMode === 'h264' ? 'H.264 WebCodecs 编码' : captureMode === 'track' ? 'JPEG 直取视频帧' : 'JPEG video 抓帧' }}）。
            也可以在浏览器的共享浮条上点「停止共享」。
          </p>
        </template>
      </section>

      <!-- 正在投屏列表 -->
      <section class="panel list-panel">
        <div class="panel-head">
          <h3>正在投屏</h3>
          <span class="count-badge">{{ casts.length }}</span>
        </div>

        <div v-if="listLoading && !listLoaded" class="empty">加载中…</div>
        <div v-else-if="casts.length === 0" class="empty">
          <p>当前没有人在投屏</p>
          <p class="empty-sub">在左侧选择屏幕，就能开始广播给局域网里的其他设备</p>
        </div>
        <ul v-else class="cast-list">
          <li v-for="c in casts" :key="c.id" class="cast-item">
            <div class="cast-icon"><Icon name="video" :size="18" /></div>
            <div class="cast-info">
              <div class="cast-title">{{ c.title }}</div>
              <div class="cast-meta">
                {{ c.ownerName }}
                <template v-if="c.width > 0 && c.height > 0"> · {{ c.width }}×{{ c.height }}</template>
                <template v-if="c.fps > 0"> · {{ c.fps }} fps</template>
                · {{ c.viewers }} 人观看
                <template v-if="c.ownerId === auth.user?.id"> · 我发起的</template>
              </div>
            </div>
            <button class="wl-btn wl-btn--primary" @click="startWatching(c)">观看</button>
            <button
              v-if="canStop(c)"
              class="wl-btn wl-btn--ghost"
              :title="c.ownerId === auth.user?.id ? '结束自己的投屏' : '管理员可结束任意投屏'"
              @click="stopOther(c.id)"
            >
              结束
            </button>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.cast-app {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--surface-0);
  color: var(--text);
  font-size: var(--fs-body);
  min-height: 0;
}

.topbar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 10px var(--space-4);
  background: var(--surface-1);
  border-bottom: 1px solid var(--border-subtle);
  flex: none;
  min-height: 48px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: var(--fs-subtitle);
}

.spacer {
  flex: 1;
}

.topbar-title {
  font-weight: 600;
  font-size: var(--fs-subtitle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 40%;
}

.topbar-meta {
  color: var(--text-secondary);
  font-size: var(--fs-caption);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wl-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* ------------------------------ 常态两栏 */

.cast-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(280px, 360px) 1fr;
  gap: var(--space-4);
  padding: var(--space-4);
}

.panel {
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: var(--space-4);
}

.panel-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
  flex: none;
}

.panel-head h3 {
  margin: 0;
  font-size: var(--fs-subtitle);
  font-weight: 600;
}

.live-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-caption);
  color: var(--danger);
  background: var(--danger-soft);
  border-radius: var(--radius-sm);
  padding: 2px 8px;
}

.live-badge i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--danger);
  animation: pulse 1.2s ease-in-out infinite;
}

@keyframes pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}

.count-badge {
  margin-left: auto;
  font-size: var(--fs-caption);
  color: var(--text-secondary);
  background: var(--surface-2);
  border-radius: var(--radius-sm);
  padding: 1px 8px;
}

.hint {
  margin: 0 0 var(--space-3);
  color: var(--text-secondary);
  font-size: var(--fs-caption);
  line-height: var(--lh);
}

.hint.center {
  text-align: center;
  padding: var(--space-4) 0;
}

.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
  font-size: var(--fs-caption);
  color: var(--text-secondary);
}

.field > span {
  width: 44px;
  flex: none;
}

.field .wl-select,
.field .wl-input {
  flex: 1;
  min-width: 0;
}

.start-btn {
  width: 100%;
  margin-top: var(--space-2);
  justify-content: center;
}

.error-text {
  margin: var(--space-2) 0 0;
  color: var(--danger);
  font-size: var(--fs-caption);
  line-height: var(--lh);
}

.warn-text {
  margin: var(--space-2) 0 0;
  color: var(--warning);
  font-size: var(--fs-caption);
  line-height: var(--lh);
}

.preview-box {
  background: #000;
  border-radius: var(--radius-sm);
  overflow: hidden;
  aspect-ratio: 16 / 9;
  margin-bottom: var(--space-3);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.preview {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.stats-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
}

.stat {
  background: var(--surface-2);
  border-radius: var(--radius-sm);
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat-label {
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
}

.stat b {
  font-family: var(--font-mono);
  font-size: var(--fs-body);
  font-weight: 600;
}

/* ------------------------------ 列表 */

.list-panel {
  overflow: hidden;
}

.cast-list {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.cast-item {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 10px 12px;
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.cast-icon {
  width: 36px;
  height: 36px;
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.cast-info {
  flex: 1;
  min-width: 0;
}

.cast-title {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cast-meta {
  margin-top: 2px;
  font-size: var(--fs-caption);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  gap: 6px;
  text-align: center;
  padding: var(--space-5);
}

.empty p {
  margin: 0;
}

.empty-sub {
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
}

/* ------------------------------ 观看画面 */

.watch-stage {
  flex: 1;
  min-height: 0;
  position: relative;
  background: #000;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.watch-canvas {
  max-width: 100%;
  max-height: 100%;
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.stage-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  text-align: center;
  padding: var(--space-5);
}

.overlay-title {
  margin: 0;
  font-size: var(--fs-subtitle);
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .cast-body {
    grid-template-columns: 1fr;
    grid-template-rows: auto 1fr;
  }
  .topbar-meta {
    display: none;
  }
}
</style>
