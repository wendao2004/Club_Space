<!--
  听歌房：全站一个厅，共享队列与**共享播放进度**。

  同步靠两层：
  - 时钟（web/src/lib/music-clock.ts）：用 performance.now() 锚定服务端时间，
    采样失败保留旧锚点、绝不写 0；没有有效锚点时**不出声**，显示"正在对时"。
  - 播放器（web/src/lib/music-player.ts）：每 500ms 对一次进度，
    偏差 40ms 内不动、400ms 内用 playbackRate 微调、再大才 seek。

  两条容易踩的线：
  - `playingToken` 是**这个 <audio> 元素自己**播的那一首的 token。上报播完
    时必须用它，不能用房间当前的 token —— 慢设备播完上一首时房间可能已经
    切到下一首了。
  - 换曲/掉出厅时先 `player.detach()` 再换 src：Vue 的 `:key` 只负责销毁
    DOM，不会替我们 pause 元素；脱离 DOM 的 <audio> 会继续出声。

  暂停/继续是厅级状态，所有人一起停、一起续。播完由任意客户端上报切歌
  （playedToken 防止旧上报错切新曲）。

  曲目引用符（ref）有两种，前端只按前缀分派流地址，不新增同步逻辑：
  - 文件曲目：nodes.id 原样，流地址 /api/music/stream/<ref>
  - 在线曲目：bi:BVxxxxxxxxxx，流地址 /api/music/online/stream?trackId=<ref>
  两种 ref 都由 nodeId 字段承载（不透明），source 只用于界面标识。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { api, type MusicAddItemInput, type MusicPlaylistItem } from '@/api'
import { SyncedPlayer } from '@/lib/music-player'
import {
  calibrate,
  detectSleep,
  isCalibrated,
  nextRetryDelayMs,
  wasEverCalibrated,
} from '@/lib/music-clock'
import { setMuted, setVolume, soundState, volumeGain } from '@/lib/sfx'
import { useMusic } from '@/stores/music'
import { useAuth } from '@/stores/auth'
import { useUi } from '@/stores/ui'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()

const music = useMusic()
const auth = useAuth()
const ui = useUi()

// ---------------------------------------------------------------- 播放器

const audioEl = ref<HTMLAudioElement | null>(null)
/**
 * 在线曲库**单人试听**专用的独立 `<audio>`。
 *
 * 绝不与 audioEl 共用：audioEl 由 music-player 每 500ms 往房间目标位置校正一次，
 * 让一条随时会断/时长对不上的外网流去驱动它，等于把全厅的播放位置交给它。
 * 两个元素分开，房间同步与单人试听互不干扰。
 */
const previewEl = ref<HTMLAudioElement | null>(null)
/** 正在加载的曲目 id：换曲时用来触发 <audio> 重新拉流。 */
const playingNodeId = ref<string | null>(null)
/**
 * 这个 <audio> 元素**自己**在播的那一首的 token。
 *
 * 不能在上报时读 room.nowPlaying.playedToken：慢半拍的设备播完上一首时，
 * SSE 可能已经把房间推进到下一首了，用房间的 token 上报会被服务端当成
 * "下一首播完了"，于是全厅跳歌。
 */
const playingToken = ref<number | null>(null)

const player = new SyncedPlayer()

/**
 * 把全站音量接到听歌房的 `<audio>` 上。
 *
 * 任务栏喇叭与设置里的"声音"页调的是同一份 `soundState.volume`（总闸
 * `soundState.muted` 也是同一份）。以前它只作用于 WebAudio 音效 ——
 * 静音了，听歌房还在满音量播放。这里让音乐元素也走同一套感知曲线。
 *
 * 注意只改元素音量、不暂停：静音时歌曲仍然按时间线前进，取消静音后
 * 位置是对的（暂停会破坏同步）。
 */
function applyMusicVolume(): void {
  const el = audioEl.value
  if (el) {
    el.muted = soundState.muted
    el.volume = volumeGain()
  }
  // 试听是另一只 <audio>，总闸同样要管它 —— 否则静音了试听还在响，用户找不到原因
  const preview = previewEl.value
  if (preview) {
    preview.muted = soundState.muted
    preview.volume = volumeGain()
  }
}

watch(
  () => [soundState.volume, soundState.muted] as const,
  () => applyMusicVolume(),
)

/** 浏览器拦了自动播放时要显示"点一下开始"。 */
const blocked = ref(false)
/** 同步精度（毫秒）：给用户看"我们现在差多少"，也是空间声场的前提。 */
const syncOffsetMs = ref(0)
/** 服务端时钟是否已校准。未校准时**不出声**，显示"正在对时"。 */
const clockReady = ref(false)
/** 时钟校准失败过（用于文案：从未对时 vs 对时失联）。 */
const clockFailed = ref(false)

const nowPlaying = computed(() => music.room?.nowPlaying ?? null)
const queue = computed(() => music.room?.queue ?? [])
/** 在不在厅里：打开窗口**不等于**加入，得自己点。 */
const inRoom = computed(() => music.room?.inRoom ?? false)
const members = computed(() => music.room?.members ?? [])

/** 加入/离开。加入之后才开始同步播放与心跳。 */
async function joinRoom(): Promise<void> {
  await music.join()
}

async function leaveRoomAction(): Promise<void> {
  player.detach()
  playingNodeId.value = null
  playingToken.value = null
  await music.leave()
}

/**
 * 心跳：120 秒不续就算离开。
 *
 * 30 秒一次而不是 40 秒：后台标签页的定时器可能被压到 1 次/分钟，
 * 留出至少三次机会。心跳的返回值里带 inRoom —— 服务端如果已经把你判
 * 出去了，store 会自动重新加入，而不是让播放器被卸载。
 */
const heartbeatTimer = window.setInterval(() => {
  if (inRoom.value || music.desiredInRoom) void music.heartbeat()
}, 30_000)
onBeforeUnmount(() => {
  window.clearInterval(heartbeatTimer)
  // 关窗口 = 离开厅（异步发出去就行，不等结果）
  if (inRoom.value) void music.leave()
})

/** 界面上的"已播"进度（秒）。每 250ms 现算，不能放进 computed。 */
const displayProgress = ref(0)
/** 当前曲目总时长（秒）。0 = metadata 还没到 / 流没有时长（直播）。 */
const durationSec = ref(0)
/** 拖拽进度条中：显示预览位置，并暂停自动校正（否则会和手抢）。 */
const dragging = ref(false)
const dragSec = ref(0)
/** 进度条 DOM，用来把点击/拖拽的横坐标换算成时间。 */
const progressTrack = ref<HTMLElement | null>(null)
/** 上一次 tick 的墙钟/单调钟，用来发现系统休眠。 */
let lastWall = 0
let lastPerf = 0
let clockRetryTimer: number | null = null

/** 进度条上显示的位置：拖拽时跟手，否则跟服务端同步的进度。 */
const progressSec = computed(() => (dragging.value ? dragSec.value : displayProgress.value))
const progressPct = computed(() => {
  if (durationSec.value <= 0) return 0
  return Math.min(100, Math.max(0, (progressSec.value / durationSec.value) * 100))
})
const durationLabel = computed(() =>
  durationSec.value > 0 ? formatTime(durationSec.value) : '--:--',
)
const canSeek = computed(() => inRoom.value && durationSec.value > 0)

const progressTimer = window.setInterval(() => {
  const np = nowPlaying.value

  // 合盖唤醒：墙钟走了很多、单调钟没走（或反过来）—— 旧锚点已经不可信
  const wallNow = Date.now()
  const perfNow = performance.now()
  if (lastWall > 0 && detectSleep(wallNow - lastWall, perfNow - lastPerf)) {
    clockReady.value = false
    void syncClock()
  }
  lastWall = wallNow
  lastPerf = perfNow

  clockReady.value = isCalibrated()

  if (!np) {
    displayProgress.value = 0
    durationSec.value = 0
    return
  }

  // 现算进度。以前这里是 computed，而 computed 只依赖 nowPlaying；
  // Date.now() 不是响应式依赖，于是整首歌的进度都是缓存值 —— 界面
  // 上的"已播 0:37"会一路冻结到下一次 SSE 事件。
  displayProgress.value = Math.max(0, player.targetMs(np) / 1000)

  // 拖拽进度条时不和手抢：pointerup 会提交 seek，之后自动恢复校正
  if (dragging.value) return

  // 没有服务端时钟就不出声：宁可显示"正在对时"，也不要带着错误基准播
  if (!isCalibrated()) return

  // 250ms 一次：偏差 40ms 内不动、400ms 内用速率微调、再大才 seek
  player.enforce(np)
  blocked.value = player.blocked
  syncOffsetMs.value = Math.abs(player.lastOffsetMs)
}, 250)

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  // 在线曲目可能有超过一小时的有声书/合集，别显示成 "75:00"
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * 时钟对齐。
 *
 * 失败时**保留上一次有效锚点**（music-clock 里保证），并且立刻排一次
 * 快速重试（1/2/4/8… 秒），而不是干等 60 秒。一次 WiFi 漫游就能让
 * 5 次采样全部失败；旧实现会把 0 直接写进播放器，等于退回裸墙钟。
 */
async function syncClock(): Promise<void> {
  const ok = await calibrate(async () => (await api.music.time()).now)
  clockReady.value = isCalibrated()
  clockFailed.value = !ok
  // 失败就排重试，哪怕旧锚点还能用 —— 它可能已经不准了
  if (!ok && clockRetryTimer === null) {
    clockRetryTimer = window.setTimeout(() => {
      clockRetryTimer = null
      void syncClock()
    }, nextRetryDelayMs())
  }
}

const clockTimer = window.setInterval(() => void syncClock(), 60_000)

/** 回到前台/网络恢复：立刻重测时钟并补拉房间（后台期间可能全错过）。 */
function onWake(): void {
  void syncClock()
  void music.load()
  void music.heartbeat()
}

onBeforeUnmount(() => {
  window.clearInterval(clockTimer)
  window.clearInterval(progressTimer)
  if (clockRetryTimer !== null) window.clearTimeout(clockRetryTimer)
})

watch(
  audioEl,
  (el) => {
    if (!el) return
    player.attach(el)
    // 新元素挂载/换曲重建后，立刻套用当前的全站音量与静音状态
    applyMusicVolume()
    // 换曲/首次挂载后立刻对齐一次
    const np = nowPlaying.value
    if (np) player.enforce(np)
  },
  { immediate: true },
)

watch(
  nowPlaying,
  (np, old) => {
    if (!np) {
      // 停播：必须显式松开元素。只把引用置空的话，脱离 DOM 的元素还会
      // 继续出声，而界面里已经没有能停掉它的按钮了。
      player.detach()
      playingNodeId.value = null
      playingToken.value = null
      durationSec.value = 0
      dragging.value = false
      return
    }
    if (np.nodeId !== playingNodeId.value) {
      // :key 换曲会销毁旧元素。Vue 不会替我们 pause 它 —— 先松开，
      // 否则旧元素脱离 DOM 后继续播放，就是"两个声部叠在一起"。
      player.detach()
      // 新元素还没 loadedmetadata：先清掉上一首的时长，避免进度条
      // 短暂按上一首的总长算百分比
      durationSec.value = 0
      dragging.value = false
      playingToken.value = np.playedToken
      playingNodeId.value = np.nodeId
      return
    }
    if (np.playedToken !== old?.playedToken) {
      // 同一首歌重播（极少见）：token 变了，元素没重建，显式回到起点
      const el = audioEl.value
      if (el && Number.isFinite(el.duration)) el.currentTime = 0
      playingToken.value = np.playedToken
      player.enforce(np)
    }
  },
  { immediate: true },
)

/** 掉出厅（被 TTL 判离开、或自己点了离开）时立刻停声并松开元素。 */
watch(inRoom, (inside) => {
  if (inside) return
  player.detach()
  playingNodeId.value = null
  playingToken.value = null
})

function updateDuration(el: HTMLAudioElement): void {
  // 直播/未知时长的流会返回 Infinity 或 NaN —— 进度条退化成不可拖的刻度
  durationSec.value = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0
}

function onLoadedMetadata(): void {
  const np = nowPlaying.value
  const el = audioEl.value
  if (!np || !el) return
  player.attach(el)
  updateDuration(el)
  player.enforce(np)
}

/** 在线流/可变码率下，duration 可能在 metadata 之后才变成确定值。 */
function onDurationChange(): void {
  const el = audioEl.value
  if (el) updateDuration(el)
}

// ---------------------------------------------------------------- 进度条拖拽

function secFromPointer(event: PointerEvent): number {
  const track = progressTrack.value
  if (!track || durationSec.value <= 0) return 0
  const rect = track.getBoundingClientRect()
  if (rect.width <= 0) return 0
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  return ratio * durationSec.value
}

function onSeekDown(event: PointerEvent): void {
  if (!canSeek.value) return
  event.preventDefault()
  dragging.value = true
  dragSec.value = secFromPointer(event)
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}

function onSeekMove(event: PointerEvent): void {
  if (!dragging.value) return
  dragSec.value = secFromPointer(event)
}

function onSeekUp(event: PointerEvent): void {
  if (!dragging.value) return
  dragSec.value = secFromPointer(event)
  void commitSeek(dragSec.value)
}

function onSeekCancel(): void {
  dragging.value = false
}

/**
 * 提交跳转：本地先跳过去，再让服务端把全厅带过去。
 *
 * 本地先跳是为了手感（等一个 SSE 来回会明显延迟）；服务端返回的
 * startedAt 会让所有客户端（包括这一台）最终对齐到同一位置。
 */
async function commitSeek(sec: number): Promise<void> {
  const np = nowPlaying.value
  const el = audioEl.value
  if (!np) {
    dragging.value = false
    return
  }
  const target = Math.max(0, Math.min(sec, durationSec.value || sec))
  if (el && Number.isFinite(el.duration) && el.duration > 0) {
    el.currentTime = Math.min(target, el.duration)
  }
  try {
    await music.seek(Math.round(target * 1000))
  } finally {
    dragging.value = false
  }
}

/** 键盘操作：←/→ 5 秒，Shift+ 加速到 30 秒，Home/End 跳到首尾。 */
function onSeekKey(event: KeyboardEvent): void {
  if (!canSeek.value) return
  const step = event.shiftKey ? 30 : 5
  let next = displayProgress.value
  if (event.key === 'ArrowLeft') next -= step
  else if (event.key === 'ArrowRight') next += step
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = durationSec.value
  else return
  event.preventDefault()
  void commitSeek(Math.max(0, Math.min(next, durationSec.value)))
}

async function onEnded(): Promise<void> {
  const np = nowPlaying.value
  if (!np) return
  // 暂停状态下的 ended 不会推进（服务端也会拒绝），这里提前挡掉
  if (np.paused) return
  // 上报的是**这个元素**播的那一首的 token，不是房间当前的 token。
  // 慢设备播完上一首时，房间可能已经推进到下一首了 —— 用房间 token
  // 上报会被服务端接受，于是全厅跳掉刚开播的下一首。
  const token = playingToken.value
  if (token === null) return
  await music.ended(token)
}

/** 暂停/继续是**厅级操作**：影响所有人（按钮文案里写清楚）。 */
async function togglePlay(): Promise<void> {
  const np = nowPlaying.value
  if (!np) return
  if (np.paused) await music.resume()
  else await music.pause()
}

/** 浏览器拦截后，用户点这里的按钮 = 给了手势，可以正常播放。 */
async function unlockAudio(): Promise<void> {
  const np = nowPlaying.value
  const el = audioEl.value
  if (!el || !np) return
  el.currentTime = Math.min(player.targetMs(np) / 1000, el.duration || 0)
  await el.play().catch(() => undefined)
  player.blocked = false
  blocked.value = false
}



// ---------------------------------------------------------------- 队列操作

const picking = ref(false)

/**
 * 打开选歌弹层。
 *
 * `preferred` 是用户在界面上直接点的那一侧（在线曲库按钮），点哪页就开哪页；
 * 不传 = 走「排首歌」这条老路径，页签由**实际有没有音频**决定 ——
 * music.tracks 就是可排列表，空数组意味着「从文件里挑」只会是一页空白，
 * 那就直接落在在线曲库，省掉用户自己发现右边那个页签这一步。
 */
async function openPicker(preferred?: 'files' | 'online'): Promise<void> {
  picking.value = true
  await music.loadTracks()
  const fallback: 'files' | 'online' = music.tracks.length === 0 ? 'online' : 'files'
  pickerTab.value = preferred ?? fallback
  // 只用于在在线页签顶部解释"为什么一进来就是这页"，用户自己切页签后就清掉
  pickerAutoOnline.value = preferred === undefined && fallback === 'online'
}

async function enqueue(nodeId: string): Promise<void> {
  // 只有「从文件里挑」走这里。在线曲目入队是另一条路径（enqueueOnline，body 是 { onlineId, title }）。
  const ok = await music.enqueue(nodeId)
  if (ok) {
    closePicker()
  } else if (music.error) {
    ui.notify('error', '排播失败', music.error)
  }
}

async function removeQueued(itemId: string): Promise<void> {
  await music.removeQueued(itemId)
}

async function skip(): Promise<void> {
  await music.skip()
}

// ---------------------------------------------------------------- 曲目引用符

/**
 * 对外字段名仍是 nodeId —— 它现在是一个**不透明引用符**，前端只看前缀、不解析内容：
 *
 * - 文件曲目：nodes.id 原样（无前缀）→ /api/music/stream/<ref>
 * - 在线曲目：`bi:BVxxxxxxxxxx`      → /api/music/online/stream?trackId=<ref>
 *
 * 两种曲目走**同一条**同步路径：服务端权威 positionMs + startedAt + playedToken，
 * 客户端 music-clock 对时 + player.enforce 漂移校正（40ms 死区 / 400ms 调速率 /
 * 更大才 seek）。在线曲目没有第二套同步机制。
 */
const ONLINE_REF_PREFIX = 'bi:'

type TrackSource = 'file' | 'online'

function isOnlineRef(ref: string | null | undefined): boolean {
  return typeof ref === 'string' && ref.startsWith(ONLINE_REF_PREFIX)
}

/**
 * 判断一条队列/正在播曲目的来源。
 *
 * 前缀是契约里写死的唯一判据，source 只是冗余字段 —— 服务端还没部署新字段时，
 * 界面上的「在线」标识与流地址分派照样得对，所以缺失就回落到前缀。
 */
function refSource(
  track: { nodeId?: string | null; source?: unknown } | null | undefined,
): TrackSource {
  if (!track) return 'file'
  if (track.source === 'online' || track.source === 'file') return track.source
  return isOnlineRef(track.nodeId) ? 'online' : 'file'
}

/**
 * 流地址：按引用符前缀分派。
 *
 * 文件曲目走听歌房自己的流通道（/api/music/stream）。不能用 preview：preview 要求
 * canRead，而排歌只校验"排歌人自己能读"—— 私人目录里的歌，除上传者外所有人 403，
 * <audio> 静默失败，表现就是"只有上传者那台电脑有声音"。厅内流通道只认
 * "这首歌在不在厅里"。
 *
 * 在线曲目**绝不能**落到文件流路由上：/api/music/stream/bi:BV... 会去查 nodes 表，
 * 查不到就是 404，<audio> 静默失败，用户只感到"没声音"。
 */
function trackUrl(ref: string): string {
  return isOnlineRef(ref)
    ? `/api/music/online/stream?trackId=${encodeURIComponent(ref)}`
    : `/api/music/stream/${encodeURIComponent(ref)}`
}

/** <audio> 加载失败——之前是静默的，用户只感到"没声音"。 */
const audioError = ref<string | null>(null)

function onAudioError(): void {
  const el = audioEl.value
  const code = el?.error?.code
  audioError.value = isOnlineRef(playingNodeId.value)
    ? '在线流加载失败 —— 可能断流了，或者服务端的在线流接口还没就绪（404）；切下一首试试'
    : code === 4
      ? '这首歌的格式浏览器放不了（试试 mp3 / m4a / wav）'
      : '音频加载失败 —— 可能已被移出听歌房，或者文件被删了'
  player.blocked = false
}


// ---------------------------------------------------------------- 在线曲库（试听 + 排进队列）

/**
 * 一轮搜索 = 服务端聚合搜索（音源：哔哩哔哩）+ 服务端代理拉流，前端不直连外网 CDN。
 *
 * 在线曲目**可以进队列**，走的是和文件曲目同一条同步路径：队列里存 `bi:BV…`
 * 引用符，流由 /api/music/online/stream 转一手，进度仍然只由服务端的
 * positionMs + startedAt + playedToken 说了算。当初不敢把在线曲目排进队列的
 * 顾虑是外网流会 404 / 断流 / 时长和服务端元数据对不上 —— 这一层现在由服务端的磁盘
 * 缓存 + 解析缓存预热兜住；客户端**不**做额外预加载，也**不**另造一套同步。
 *
 * 「试听」仍然是单人路径：独立 <audio>，只响在点按钮的那台设备上，不动房间状态。
 */
const pickerTab = ref<'files' | 'online'>('files')
/** 这次是"文件区没有音频、自动落到在线页签"的：给一句解释，别让人以为自己点错了。 */
const pickerAutoOnline = ref(false)

/**
 * 服务端给的条目形状（契约：GET /api/music/online/search）。
 *
 * 语义上是**视频**而不是歌曲：name 是投稿标题，artist 是 UP 主名，
 * album 是分 P 之类的次要归属（可能为空）。durationMs 可能超过一小时。
 */
interface OnlineTrack {
  id: string
  name: string
  artist: string
  album: string
  durationMs: number
  playable: boolean
}

const onlineQuery = ref('')
const onlineLoading = ref(false)
/** 接口整体用不了（404 / 5xx / 断网）的文案 —— 和"搜不到"是两回事，要分开说。 */
const onlineUnavailableText = ref<string | null>(null)
/** 后端自己说这批结果不完整时给的提示（degraded + message）。 */
const onlineDegradedText = ref<string | null>(null)
const onlineResults = ref<OnlineTrack[]>([])
/** 搜过一轮没有：用来区分"还没搜"和"搜了但没结果"，两种空态文案不同。 */
const onlineSearched = ref(false)

/** 当前试听的是哪一首。null = 没在试听。 */
const previewId = ref<string | null>(null)
/** play() 还没返回（拉流慢的时候按钮要能显示"加载中"）。 */
const previewPending = ref(false)
/** 元素确实在出声。@playing / @pause 同步，避免按钮文案和实际状态不一致。 */
const previewing = ref(false)
const previewError = ref<string | null>(null)

/** 在线条目时长：不到一小时 m:ss，超过一小时 h:mm:ss（B 站长视频很常见）。 */
function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  if (h === 0) return formatTime(total)
  const m = Math.floor((total % 3600) / 60)
  return `${h}:${String(m).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/**
 * playable:false 的说明。B 站没有"会员才能播"的付费墙，取不到音轨通常意味着
 * 稿件已失效 / 被删，或者真需要大会员才能看 —— 两种情况对用户是同一句话。
 */
const notPlayableText = '这个条目取不到音轨（可能已失效或需要大会员）'

/**
 * 搜索在线曲库。
 *
 * 这里直接 fetch 而不是走 api.ts 的 request()：一是 request() 没有导出，本轮
 * 改动只在这一个文件里；二是这里要按状态码分档 —— 404 是"这个路由还没上线"，
 * 5xx 是"后端挂了"，文案不同，而 request() 只会抛同一个 ApiError。
 *
 * 任何失败都必须落成界面上的一句人话：弹层不许白屏，也不许冒出未捕获异常。
 */
async function searchOnline(): Promise<void> {
  const q = onlineQuery.value.trim()
  onlineUnavailableText.value = null
  if (!q) {
    onlineResults.value = []
    onlineSearched.value = false
    return
  }
  onlineLoading.value = true
  try {
    const resp = await fetch(`/api/music/online/search?q=${encodeURIComponent(q)}&limit=20`, {
      credentials: 'same-origin',
    })
    if (!resp.ok) {
      onlineResults.value = []
      onlineSearched.value = false
      onlineDegradedText.value = null
      onlineUnavailableText.value =
        resp.status === 404
          ? '在线曲库暂时不可用：服务端还没有这个接口。先在「从文件里挑」里排歌。'
          : `在线曲库暂时不可用：服务端返回 ${resp.status}。先在「从文件里挑」里排歌。`
      return
    }
    const data = (await resp.json()) as {
      results?: OnlineTrack[]
      degraded?: boolean
      message?: string
    }
    onlineResults.value = Array.isArray(data.results) ? data.results : []
    onlineDegradedText.value = data.degraded ? (data.message ?? '这批结果可能不完整') : null
    onlineSearched.value = true
  } catch {
    // 断网、JSON 解析失败、跨域 —— 一律当成"现在用不了"，不往上抛
    onlineResults.value = []
    onlineSearched.value = false
    onlineDegradedText.value = null
    onlineUnavailableText.value = '在线曲库暂时不可用：连不上服务端。先在「从文件里挑」里排歌。'
  } finally {
    onlineLoading.value = false
  }
}

/** 停止试听并清空状态。切页签、关弹层、卸载窗口都走这里。 */
function stopPreview(): void {
  const el = previewEl.value
  // 必须先 pause：弹层是 v-if 关掉的，元素脱离 DOM 之后照样会继续出声
  if (el) el.pause()
  previewId.value = null
  previewing.value = false
  previewPending.value = false
  previewError.value = null
}

/**
 * 试听 / 停止。
 *
 * 只动 previewEl，从不碰 audioEl，也从不调用 music.enqueue —— 这条路径上
 * 没有任何能让房间状态变化的调用。
 */
async function togglePreview(track: OnlineTrack): Promise<void> {
  if (!track.playable) return
  if (previewId.value === track.id && (previewing.value || previewPending.value)) {
    stopPreview()
    return
  }
  previewError.value = null
  previewId.value = track.id
  previewPending.value = true
  // 等 Vue 把 :src 换到这一首再 play()，否则 play() 起的是上一首的流
  await nextTick()
  const el = previewEl.value
  if (!el) {
    previewPending.value = false
    return
  }
  el.muted = soundState.muted
  el.volume = volumeGain()
  try {
    await el.play()
    // play() 是异步的：等待期间用户可能已经点了停止或换了另一首，
    // 那时 previewId 已经不是这一首了，不能把状态改回"正在放"
    if (previewId.value === track.id) previewing.value = true
  } catch {
    // 没拿到用户手势，或者流接口还没就绪（404 → 元素直接报错）都会走到这里
    previewError.value = '试听没能开始 —— 在线流接口可能还没就绪，再点一次试试'
  } finally {
    previewPending.value = false
  }
}

function onPreviewEnded(): void {
  previewing.value = false
  previewId.value = null
}

function onPreviewError(): void {
  // 主动清空 src 也会触发 error，那种不算失败
  if (!previewId.value) return
  previewing.value = false
  previewPending.value = false
  previewError.value = '试听加载失败 —— 在线流接口可能还没就绪（后端 404），或者这首拿不到真实播放地址'
}

/** 每首在线曲目的入队状态。done 之后按钮保持禁用 —— 不给连点重复入队的机会。 */
const onlineEnqueueState = ref<Record<string, 'pending' | 'done'>>({})

/**
 * 在线曲目排进厅里（全厅同步播放）。
 *
 * 直接 fetch 而不是 music.enqueue：store 那个方法只发 body { nodeId }，在线曲目
 * 走的是 { onlineId, title }（服务端据此按 bi:BV… 校验再把 ref 落进队列）。
 * 接口失败时给一条人话、把状态退回可点，绝不白屏。
 */
async function enqueueOnlineRef(ref: string, title: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch('/api/music/queue', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      // title 一起发：服务端不必为了显示队列名再去解析一遍外网元数据
      body: JSON.stringify({ onlineId: ref, title }),
    })
    if (!resp.ok) {
      let message = `服务端返回 ${resp.status}，这首没能排进去`
      if (resp.status === 404) message = '服务端还不支持在线曲目入队（404）—— 先在「从文件里挑」里排歌'
      try {
        const data = (await resp.json()) as { error?: string; message?: string }
        if (data.error || data.message) message = data.error ?? data.message ?? message
      } catch {
        // 非 JSON 错误体就用上面的通用文案
      }
      return { ok: false, error: message }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '未知错误' }
  }
}

async function enqueueOnline(track: OnlineTrack): Promise<void> {
  if (!track.playable) return
  if (onlineEnqueueState.value[track.id]) return
  onlineEnqueueState.value = { ...onlineEnqueueState.value, [track.id]: 'pending' }
  const result = await enqueueOnlineRef(track.id, track.name)
  if (result.ok) {
    onlineEnqueueState.value = { ...onlineEnqueueState.value, [track.id]: 'done' }
    ui.notify('success', '已排进队列', `${track.name} —— 全厅会一起同步播放`)
    // 立刻拉一次房间：SSE 随后也会推，这里是为了队列区马上更新
    void music.load()
    return
  }
  const next = { ...onlineEnqueueState.value }
  delete next[track.id]
  onlineEnqueueState.value = next
  ui.notify('error', '排不进队列', result.error ?? '未知错误')
}

// ---------------------------------------------------------------- 视图与歌单

type MusicView = 'now' | 'queue' | 'search' | 'playlist'
const view = ref<MusicView>('now')
const activePlaylist = computed(() => music.activePlaylist)

function navigate(next: MusicView): void {
  if (next !== 'search') stopPreview()
  view.value = next
}

function openOnlineView(): void {
  navigate('search')
}

function selectPlaylist(id: string): void {
  stopPreview()
  view.value = 'playlist'
  void music.openPlaylist(id)
}

watch(
  () => music.activePlaylistId,
  (id) => {
    if (!id && view.value === 'playlist') view.value = 'now'
  },
)

/** 由曲名派生一组稳定的封面渐变色 —— 每首歌/歌单有自己的颜色，不用外部图片。 */
function hashString(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

function coverStyle(name: string): Record<string, string> {
  const hue = hashString(name || '听歌房') % 360
  return {
    '--cover-a': `hsl(${hue} 56% 48%)`,
    '--cover-b': `hsl(${(hue + 42) % 360} 60% 32%)`,
  }
}

const canEditPlaylist = computed(() => {
  const p = activePlaylist.value
  return !!p && (p.creatorId === auth.user?.id || auth.isAdmin)
})

function canRemovePlaylistItem(item: MusicPlaylistItem): boolean {
  const p = activePlaylist.value
  if (!p) return false
  return item.addedBy === auth.user?.id || p.creatorId === auth.user?.id || auth.isAdmin
}

const playlistEnqueuing = ref(false)
const enqueueingItemId = ref<string | null>(null)

async function playAllPlaylist(): Promise<void> {
  const p = activePlaylist.value
  if (!p) return
  if (!inRoom.value) {
    ui.notify('error', '先加入听歌房', '加入后才能把歌单排进队列')
    return
  }
  if (playlistEnqueuing.value) return
  playlistEnqueuing.value = true
  try {
    const { added, skipped } = await music.enqueuePlaylist(p.id)
    if (added > 0) {
      ui.notify(
        'success',
        '已排进队列',
        `${added} 首${skipped > 0 ? `，跳过 ${skipped} 首（队列已满或文件已失效）` : ''}`,
      )
      view.value = 'now'
    } else {
      ui.notify('error', '没能排进队列', '队列已满，或者歌单里的文件都已失效')
    }
  } catch (err) {
    ui.notify('error', '排歌失败', err instanceof Error ? err.message : '未知错误')
  } finally {
    playlistEnqueuing.value = false
  }
}

async function enqueuePlaylistItem(item: MusicPlaylistItem): Promise<void> {
  if (!inRoom.value) {
    ui.notify('error', '先加入听歌房', '加入后才能把歌排进队列')
    return
  }
  if (enqueueingItemId.value) return
  enqueueingItemId.value = item.id
  try {
    if (item.source === 'online') {
      const result = await enqueueOnlineRef(item.nodeId, item.title)
      if (!result.ok) {
        ui.notify('error', '排不进队列', result.error ?? '未知错误')
        return
      }
    } else {
      const ok = await music.enqueue(item.nodeId)
      if (!ok) {
        ui.notify('error', '排不进队列', music.error ?? '未知错误')
        return
      }
    }
    ui.notify('success', '已排进队列', `${item.title} —— 全厅会一起同步播放`)
    void music.load()
  } finally {
    enqueueingItemId.value = null
  }
}

async function removeItemFromPlaylist(item: MusicPlaylistItem): Promise<void> {
  const p = activePlaylist.value
  if (!p) return
  try {
    await music.removePlaylistItem(p.id, item.id)
    ui.notify('success', '已移出歌单', item.title)
  } catch (err) {
    ui.notify('error', '移出失败', err instanceof Error ? err.message : '未知错误')
  }
}

// ---- 添加到歌单弹层

interface AddTarget {
  label: string
  payload: MusicAddItemInput
}

const addTarget = ref<AddTarget | null>(null)
const addDialogPending = ref<string | null>(null)
const addDialogNewName = ref('')
const addDialogCreating = ref(false)

function openAddToPlaylist(target: AddTarget): void {
  addTarget.value = target
  addDialogNewName.value = ''
  void music.loadPlaylists()
}

function openAddOnline(track: OnlineTrack): void {
  openAddToPlaylist({
    label: track.name,
    payload: {
      onlineId: track.id,
      title: track.name,
      artist: track.artist,
      album: track.album,
      durationMs: track.durationMs,
    },
  })
}

function openAddFile(track: { id: string; name: string }): void {
  openAddToPlaylist({ label: track.name, payload: { nodeId: track.id, title: track.name } })
}

function openAddNowPlaying(): void {
  const np = nowPlaying.value
  if (!np || !isOnlineRef(np.nodeId)) return
  openAddToPlaylist({ label: np.name, payload: { onlineId: np.nodeId, title: np.name } })
}

function closeAddDialog(): void {
  addTarget.value = null
  addDialogPending.value = null
  addDialogCreating.value = false
}

async function addToPlaylist(playlistId: string): Promise<void> {
  const target = addTarget.value
  if (!target || addDialogPending.value) return
  addDialogPending.value = playlistId
  try {
    const { added, playlist } = await music.addPlaylistItem(playlistId, target.payload)
    if (added) {
      ui.notify('success', '已加入歌单', `${target.label} · ${playlist.name}`)
      closeAddDialog()
    } else {
      ui.notify('info', '这首歌已经在歌单里了', playlist.name)
      closeAddDialog()
    }
  } catch (err) {
    ui.notify('error', '加入歌单失败', err instanceof Error ? err.message : '未知错误')
  } finally {
    addDialogPending.value = null
  }
}

async function createPlaylistAndAdd(): Promise<void> {
  const target = addTarget.value
  const name = addDialogNewName.value.trim()
  if (!target || !name || addDialogCreating.value) return
  addDialogCreating.value = true
  try {
    const created = await music.createPlaylist(name)
    const { playlist } = await music.addPlaylistItem(created.id, target.payload)
    ui.notify('success', '已新建歌单并加入', `${target.label} · ${playlist.name}`)
    closeAddDialog()
  } catch (err) {
    ui.notify('error', '新建歌单失败', err instanceof Error ? err.message : '未知错误')
  } finally {
    addDialogCreating.value = false
  }
}

// ---- 新建 / 编辑歌单弹层

// 用 reactive 而不是 ref(对象)：模板里的 v-model 写的是 dialog.name，
// 嵌套属性必须能触发响应式更新（否则「创建」按钮会一直停在 disabled）。
const playlistDialog = reactive<{
  open: boolean
  mode: 'create' | 'edit'
  id?: string
  name: string
  description: string
  saving: boolean
}>({ open: false, mode: 'create', name: '', description: '', saving: false })

function openCreatePlaylistDialog(): void {
  Object.assign(playlistDialog, {
    open: true,
    mode: 'create',
    id: undefined,
    name: '',
    description: '',
    saving: false,
  })
}

function openEditPlaylistDialog(): void {
  const p = activePlaylist.value
  if (!p) return
  Object.assign(playlistDialog, {
    open: true,
    mode: 'edit',
    id: p.id,
    name: p.name,
    description: p.description,
    saving: false,
  })
}

function closePlaylistDialog(): void {
  playlistDialog.open = false
  playlistDialog.saving = false
}

async function submitPlaylistDialog(): Promise<void> {
  if (!playlistDialog.open || playlistDialog.saving) return
  const name = playlistDialog.name.trim()
  if (!name) {
    ui.notify('error', '歌单名不能为空')
    return
  }
  const mode = playlistDialog.mode
  const id = playlistDialog.id
  playlistDialog.saving = true
  try {
    if (mode === 'create') {
      const created = await music.createPlaylist(name, playlistDialog.description.trim())
      closePlaylistDialog()
      await selectPlaylist(created.id)
      ui.notify('success', '歌单已创建', created.name)
    } else if (id) {
      await music.updatePlaylist(id, { name, description: playlistDialog.description.trim() })
      closePlaylistDialog()
      ui.notify('success', '歌单已更新')
    }
  } catch (err) {
    ui.notify('error', mode === 'create' ? '创建歌单失败' : '保存失败', err instanceof Error ? err.message : '未知错误')
  } finally {
    playlistDialog.saving = false
  }
}

const confirmDeleteId = ref<string | null>(null)
const confirmDeleteName = computed(() => {
  const id = confirmDeleteId.value
  if (!id) return ''
  return music.playlists.find((p) => p.id === id)?.name ?? activePlaylist.value?.name ?? '这个歌单'
})

async function doDeletePlaylist(): Promise<void> {
  const id = confirmDeleteId.value
  if (!id) return
  confirmDeleteId.value = null
  try {
    await music.removePlaylist(id)
    if (view.value === 'playlist') view.value = 'now'
    ui.notify('success', '歌单已删除')
  } catch (err) {
    ui.notify('error', '删除失败', err instanceof Error ? err.message : '未知错误')
  }
}

// ---- 播放条音量（与任务栏/设置共用同一份总音量）

const volumePercent = computed(() => Math.round(soundState.volume * 100))

function onVolumeInput(event: Event): void {
  setVolume(Number((event.target as HTMLInputElement).value) / 100)
}

function switchPickerTab(next: 'files' | 'online'): void {
  if (pickerTab.value === next) return
  pickerTab.value = next
  // 用户自己点过页签，那句"自动打开在线曲库"的说明就不该再挂着
  pickerAutoOnline.value = false
  // 切回文件区就不再需要试听了。留着它在后台接着放，用户会以为全厅在放 —— 试听那只 <audio> 只响在这台设备上
  if (next === 'files') stopPreview()
}

function closePicker(): void {
  stopPreview()
  picking.value = false
}

onMounted(() => {
  music.connectRealtime()
  void syncClock()
  void music.load()
  void music.loadPlaylists()
  // SSE 之外的兜底：断线/半开时房间状态仍然能追上
  music.startPolling()
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pageshow', onWake)
  window.addEventListener('online', onWake)
})

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') onWake()
}

onBeforeUnmount(() => {
  // 关窗口时试听元素会被一起销毁，但它脱离 DOM 后仍会出声 —— 先停
  stopPreview()
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('pageshow', onWake)
  window.removeEventListener('online', onWake)
  music.stopPolling()
  player.dispose()
})

watch(
  () => music.error,
  (err) => {
    if (err) ui.notify('error', '听歌房', err)
  },
)
</script>

<template>
  <div class="music-app">
    <header class="bar">
      <div class="bar-title"><Icon name="audio" :size="18" />听歌房</div>
      <span v-if="!music.connected" class="wl-badge wl-badge--muted">连接断开</span>
      <div class="spacer" />
      <button class="wl-icon-btn" :disabled="music.loading" title="刷新" @click="music.load()">
        <Icon name="refresh" :size="16" :class="{ spin: music.loading }" />
      </button>
      <span
        v-if="members.length > 0"
        class="member-chip"
        :title="`在厅里：${members.map((m) => m.name).join('、')}`"
      >
        <Icon name="users" :size="12" />{{ members.length }} 人在厅
      </span>
      <button
        v-if="inRoom"
        class="wl-btn wl-btn--sm"
        title="离开听歌房（不再跟着同步播放）"
        @click="leaveRoomAction"
      >
        离开
      </button>
    </header>

    <!--
      两个来源入口并列摆在顶栏下面。禁用的原因必须写成看得见的字：
      触屏没有 hover，title 永远弹不出来。
    -->
    <div class="entries">
      <button class="wl-btn wl-btn--primary entries__btn" :disabled="!inRoom" @click="openPicker()">
        <Icon name="plus" :size="14" />
        <span class="entries__text">
          <span class="entries__label">排首歌</span>
          <span class="entries__sub">从文件里挑</span>
        </span>
      </button>
      <button class="wl-btn entries__btn" :disabled="!inRoom" @click="openOnlineView">
        <Icon name="search" :size="14" />
        <span class="entries__text">
          <span class="entries__label">在线曲库</span>
          <span class="entries__sub">搜索哔哩哔哩</span>
        </span>
      </button>
      <p class="entries__hint">
        {{ inRoom ? '排进队列的歌全厅一起听' : '先加入听歌房才能排歌' }}
      </p>
    </div>

    <div class="music-body">
      <!-- 左侧导航：主流音乐盒的三栏结构 -->
      <aside class="side">
        <nav class="side-nav">
          <button
            class="side-item"
            :class="{ 'side-item--active': view === 'now' }"
            @click="navigate('now')"
          >
            <Icon name="audio" :size="15" />
            <span>正在播放</span>
          </button>
          <button
            class="side-item"
            :class="{ 'side-item--active': view === 'search' }"
            @click="navigate('search')"
          >
            <Icon name="search" :size="15" />
            <span>在线曲库</span>
          </button>
          <button
            class="side-item"
            :class="{ 'side-item--active': view === 'queue' }"
            @click="navigate('queue')"
          >
            <Icon name="list" :size="15" />
            <span>播放队列</span>
            <span class="side-count">{{ queue.length }}</span>
          </button>
        </nav>

        <div class="side-head">
          <span>歌单</span>
          <button class="wl-icon-btn side-add" title="新建歌单" @click="openCreatePlaylistDialog">
            <Icon name="plus" :size="14" />
          </button>
        </div>
        <div class="side-playlists">
          <p v-if="music.playlists.length === 0" class="side-empty">还没有歌单</p>
          <button
            v-for="p in music.playlists"
            :key="p.id"
            class="side-playlist"
            :class="{ 'side-playlist--active': view === 'playlist' && music.activePlaylistId === p.id }"
            :title="p.name"
            @click="selectPlaylist(p.id)"
          >
            <span class="side-cover" :style="coverStyle(p.name)"><Icon name="audio" :size="12" /></span>
            <span class="side-pl-main">
              <span class="side-pl-name">{{ p.name }}</span>
              <span class="side-pl-meta">{{ p.itemCount }} 首 · {{ p.creatorName }}</span>
            </span>
          </button>
        </div>
      </aside>

      <main class="main">
        <!-- ============ 正在播放 ============ -->
        <template v-if="view === 'now'">
          <div v-if="!inRoom" class="join-panel">
            <Icon name="audio" :size="30" class="join-icon" />
            <p class="join-title">你还没加入听歌房</p>
            <p class="join-sub">
              <template v-if="nowPlaying">正在放「{{ nowPlaying.name }}」·</template>
              <template v-else>厅里现在没在放歌 ·</template>
              {{ members.length }} 人在厅里
            </p>
            <button class="wl-btn wl-btn--primary" @click="joinRoom">加入听歌房</button>
            <p class="join-note">加入后你的设备会和大家同步播放 —— 每台电脑都是一只音箱</p>
          </div>

          <template v-else>
            <section class="now" :class="{ 'now--idle': !nowPlaying }">
              <template v-if="nowPlaying">
                <div class="hero">
                  <div
                    class="hero-cover"
                    :class="{ 'hero-cover--spin': !nowPlaying.paused }"
                    :style="coverStyle(nowPlaying.name)"
                  >
                    <div class="vinyl"><Icon name="audio" :size="34" /></div>
                  </div>
                  <div class="hero-info">
                    <div class="now-title">
                      <strong class="now-name">{{ nowPlaying.name }}</strong>
                      <span
                        v-if="refSource(nowPlaying) === 'online'"
                        class="tag-online"
                        title="在线曲目：音源来自哔哩哔哩，流经服务端转发，和文件曲目一样全厅同步播放"
                      >
                        在线
                      </span>
                    </div>
                    <span class="now-meta">
                      {{ nowPlaying.startedByName }} 排的 ·
                      <template v-if="nowPlaying.paused">
                        已暂停（{{ nowPlaying.pausedByName ?? '有人' }} 按的）· 停在
                        {{ formatTime(displayProgress) }}
                      </template>
                      <template v-else>
                        已播 {{ formatTime(displayProgress) }} · 全厅同步播放（每台电脑都是一只音箱）
                      </template>
                    </span>
                    <div class="hero-badges">
                      <button
                        v-if="blocked"
                        class="wl-btn wl-btn--sm wl-btn--primary"
                        title="浏览器需要一次点击才允许放声音"
                        @click="unlockAudio"
                      >
                        点一下开始
                      </button>
                      <span
                        v-if="!clockReady"
                        class="sync-chip sync-chip--loose"
                        :title="
                          clockFailed && !wasEverCalibrated()
                            ? '还没和服务端对上时间，暂时不会出声（避免各播各的）'
                            : '和服务端对时失联，正在重试；恢复前不会用错误的基准播放'
                        "
                      >
                        <Icon name="refresh" :size="12" />正在对时…
                      </span>
                      <span
                        v-else
                        class="sync-chip"
                        :class="{ 'sync-chip--loose': syncOffsetMs > 120 }"
                        :title="`本机控制残差：${syncOffsetMs}ms（本机播放位置与本机推算目标的差，不代表两台设备之间的实际差）`"
                      >
                        <Icon name="check" :size="12" />同步 ±{{ syncOffsetMs }}ms
                      </span>
                    </div>
                    <div class="hero-actions">
                      <button
                        class="hero-play"
                        :title="nowPlaying.paused ? '继续播放（所有人）' : '暂停（所有人一起停）'"
                        @click="togglePlay"
                      >
                        <Icon
                          :name="nowPlaying.paused ? 'play' : 'pause'"
                          :size="20"
                          :stroke="nowPlaying.paused ? 2 : 2.6"
                        />
                      </button>
                      <button class="wl-btn" title="所有人切到下一首" @click="skip">
                        <Icon name="skip-next" :size="14" />切歌
                      </button>
                      <button
                        v-if="refSource(nowPlaying) === 'online'"
                        class="wl-btn"
                        title="把这首歌收藏进歌单"
                        @click="openAddNowPlaying"
                      >
                        <Icon name="heart" :size="14" />收藏到歌单
                      </button>
                    </div>
                  </div>
                </div>
                <p v-if="audioError" class="now-warn">
                  <Icon name="alert" :size="13" />{{ audioError }}
                </p>
              </template>
              <div v-else class="now-idle">
                <Icon name="audio" :size="28" />
                <p>现在没有歌 —— 点上面「排首歌」或去「在线曲库」搜一首，队列里的第一首会立刻开播</p>
              </div>
            </section>

            <section class="upnext">
              <div class="section-head">
                <span>接下来播放（{{ queue.length }}）</span>
                <button v-if="queue.length > 0" class="link-btn" @click="navigate('queue')">
                  查看全部
                </button>
              </div>
              <p v-if="queue.length === 0" class="empty empty--soft">队列空空的，排一首吧</p>
              <div v-for="item in queue.slice(0, 4)" :key="item.id" class="qrow">
                <Icon name="audio" :size="14" class="qrow-icon" />
                <span class="qrow-name">{{ item.name }}</span>
                <span v-if="refSource(item) === 'online'" class="tag-online">在线</span>
                <span class="qrow-meta">{{ item.addedByName }}</span>
                <button
                  v-if="item.addedBy === auth.user?.id"
                  class="wl-icon-btn"
                  title="撤下这首歌"
                  @click="removeQueued(item.id)"
                >
                  <Icon name="close" :size="13" />
                </button>
              </div>
            </section>
          </template>
        </template>

        <!-- ============ 播放队列 ============ -->
        <template v-else-if="view === 'queue'">
          <div v-if="!inRoom" class="mini-join">
            <span>你还没加入听歌房 —— 加入后队列里的歌会在你的设备上同步播放</span>
            <button class="wl-btn wl-btn--primary wl-btn--sm" @click="joinRoom">加入听歌房</button>
          </div>
          <div class="section-head">
            <span>播放队列（{{ queue.length }}）</span>
            <span class="section-sub">最多 50 首 · 排进队列的歌全厅一起听</span>
          </div>
          <div class="queue">
            <p v-if="queue.length === 0" class="empty">队列空空的，排一首吧</p>
            <div v-for="item in queue" :key="item.id" class="qrow">
              <Icon name="audio" :size="14" class="qrow-icon" />
              <span class="qrow-name">{{ item.name }}</span>
              <span v-if="refSource(item) === 'online'" class="tag-online" title="在线曲目（哔哩哔哩）">
                在线
              </span>
              <span class="qrow-meta">{{ item.addedByName }}</span>
              <button
                v-if="item.addedBy === auth.user?.id"
                class="wl-icon-btn"
                title="撤下这首歌"
                @click="removeQueued(item.id)"
              >
                <Icon name="close" :size="13" />
              </button>
            </div>
          </div>
        </template>

        <!-- ============ 在线曲库（主视图） ============ -->
        <template v-else-if="view === 'search'">
          <div v-if="!inRoom" class="mini-join">
            <span>你还没加入听歌房 —— 可以搜索和试听，排进队列前需要先加入</span>
            <button class="wl-btn wl-btn--primary wl-btn--sm" @click="joinRoom">加入听歌房</button>
          </div>
          <div class="search-view">
            <div class="section-head">
              <span>在线曲库</span>
              <span class="section-sub">音源来自哔哩哔哩 · 试听只在这台设备响 · 排进队列全厅同步</span>
            </div>
            <form class="online-search" @submit.prevent="searchOnline">
              <input
                v-model="onlineQuery"
                class="wl-input"
                type="search"
                placeholder="歌名 / 视频标题 / UP 主，回车搜索"
                :disabled="onlineLoading"
              />
              <button
                class="wl-btn wl-btn--primary"
                type="submit"
                :disabled="onlineLoading || !onlineQuery.trim()"
              >
                <Icon name="search" :size="13" />搜索
              </button>
            </form>
            <p class="picker-note">
              搜到喜欢的歌可以「加入歌单」收藏起来，也可以「排进队列」全厅一起听。
            </p>

            <p v-if="onlineUnavailableText" class="online-state online-state--warn">
              <Icon name="alert" :size="12" />{{ onlineUnavailableText }}
            </p>
            <p v-else-if="onlineLoading" class="online-state">
              <span class="wl-spinner" />正在搜索…
            </p>
            <p v-else-if="onlineDegradedText" class="online-state online-state--warn">
              <Icon name="info" :size="12" />{{ onlineDegradedText }}
            </p>
            <div v-else-if="!onlineSearched" class="online-empty">
              <Icon name="search" :size="20" />
              <p class="online-empty__title">输入关键词回车搜索</p>
              <p class="online-empty__text">
                搜歌名或 UP 主。试听只在这台设备上响，排进队列全厅一起听，加入歌单以后再听。
              </p>
            </div>
            <p v-else-if="onlineSearched && onlineResults.length === 0" class="online-state">
              没搜到「{{ onlineQuery.trim() }}」，换个关键词试试
            </p>

            <div
              v-for="t in onlineResults"
              :key="t.id"
              class="pick pick--online"
              :class="{ 'pick--active': previewId === t.id, 'pick--locked': !t.playable }"
            >
              <Icon name="audio" :size="14" class="pick-icon" />
              <div class="pick-main">
                <span class="pick-name">{{ t.name }}</span>
                <span class="pick-sub">
                  {{ t.artist }}<template v-if="t.album"> · {{ t.album }}</template>
                  <template v-if="formatDuration(t.durationMs)"> · {{ formatDuration(t.durationMs) }}</template>
                  <template v-if="!t.playable"> · {{ notPlayableText }}</template>
                </span>
              </div>
              <div class="pick-actions">
                <button
                  class="wl-btn wl-btn--sm pick-play"
                  :disabled="!t.playable"
                  :title="t.playable ? '只在这台设备上试听，不动房间' : notPlayableText"
                  @click="togglePreview(t)"
                >
                  {{
                    !t.playable
                      ? '不可试听'
                      : previewId === t.id && (previewing || previewPending)
                        ? previewPending
                          ? '加载中…'
                          : '停止'
                        : '试听'
                  }}
                </button>
                <button
                  class="wl-btn wl-btn--sm pick-queue"
                  :class="{ 'pick-queue--done': onlineEnqueueState[t.id] === 'done' }"
                  :disabled="!t.playable || !!onlineEnqueueState[t.id]"
                  :title="
                    !t.playable
                      ? notPlayableText
                      : onlineEnqueueState[t.id] === 'done'
                        ? '已经在队列里了（再点也不会重复入队）'
                        : '排进听歌房队列 —— 全厅一起同步播放'
                  "
                  @click="enqueueOnline(t)"
                >
                  <Icon v-if="onlineEnqueueState[t.id] === 'done'" name="check" :size="12" />
                  <Icon v-else name="plus" :size="12" />
                  {{
                    onlineEnqueueState[t.id] === 'pending'
                      ? '排队中…'
                      : onlineEnqueueState[t.id] === 'done'
                        ? '已排'
                        : '排进队列'
                  }}
                </button>
                <button
                  class="wl-btn wl-btn--sm pick-add"
                  :disabled="!t.playable"
                  :title="t.playable ? '收藏到歌单，以后再听' : notPlayableText"
                  @click="openAddOnline(t)"
                >
                  <Icon name="heart" :size="12" />加入歌单
                </button>
              </div>
            </div>

            <p v-if="previewError" class="online-state online-state--warn">
              <Icon name="alert" :size="12" />{{ previewError }}
            </p>
          </div>
        </template>

        <!-- ============ 歌单详情 ============ -->
        <template v-else-if="view === 'playlist'">
          <div v-if="!activePlaylist" class="loading-block"><span class="wl-spinner" />正在加载歌单…</div>
          <div v-else class="playlist-view">
            <header class="pl-head">
              <div class="pl-cover" :style="coverStyle(activePlaylist.name)">
                <Icon name="audio" :size="36" />
              </div>
              <div class="pl-info">
                <div class="pl-kicker">歌单</div>
                <h2 class="pl-name">{{ activePlaylist.name }}</h2>
                <p v-if="activePlaylist.description" class="pl-desc">{{ activePlaylist.description }}</p>
                <p class="pl-meta">
                  {{ activePlaylist.creatorName }} 创建 · {{ activePlaylist.items.length }} 首 · 成员共建
                </p>
                <div class="pl-actions">
                  <button
                    class="wl-btn wl-btn--primary"
                    :disabled="!inRoom || activePlaylist.items.length === 0 || playlistEnqueuing"
                    :title="inRoom ? '整单排进队列（全厅同步）' : '先加入听歌房才能排歌'"
                    @click="playAllPlaylist"
                  >
                    <Icon name="play" :size="13" />{{ playlistEnqueuing ? '排队中…' : '播放全部' }}
                  </button>
                  <button class="wl-btn" @click="navigate('search')">
                    <Icon name="search" :size="13" />去在线曲库加歌
                  </button>
                  <template v-if="canEditPlaylist">
                    <button class="wl-btn" @click="openEditPlaylistDialog">
                      <Icon name="rename" :size="13" />编辑
                    </button>
                    <button
                      class="wl-btn wl-btn--danger"
                      @click="confirmDeleteId = activePlaylist.id"
                    >
                      <Icon name="trash" :size="13" />删除歌单
                    </button>
                  </template>
                </div>
                <p v-if="!inRoom" class="pl-hint">
                  先加入听歌房才能把歌单排进队列；浏览和收藏不受影响
                </p>
              </div>
            </header>

            <div class="pl-list">
              <p v-if="activePlaylist.items.length === 0" class="empty">
                歌单里还没有歌 —— 去「在线曲库」搜一首，点「加入歌单」就能收藏到这里
              </p>
              <div v-for="(item, idx) in activePlaylist.items" :key="item.id" class="pl-row">
                <span class="pl-idx">{{ idx + 1 }}</span>
                <span class="pl-row-cover" :style="coverStyle(item.title)">
                  <Icon name="audio" :size="12" />
                </span>
                <div class="pick-main">
                  <span class="pl-row-title">
                    {{ item.title }}
                    <span v-if="item.source === 'online'" class="tag-online">在线</span>
                  </span>
                  <span class="pick-sub">
                    <template v-if="item.artist">{{ item.artist }}</template>
                    <template v-if="item.album"> · {{ item.album }}</template>
                    <template v-if="formatDuration(item.durationMs)"> · {{ formatDuration(item.durationMs) }}</template>
                    <template v-if="!item.artist && !item.album && !formatDuration(item.durationMs)">
                      文件区音频
                    </template>
                    · {{ item.addedByName }} 加入
                  </span>
                </div>
                <div class="pick-actions">
                  <button
                    class="wl-btn wl-btn--sm"
                    :disabled="!inRoom || enqueueingItemId === item.id"
                    :title="inRoom ? '排进队列（全厅同步）' : '先加入听歌房才能排歌'"
                    @click="enqueuePlaylistItem(item)"
                  >
                    <Icon name="plus" :size="12" />{{ enqueueingItemId === item.id ? '排队中…' : '排进队列' }}
                  </button>
                  <button
                    v-if="canRemovePlaylistItem(item)"
                    class="wl-icon-btn"
                    title="移出歌单"
                    @click="removeItemFromPlaylist(item)"
                  >
                    <Icon name="close" :size="13" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </template>
      </main>
    </div>

    <!-- ============ 底部播放条（主流音乐盒的常驻控制栏） ============ -->
    <footer v-if="inRoom" class="playbar">
      <div class="pb-track">
        <div
          class="pb-cover"
          :class="{ 'pb-cover--playing': nowPlaying && !nowPlaying.paused }"
          :style="coverStyle(nowPlaying?.name ?? '听歌房')"
        >
          <Icon name="audio" :size="18" />
        </div>
        <div class="pb-text">
          <span class="pb-name">{{ nowPlaying ? nowPlaying.name : '现在没有歌' }}</span>
          <span class="pb-meta">
            <template v-if="nowPlaying">
              {{
                nowPlaying.paused
                  ? `已暂停 · ${nowPlaying.pausedByName ?? '有人'} 按的`
                  : `${nowPlaying.startedByName} 排的 · 全厅同步`
              }}
            </template>
            <template v-else>排一首歌，队列头会立刻开播</template>
          </span>
        </div>
      </div>

      <div class="pb-center">
        <div class="pb-controls">
          <button
            class="pb-play"
            :disabled="!nowPlaying"
            :title="
              nowPlaying
                ? nowPlaying.paused
                  ? '继续播放（所有人）'
                  : '暂停（所有人一起停）'
                : '现在没有歌'
            "
            @click="togglePlay"
          >
            <Icon
              :name="nowPlaying?.paused ? 'play' : 'pause'"
              :size="18"
              :stroke="nowPlaying?.paused ? 2 : 2.6"
            />
          </button>
          <button
            class="wl-icon-btn"
            :disabled="!nowPlaying"
            title="所有人切到下一首"
            @click="skip"
          >
            <Icon name="skip-next" :size="16" />
          </button>
        </div>
        <div class="pb-progress">
          <span class="now-time">{{ formatTime(progressSec) }}</span>
          <div
            ref="progressTrack"
            class="now-progress"
            :class="{
              'now-progress--dragging': dragging,
              'now-progress--disabled': !canSeek,
            }"
            role="slider"
            :tabindex="canSeek ? 0 : -1"
            aria-label="播放进度"
            :aria-valuemin="0"
            :aria-valuemax="Math.round(durationSec)"
            :aria-valuenow="Math.round(progressSec)"
            :aria-valuetext="`${formatTime(progressSec)} / ${durationLabel}`"
            :aria-disabled="!canSeek"
            @pointerdown="onSeekDown"
            @pointermove="onSeekMove"
            @pointerup="onSeekUp"
            @pointercancel="onSeekCancel"
            @keydown="onSeekKey"
          >
            <div class="now-progress-fill" :style="{ width: `${progressPct}%` }" />
            <div class="now-progress-thumb" :style="{ left: `${progressPct}%` }" />
          </div>
          <span class="now-time now-time--total">{{ durationLabel }}</span>
        </div>
      </div>

      <div class="pb-right">
        <span v-if="nowPlaying && !clockReady" class="sync-chip sync-chip--loose" title="正在和服务端对时">
          <Icon name="refresh" :size="12" />对时中
        </span>
        <button
          class="wl-icon-btn"
          :title="soundState.muted ? '取消静音' : '静音'"
          @click="setMuted(!soundState.muted)"
        >
          <Icon :name="soundState.muted || soundState.volume <= 0 ? 'volume-off' : 'volume'" :size="16" />
        </button>
        <input
          class="pb-volume"
          type="range"
          min="0"
          max="100"
          :value="volumePercent"
          :disabled="soundState.muted"
          aria-label="音量"
          @input="onVolumeInput"
        />
      </div>

      <audio
        ref="audioEl"
        :key="playingNodeId ?? 'none'"
        :src="playingNodeId ? trackUrl(playingNodeId) : undefined"
        preload="auto"
        @loadedmetadata="onLoadedMetadata"
        @durationchange="onDurationChange"
        @ended="onEnded"
        @error="onAudioError"
        @playing="audioError = null"
      />
    </footer>

    <!-- 试听用的独立 <audio>：只在真的点了试听时挂载 -->
    <audio
      v-if="previewId"
      ref="previewEl"
      :src="trackUrl(previewId)"
      preload="none"
      @playing="previewing = true"
      @pause="previewing = false"
      @ended="onPreviewEnded"
      @error="onPreviewError"
    />

    <!-- ============ 选歌弹层：排歌（进队列） / 在线曲库 ============ -->
    <div v-if="picking" class="mask" @click.self="closePicker">
      <div class="picker">
        <header class="picker-bar">
          <strong>{{ pickerTab === 'files' ? '从文件里挑一首' : '在线曲库' }}</strong>
          <div class="spacer" />
          <button class="wl-icon-btn" title="关闭" @click="closePicker">
            <Icon name="close" :size="15" />
          </button>
        </header>

        <div class="picker-tabs">
          <button
            class="ptab"
            :class="{ 'ptab--active': pickerTab === 'files' }"
            @click="switchPickerTab('files')"
          >
            从文件里挑
          </button>
          <button
            class="ptab"
            :class="{ 'ptab--active': pickerTab === 'online' }"
            @click="switchPickerTab('online')"
          >
            在线曲库
          </button>
        </div>

        <div v-if="pickerTab === 'files'" class="picker-list">
          <p class="picker-note">
            排进听歌房 = 这首歌会共享给全厅收听（私人目录里的也行，撤下就不再共享）
          </p>
          <p v-if="music.tracks.length === 0" class="empty">文件区里还没有你能访问的音频文件</p>
          <div v-for="t in music.tracks" :key="t.id" class="pick pick--file">
            <Icon name="audio" :size="14" class="pick-icon" />
            <button class="pick-main-btn" :title="`排进队列：${t.name}`" @click="enqueue(t.id)">
              <span class="pick-name">{{ t.name }}</span>
              <span class="pick-sub">{{ t.ownerName }}</span>
            </button>
            <button class="wl-btn wl-btn--sm pick-add" title="收藏到歌单" @click="openAddFile(t)">
              <Icon name="heart" :size="12" />歌单
            </button>
          </div>
        </div>

        <div v-else class="picker-list">
          <form class="online-search" @submit.prevent="searchOnline">
            <input
              v-model="onlineQuery"
              class="wl-input"
              type="search"
              placeholder="视频标题 / UP 主，回车搜索"
              :disabled="onlineLoading"
            />
            <button class="wl-btn" type="submit" :disabled="onlineLoading || !onlineQuery.trim()">
              <Icon name="search" :size="13" />搜索
            </button>
          </form>

          <p class="picker-note">
            <Icon name="volume" :size="11" />
            音源来自哔哩哔哩。点「排进队列」= 和文件曲目一样进厅里的队列，全厅同步播放；
            点「试听」只在这台设备上响，不动房间；点「加入歌单」收藏起来以后再听。
          </p>

          <div
            v-if="pickerAutoOnline && !onlineSearched && !onlineUnavailableText"
            class="online-empty"
          >
            <Icon name="search" :size="20" />
            <p class="online-empty__title">你的文件区里没有可排的音频，先在这儿搜</p>
            <p class="online-empty__text">
              在上面输入歌名 / UP 主，回车搜索 —— 结果来自哔哩哔哩。
              点「排进队列」全厅一起听，点「试听」只在这台设备上响，点「加入歌单」收藏起来。
            </p>
          </div>

          <p v-if="onlineUnavailableText" class="online-state online-state--warn">
            <Icon name="alert" :size="12" />{{ onlineUnavailableText }}
          </p>
          <p v-else-if="onlineLoading" class="online-state">
            <span class="wl-spinner" />正在搜索…
          </p>
          <p v-else-if="onlineDegradedText" class="online-state online-state--warn">
            <Icon name="info" :size="12" />{{ onlineDegradedText }}
          </p>
          <div v-else-if="!onlineSearched && !pickerAutoOnline" class="online-empty">
            <Icon name="search" :size="20" />
            <p class="online-empty__title">输入关键词回车搜索</p>
            <p class="online-empty__text">
              搜歌名或 UP 主。点「排进队列」全厅一起听，点「试听」只在这台设备上响，点「加入歌单」收藏起来。
            </p>
          </div>
          <p v-else-if="onlineSearched && onlineResults.length === 0" class="online-state">
            没搜到「{{ onlineQuery.trim() }}」，换个关键词，或者回「从文件里挑」排一首
          </p>

          <div
            v-for="t in onlineResults"
            :key="t.id"
            class="pick pick--online"
            :class="{ 'pick--active': previewId === t.id, 'pick--locked': !t.playable }"
          >
            <Icon name="audio" :size="14" class="pick-icon" />
            <div class="pick-main">
              <span class="pick-name">{{ t.name }}</span>
              <span class="pick-sub">
                {{ t.artist }}<template v-if="t.album"> · {{ t.album }}</template>
                <template v-if="formatDuration(t.durationMs)"> · {{ formatDuration(t.durationMs) }}</template>
                <template v-if="!t.playable"> · {{ notPlayableText }}</template>
              </span>
            </div>
            <div class="pick-actions">
              <button
                class="wl-btn wl-btn--sm pick-play"
                :disabled="!t.playable"
                :title="t.playable ? '只在这台设备上试听，不动房间' : notPlayableText"
                @click="togglePreview(t)"
              >
                {{
                  !t.playable
                    ? '不可试听'
                    : previewId === t.id && (previewing || previewPending)
                      ? previewPending
                        ? '加载中…'
                        : '停止'
                      : '试听'
                }}
              </button>
              <button
                class="wl-btn wl-btn--sm pick-queue"
                :class="{ 'pick-queue--done': onlineEnqueueState[t.id] === 'done' }"
                :disabled="!t.playable || !!onlineEnqueueState[t.id]"
                :title="
                  !t.playable
                    ? notPlayableText
                    : onlineEnqueueState[t.id] === 'done'
                      ? '已经在队列里了（再点也不会重复入队）'
                      : '排进听歌房队列 —— 全厅一起同步播放'
                "
                @click="enqueueOnline(t)"
              >
                <Icon v-if="onlineEnqueueState[t.id] === 'done'" name="check" :size="12" />
                <Icon v-else name="plus" :size="12" />
                {{
                  onlineEnqueueState[t.id] === 'pending'
                    ? '排队中…'
                    : onlineEnqueueState[t.id] === 'done'
                      ? '已排'
                      : '排进队列'
                }}
              </button>
              <button
                class="wl-btn wl-btn--sm pick-add"
                :disabled="!t.playable"
                :title="t.playable ? '收藏到歌单，以后再听' : notPlayableText"
                @click="openAddOnline(t)"
              >
                <Icon name="heart" :size="12" />加入歌单
              </button>
            </div>
          </div>

          <p v-if="previewError" class="online-state online-state--warn">
            <Icon name="alert" :size="12" />{{ previewError }}
          </p>
        </div>
      </div>
    </div>

    <!-- ============ 加入歌单弹层 ============ -->
    <div v-if="addTarget" class="mask" @click.self="closeAddDialog">
      <div class="picker add-dialog">
        <header class="picker-bar">
          <strong>加入歌单</strong>
          <div class="spacer" />
          <button class="wl-icon-btn" title="关闭" @click="closeAddDialog">
            <Icon name="close" :size="15" />
          </button>
        </header>
        <div class="picker-list">
          <p class="picker-note">把「{{ addTarget.label }}」加到哪个歌单？</p>
          <p v-if="music.playlists.length === 0" class="empty empty--soft">
            还没有歌单 —— 在下面起个名字，新建并加入
          </p>
          <button
            v-for="p in music.playlists"
            :key="p.id"
            class="pick add-pl-row"
            :disabled="addDialogPending !== null"
            @click="addToPlaylist(p.id)"
          >
            <span class="side-cover" :style="coverStyle(p.name)"><Icon name="audio" :size="12" /></span>
            <span class="pick-main">
              <span class="pick-name">{{ p.name }}</span>
              <span class="pick-sub">{{ p.itemCount }} 首 · {{ p.creatorName }}</span>
            </span>
            <span v-if="addDialogPending === p.id" class="wl-spinner" />
            <Icon v-else name="plus" :size="14" />
          </button>
          <form class="add-new" @submit.prevent="createPlaylistAndAdd">
            <input
              v-model="addDialogNewName"
              class="wl-input"
              placeholder="新建歌单并加入，名字…"
              maxlength="60"
              :disabled="addDialogCreating"
            />
            <button
              class="wl-btn wl-btn--primary"
              type="submit"
              :disabled="addDialogCreating || !addDialogNewName.trim()"
            >
              <Icon name="plus" :size="12" />{{ addDialogCreating ? '创建中…' : '新建并加入' }}
            </button>
          </form>
        </div>
      </div>
    </div>

    <!-- ============ 新建 / 编辑歌单弹层 ============ -->
    <div v-if="playlistDialog.open" class="mask" @click.self="closePlaylistDialog">
      <div class="picker pl-dialog">
        <header class="picker-bar">
          <strong>{{ playlistDialog.mode === 'create' ? '新建歌单' : '编辑歌单' }}</strong>
          <div class="spacer" />
          <button class="wl-icon-btn" title="关闭" @click="closePlaylistDialog">
            <Icon name="close" :size="15" />
          </button>
        </header>
        <form class="pl-form" @submit.prevent="submitPlaylistDialog">
          <label class="wl-label">歌单名</label>
          <input
            v-model="playlistDialog.name"
            class="wl-input"
            maxlength="60"
            placeholder="例如：通勤路上"
            autofocus
          />
          <label class="wl-label">简介（可选）</label>
          <input
            v-model="playlistDialog.description"
            class="wl-input"
            maxlength="200"
            placeholder="一句话说明这个歌单"
          />
          <div class="pl-form-actions">
            <button type="button" class="wl-btn" @click="closePlaylistDialog">取消</button>
            <button
              type="submit"
              class="wl-btn wl-btn--primary"
              :disabled="playlistDialog.saving || !playlistDialog.name.trim()"
            >
              {{
                playlistDialog.saving
                  ? '保存中…'
                  : playlistDialog.mode === 'create'
                    ? '创建'
                    : '保存'
              }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <ConfirmDialog
      v-if="confirmDeleteId"
      title="删除歌单"
      :message="`确定删除歌单「${confirmDeleteName}」吗？歌单里的曲目会一并移除，但不影响正在播放的队列。`"
      confirm-text="删除"
      danger
      @confirm="doDeletePlaylist"
      @cancel="confirmDeleteId = null"
    />
  </div>
</template>

<style scoped>
.music-app {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.music-app audio {
  display: none;
}

.bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 44px;
  min-width: 0;
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--line-hair);
  flex: none;
}

.bar-title {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.spacer {
  flex: 1;
}

/* ---------------- 排歌入口 */

.entries {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--line-hair);
  background: var(--surface-2);
}

.entries__btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 1 auto;
  min-width: 0;
}

.entries__text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.2;
  min-width: 0;
}

.entries__label {
  font-size: 12.5px;
  font-weight: 600;
}

.entries__sub {
  font-size: 10.5px;
  font-weight: 400;
  color: var(--text-tertiary);
}

.entries__hint {
  flex: 1 1 100%;
  min-width: 0;
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-tertiary);
}

/* ---------------- 主体两栏 */

.music-body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
}

.side {
  flex: none;
  width: 178px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--line-hair);
  background: var(--surface-2);
  overflow: hidden;
}

.side-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-2);
  flex: none;
}

.side-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
  padding: 7px 9px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.side-item:hover {
  background: var(--hover);
  color: var(--text);
}

.side-item--active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.side-item span:not(.side-count) {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.side-count {
  flex: none;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
}

.side-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-2) 2px var(--space-3);
  margin-top: var(--space-1);
  border-top: 1px solid var(--line-hair);
  font-size: 11px;
  font-weight: 600;
  color: var(--text-tertiary);
}

.side-add {
  width: 26px;
  height: 26px;
}

.side-playlists {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px var(--space-2) var(--space-2);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.side-empty {
  margin: var(--space-2) 4px;
  font-size: 11px;
  color: var(--text-tertiary);
}

.side-playlist {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
  padding: 5px 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.side-playlist:hover {
  background: var(--hover);
}

.side-playlist--active {
  background: var(--accent-soft);
}

.side-cover,
.pl-row-cover,
.side-playlist .side-cover {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  color: #fff;
  background: linear-gradient(145deg, var(--cover-a, #4b7bd8), var(--cover-b, #2c3f6e));
}

.side-pl-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.25;
}

.side-pl-name {
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.side-pl-meta {
  font-size: 10px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  background: var(--surface-1);
}

.main > template,
.main > section,
.main > div {
  min-width: 0;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  flex-wrap: wrap;
  padding: var(--space-3) var(--space-4) var(--space-2);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.section-sub {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-tertiary);
}

.link-btn {
  border: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
  padding: 0;
}

.link-btn:hover {
  text-decoration: underline;
}

/* ---------------- 未加入 */

.join-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-5) var(--space-4);
  text-align: center;
}

.join-icon {
  color: var(--text-tertiary);
}

.join-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.join-sub {
  margin: 0;
  font-size: 12px;
  color: var(--text-tertiary);
}

.join-note {
  margin: 0;
  font-size: 11px;
  color: var(--text-tertiary);
}

.mini-join {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex-wrap: wrap;
  margin: var(--space-3) var(--space-4) 0;
  padding: 8px 10px;
  border-radius: var(--radius);
  background: var(--accent-soft);
  color: var(--text-secondary);
  font-size: 12px;
}

.member-chip,
.sync-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 11px;
  color: var(--text-secondary);
  background: var(--surface-2);
}

.sync-chip {
  font-family: var(--font-mono);
  color: var(--text-tertiary);
}

.sync-chip--loose {
  color: var(--warning);
  background: var(--warning-soft);
}

/* ---------------- 正在播放（英雄卡） */

.now {
  padding: var(--space-4);
}

.now--idle {
  padding: var(--space-4);
}

.hero {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-width: 0;
}

.hero-cover {
  flex: none;
  width: 118px;
  height: 118px;
  border-radius: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgb(255 255 255 / 0.9);
  background: linear-gradient(145deg, var(--cover-a, #4b7bd8), var(--cover-b, #2c3f6e));
  box-shadow: var(--shadow-card);
  position: relative;
  overflow: hidden;
}

.vinyl {
  width: 76px;
  height: 76px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(circle at 50% 50%, rgb(255 255 255 / 0.35) 0 10%, rgb(0 0 0 / 0.22) 11% 18%, transparent 19%),
    repeating-radial-gradient(circle at 50% 50%, rgb(255 255 255 / 0.14) 0 2px, transparent 2px 5px);
  border: 1px solid rgb(255 255 255 / 0.25);
}

.hero-cover--spin .vinyl {
  animation: disc-spin 14s linear infinite;
}

@keyframes disc-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .hero-cover--spin .vinyl {
    animation: none;
  }
}

.hero-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.now-title {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.now-name {
  font-size: 17px;
  line-height: 1.3;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag-online {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  border-radius: 999px;
  border: 1px solid var(--line-hair);
  background: var(--surface-2);
  color: var(--text-secondary);
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
}

.now-meta {
  font-size: 11px;
  color: var(--text-tertiary);
  line-height: 1.5;
}

.hero-badges {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex-wrap: wrap;
}

.hero-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  margin-top: 2px;
}

.hero-play,
.pb-play {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-text);
  cursor: pointer;
  box-shadow: 0 2px 8px color-mix(in srgb, var(--accent) 35%, transparent);
  transition:
    background var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease-out);
}

.hero-play:hover,
.pb-play:hover:not(:disabled) {
  background: var(--accent-hover);
  transform: scale(1.04);
}

.hero-play:disabled,
.pb-play:disabled {
  background: var(--surface-3);
  color: var(--text-disabled);
  box-shadow: none;
  cursor: not-allowed;
  transform: none;
}

.now-warn {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 10px 0 0;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12px;
}

.now-idle {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  color: var(--text-tertiary);
  font-size: 13px;
}

.now-idle p {
  margin: 0;
}

.upnext {
  padding-bottom: var(--space-3);
}

.empty {
  margin: auto;
  padding: var(--space-3) var(--space-4);
  text-align: center;
  color: var(--text-tertiary);
  font-size: 13px;
}

.empty--soft {
  margin: 0;
  padding: var(--space-2) 0;
  text-align: left;
}

/* ---------------- 队列行 */

.queue {
  padding: 0 var(--space-3) var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-height: 120px;
}

.qrow {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 6px 8px;
  border-radius: 8px;
  min-width: 0;
}

.qrow:hover {
  background: var(--surface-2);
}

.qrow-icon {
  color: var(--text-tertiary);
  flex: none;
}

.qrow-name {
  font-size: 13px;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qrow-meta {
  font-size: 11px;
  color: var(--text-tertiary);
  flex: none;
}

/* ---------------- 在线搜索 / 选歌列表 */

.search-view,
.playlist-view {
  padding-bottom: var(--space-4);
  min-width: 0;
}

.search-view {
  padding-left: var(--space-4);
  padding-right: var(--space-4);
}

.search-view .section-head {
  padding-left: 0;
  padding-right: 0;
}

.online-search {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
  min-width: 0;
}

.online-search .wl-input {
  flex: 1;
  min-width: 0;
}

.online-search .wl-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.picker-note {
  margin: 0 0 8px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-tertiary);
}

.online-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-4) var(--space-3);
  text-align: center;
  color: var(--text-tertiary);
}

.online-empty__title {
  margin: var(--space-1) 0 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.online-empty__text {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-tertiary);
}

.online-state {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: var(--space-1) 0;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-tertiary);
  background: var(--surface-2);
}

.online-state--warn {
  color: var(--warning);
  background: var(--warning-soft);
}

.pick {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 8px 10px;
  border: 1px solid var(--line-hair);
  border-radius: 8px;
  background: var(--surface-2);
  text-align: left;
  min-width: 0;
}

.pick--online {
  cursor: default;
  margin-bottom: var(--space-1);
}

.pick--online:hover {
  border-color: var(--border);
}

.pick--active {
  border-color: var(--accent);
}

.pick--locked {
  opacity: 0.7;
}

.pick-icon {
  color: var(--text-tertiary);
  flex: none;
}

.pick-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
  text-align: left;
}

.pick-name {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pick-sub {
  font-size: 11px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pick-main-btn {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.pick-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.pick-add {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.pick-queue--done {
  color: var(--text-secondary);
}

/* ---------------- 歌单详情 */

.pl-head {
  display: flex;
  align-items: flex-end;
  gap: var(--space-4);
  padding: var(--space-4);
  border-bottom: 1px solid var(--line-hair);
  min-width: 0;
}

.pl-cover {
  flex: none;
  width: 104px;
  height: 104px;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgb(255 255 255 / 0.9);
  background: linear-gradient(145deg, var(--cover-a, #4b7bd8), var(--cover-b, #2c3f6e));
  box-shadow: var(--shadow-card);
}

.pl-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pl-kicker {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--text-tertiary);
  text-transform: uppercase;
}

.pl-name {
  margin: 0;
  font-size: 19px;
  line-height: 1.3;
  word-break: break-word;
}

.pl-desc {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.pl-meta,
.pl-hint {
  margin: 0;
  font-size: 11px;
  color: var(--text-tertiary);
}

.pl-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  margin-top: 4px;
}

.pl-actions .wl-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.pl-list {
  padding: var(--space-2) var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.pl-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 6px 8px;
  border-radius: 8px;
  min-width: 0;
}

.pl-row:hover {
  background: var(--surface-2);
}

.pl-idx {
  flex: none;
  width: 22px;
  text-align: right;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
}

.pl-row-cover {
  width: 28px;
  height: 28px;
  border-radius: 7px;
}

.pl-row-title {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 13px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.loading-block {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-4);
  color: var(--text-tertiary);
  font-size: 12px;
}

/* ---------------- 底部播放条 */

.playbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 8px var(--space-3);
  border-top: 1px solid var(--line-hair);
  background: var(--surface-2);
  min-width: 0;
}

.pb-track {
  flex: 0 1 190px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.pb-cover {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgb(255 255 255 / 0.9);
  background: linear-gradient(145deg, var(--cover-a, #4b7bd8), var(--cover-b, #2c3f6e));
}

.pb-cover--playing {
  animation: cover-pulse 2.4s ease-in-out infinite;
}

@keyframes cover-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 0%, transparent);
  }
  50% {
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 28%, transparent);
  }
}

@media (prefers-reduced-motion: reduce) {
  .pb-cover--playing {
    animation: none;
  }
}

.pb-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.3;
}

.pb-name {
  font-size: 12.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pb-meta {
  font-size: 10.5px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pb-center {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pb-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
}

.pb-play {
  width: 32px;
  height: 32px;
}

.pb-progress {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.now-time {
  flex: none;
  min-width: 34px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
  text-align: center;
}

.now-time--total {
  text-align: right;
}

.now-progress {
  position: relative;
  flex: 1;
  min-width: 40px;
  height: 16px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
  outline: none;
}

.now-progress::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 4px;
  border-radius: 2px;
  background: var(--surface-3);
}

.now-progress-fill {
  position: absolute;
  left: 0;
  height: 4px;
  border-radius: 2px;
  background: var(--accent);
  opacity: 0.8;
  pointer-events: none;
  max-width: 100%;
}

.now-progress-thumb {
  position: absolute;
  width: 11px;
  height: 11px;
  margin-left: -5.5px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 2px var(--surface-1);
  opacity: 0;
  transition: opacity 0.15s ease;
  pointer-events: none;
}

.now-progress:hover .now-progress-thumb,
.now-progress:focus-visible .now-progress-thumb,
.now-progress--dragging .now-progress-thumb {
  opacity: 1;
}

.now-progress:focus-visible::before {
  box-shadow: 0 0 0 2px var(--accent-line);
}

.now-progress--dragging {
  cursor: grabbing;
}

.now-progress--disabled {
  cursor: default;
}

.now-progress--disabled .now-progress-thumb {
  display: none;
}

.pb-right {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
}

.pb-right .wl-icon-btn {
  width: 28px;
  height: 28px;
}

.pb-volume {
  width: 72px;
  height: 4px;
  accent-color: var(--accent);
  cursor: pointer;
}

.pb-volume:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* ---------------- 弹层 */

.mask {
  position: absolute;
  inset: 0;
  background: rgb(0 0 0 / 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-3);
  z-index: 10;
}

.picker {
  width: min(520px, 100%);
  max-width: 100%;
  max-height: 82%;
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: var(--shadow-popup);
}

.picker-bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3);
  border-bottom: 1px solid var(--line-hair);
  font-size: 13px;
  flex: none;
}

.picker-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.picker-tabs {
  flex: none;
  display: flex;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-2) 0;
}

.ptab {
  padding: 5px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--text-tertiary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.ptab:hover {
  background: var(--surface-2);
}

.ptab--active {
  background: var(--surface-2);
  border-color: var(--border);
  color: var(--text);
  font-weight: 600;
}

/* 加入歌单弹层 */

.add-pl-row {
  width: 100%;
  border: 1px solid var(--line-hair);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}

.add-pl-row:hover:not(:disabled) {
  border-color: var(--accent);
}

.add-pl-row:disabled {
  opacity: 0.65;
  cursor: default;
}

.add-new {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding-top: var(--space-2);
  margin-top: var(--space-1);
  border-top: 1px solid var(--line-hair);
}

.add-new .wl-input {
  flex: 1;
  min-width: 0;
}

.add-new .wl-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* 新建/编辑歌单表单 */

.pl-form {
  padding: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pl-form .wl-label {
  margin-top: var(--space-2);
}

.pl-form .wl-label:first-child {
  margin-top: 0;
}

.pl-form-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

/* ---------------- 窄屏 */

@media (max-width: 620px) {
  .music-body {
    flex-direction: column;
  }

  .side {
    width: 100%;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 6px 8px;
    border-right: 0;
    border-bottom: 1px solid var(--line-hair);
    overflow: visible;
  }

  .side-nav {
    flex-direction: row;
    flex-wrap: wrap;
    padding: 0;
    gap: 4px;
  }

  .side-item {
    width: auto;
    padding: 5px 8px;
  }

  .side-head {
    border-top: 0;
    padding: 0 0 0 4px;
    margin-top: 0;
    gap: 2px;
  }

  .side-head > span {
    display: none;
  }

  .side-playlists {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 4px;
    padding: 0;
    overflow: visible;
    flex: 1 1 100%;
  }

  .side-playlist {
    width: auto;
    max-width: 100%;
    padding: 4px 8px;
    background: var(--surface-1);
    border: 1px solid var(--line-hair);
  }

  .side-pl-meta {
    display: none;
  }

  .hero {
    gap: var(--space-3);
  }

  .hero-cover {
    width: 78px;
    height: 78px;
    border-radius: 12px;
  }

  .vinyl {
    width: 54px;
    height: 54px;
  }

  .pl-head {
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-3);
  }

  .pl-cover {
    width: 72px;
    height: 72px;
    border-radius: 12px;
  }

  .playbar {
    flex-wrap: wrap;
    gap: var(--space-2);
    padding: 6px var(--space-2);
  }

  .pb-track {
    flex: 1 1 0;
  }

  .pb-center {
    order: 3;
    flex: 1 1 100%;
  }

  .pb-right {
    display: none;
  }
}

@media (max-width: 390px) {
  .entries {
    gap: var(--space-1);
  }

  .entries__btn {
    flex: 1 1 100%;
    justify-content: flex-start;
  }

  .pick--online,
  .pl-row {
    flex-wrap: wrap;
  }

  .pick--online .pick-actions,
  .pl-row .pick-actions {
    flex: 1 1 100%;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
  }

  .pick-actions .wl-btn {
    padding: 0 var(--space-2);
  }

  .search-view {
    padding-left: var(--space-3);
    padding-right: var(--space-3);
  }

  .pl-actions .wl-btn {
    flex: 1 1 auto;
  }
}

/* ---------------- 320px 小屏与横屏矮窗口补充 */

@media (max-width: 390px) {
  .bar {
    gap: var(--space-1);
    padding: 0 10px;
  }

  .bar-title {
    gap: 4px;
    font-size: 12.5px;
  }

  .entries {
    padding: 6px 10px;
  }

  .online-search {
    flex-wrap: wrap;
  }

  .online-search .wl-input {
    flex: 1 1 140px;
  }

  .add-new .wl-input {
    flex: 1 1 140px;
  }

  .playbar {
    gap: 4px;
    padding: 4px 8px;
  }

  .now {
    padding: var(--space-3);
  }
}

@media (pointer: coarse), (max-width: 620px) {
  .side-item,
  .side-playlist,
  .ptab {
    min-height: 36px;
  }

  .pick-actions .wl-btn {
    min-height: 34px;
  }
}

@media (max-height: 500px) {
  .bar {
    height: 38px;
  }

  .entries {
    gap: 4px;
    padding: 4px var(--space-2);
  }

  .entries__sub {
    display: none;
  }

  .now,
  .now--idle {
    padding: var(--space-3);
  }

  .hero {
    gap: var(--space-3);
  }

  .hero-cover {
    width: 84px;
    height: 84px;
    border-radius: 12px;
  }

  .vinyl {
    width: 58px;
    height: 58px;
  }

  .playbar {
    gap: 4px;
    padding: 4px var(--space-2);
  }

  .pb-cover {
    width: 34px;
    height: 34px;
  }

  .pb-center {
    gap: 2px;
  }

  .mask {
    padding: 8px;
  }

  .picker {
    max-height: 94%;
  }

  .section-head {
    padding-top: var(--space-2);
    padding-bottom: var(--space-1);
  }
}
</style>
