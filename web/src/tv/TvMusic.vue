<!--
  TV 端听歌房：10-foot UI + 遥控器操作。

  复用与桌面版完全相同的同步引擎（music-clock 对时 + SyncedPlayer 漂移校正 +
  useMusic store 的 SSE/轮询/队列），只是把交互换成方向键空间导航（spatial.ts）、
  OK/返回/媒体键（useTvKeys.ts + 壳子注入的 __wlTvKey）。

  针对电视做的几件事：
  - 遥控器选歌：在线曲库/歌单/队列/文件全部是大行列表，OK 排进队列、队列行
    "再按一次撤下"防误触；搜索框聚焦按 OK 唤起系统输入法；
  - 播放体验：下一首预加载（隐藏 <audio preload=auto>，在线曲目顺便让服务端
    把整首落盘缓存）、缓冲提示、出错自动重试 2 次、音频解锁遮罩、音量记忆；
  - 离开/掉出厅立即停声并松开元素（与桌面版同一条踩过的线）。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'
import type { MusicPlaylistItem, MusicQueueItem } from '@/api'
import { SyncedPlayer } from '@/lib/music-player'
import { calibrate, detectSleep, isCalibrated, nextRetryDelayMs } from '@/lib/music-clock'
import { useAuth } from '@/stores/auth'
import { useMusic } from '@/stores/music'
import { useRealtime } from '@/stores/realtime'
import { tvEnsureFocus, tvFocus, tvFocusables, tvFocusFirst } from './spatial'
import { useTvKeys } from './useTvKeys'
import type { TvKeyAction } from './tv-bridge'

const music = useMusic()
const auth = useAuth()
// SSE 连接状态直接读 realtime store：music store 的 connected 只在断线回调里更新，
// 首连成功时不会同步过来（桌面版靠进页面时恰好已连接），TV 页面自己读源头更可靠。
const rt = useRealtime()

// ---------------------------------------------------------------- 页签与布局

type Tab = 'now' | 'queue' | 'playlists' | 'online' | 'files'

const tab = ref<Tab>('now')
const navRef = ref<HTMLElement | null>(null)
const contentRef = ref<HTMLElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)

const tabs = computed(() => {
  const list: Array<{ key: Tab; label: string; icon: string }> = [
    { key: 'now', label: '正在播放', icon: 'audio' },
    { key: 'queue', label: '队列', icon: 'list' },
    { key: 'playlists', label: '歌单', icon: 'star' },
    { key: 'online', label: '在线曲库', icon: 'search' },
  ]
  if (music.tracks.length > 0 || tab.value === 'files') {
    list.push({ key: 'files', label: '文件', icon: 'folder' })
  }
  return list
})

const nowPlaying = computed(() => music.room?.nowPlaying ?? null)
const queue = computed(() => music.room?.queue ?? [])
const inRoom = computed(() => music.room?.inRoom ?? false)
const members = computed(() => music.room?.members ?? [])
const roomReady = computed(() => music.room !== null)

// ---------------------------------------------------------------- 播放器（与桌面版同一套引擎）

const audioEl = ref<HTMLAudioElement | null>(null)
const preloadEl = ref<HTMLAudioElement | null>(null)
const playingNodeId = ref<string | null>(null)
const playingToken = ref<number | null>(null)
const player = new SyncedPlayer()

const blockerBtn = ref<HTMLElement | null>(null)

const blocked = ref(false)
const syncOffsetMs = ref(0)
const clockReady = ref(false)
const buffering = ref(false)
const audioError = ref<string | null>(null)
/** 出错重试时用它重建 <audio> 元素（换 key 触发 Vue 重新创建）。 */
const audioReloadKey = ref(0)
let audioRetries = 0
let retryTimer: number | null = null

const ONLINE_REF_PREFIX = 'bi:'
type TrackSource = 'file' | 'online'

function isOnlineRef(ref: string | null | undefined): boolean {
  return typeof ref === 'string' && ref.startsWith(ONLINE_REF_PREFIX)
}

function refSource(track: { nodeId?: string | null; source?: unknown } | null | undefined): TrackSource {
  if (!track) return 'file'
  if (track.source === 'online' || track.source === 'file') return track.source
  return isOnlineRef(track.nodeId) ? 'online' : 'file'
}

function trackUrl(ref: string): string {
  return isOnlineRef(ref)
    ? `/api/music/online/stream?trackId=${encodeURIComponent(ref)}`
    : `/api/music/stream/${encodeURIComponent(ref)}`
}

function sourceLabel(track: { nodeId?: string | null; source?: unknown } | null | undefined): string {
  return refSource(track) === 'online' ? '在线曲库' : '文件曲库'
}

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
    '--cover-a': `hsl(${hue} 58% 50%)`,
    '--cover-b': `hsl(${(hue + 42) % 360} 62% 30%)`,
  }
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  return formatTime(Math.floor(ms / 1000))
}

// ---------------------------------------------------------------- 音量（TV 端自己记，不依赖桌面外壳的 sfx）

const VOL_KEY = 'wl-tv-volume'
const MUTE_KEY = 'wl-tv-muted'

function readVolume(): number {
  const raw = Number.parseFloat(localStorage.getItem(VOL_KEY) ?? '')
  return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1
}

const volume = ref(readVolume())
const muted = ref(localStorage.getItem(MUTE_KEY) === '1')
const volumeHud = ref<string | null>(null)
let hudTimer: number | null = null

function applyVolume(): void {
  const el = audioEl.value
  if (el) {
    el.volume = volume.value
    el.muted = muted.value
  }
}

function showHud(text: string): void {
  volumeHud.value = text
  if (hudTimer !== null) window.clearTimeout(hudTimer)
  hudTimer = window.setTimeout(() => {
    hudTimer = null
    volumeHud.value = null
  }, 1600)
}

function adjustVolume(delta: number): void {
  const next = Math.min(1, Math.max(0, Math.round((volume.value + delta) * 100) / 100))
  volume.value = next
  if (next > 0) muted.value = false
  localStorage.setItem(VOL_KEY, String(next))
  localStorage.setItem(MUTE_KEY, muted.value ? '1' : '0')
  applyVolume()
  showHud(muted.value ? '已静音' : `音量 ${Math.round(next * 100)}%`)
}

function toggleMute(): void {
  muted.value = !muted.value
  localStorage.setItem(MUTE_KEY, muted.value ? '1' : '0')
  applyVolume()
  showHud(muted.value ? '已静音' : `音量 ${Math.round(volume.value * 100)}%`)
}

// ---------------------------------------------------------------- 提示

const toast = ref<{ text: string; kind: 'ok' | 'err' } | null>(null)
let toastTimer: number | null = null

function showToast(text: string, kind: 'ok' | 'err' = 'ok'): void {
  toast.value = { text, kind }
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastTimer = null
    toast.value = null
  }, 2600)
}

// ---------------------------------------------------------------- 厅状态

/** 用户主动点了"离开听歌房"：之后不要自动重进（刷新/心跳都别把人拉回去）。 */
let leftByUser = false

async function joinRoom(): Promise<void> {
  leftByUser = false
  await music.join()
  if (music.room?.inRoom) showToast('已加入听歌房，和全厅一起听')
  else showToast(music.error ?? '加入失败', 'err')
}

async function leaveRoom(): Promise<void> {
  leftByUser = true
  player.detach()
  playingNodeId.value = null
  playingToken.value = null
  await music.leave()
  showToast('已离开听歌房')
}

// ---------------------------------------------------------------- 进度与对时

const displayProgress = ref(0)
const durationSec = ref(0)
const canSeek = computed(() => inRoom.value && durationSec.value > 0)
const progressPct = computed(() => {
  if (durationSec.value <= 0) return 0
  return Math.min(100, Math.max(0, (displayProgress.value / durationSec.value) * 100))
})
let lastWall = 0
let lastPerf = 0
let clockRetryTimer: number | null = null

async function syncClock(): Promise<void> {
  const ok = await calibrate(async () => (await musicTimeNow()).now)
  clockReady.value = isCalibrated()
  // 失败就排重试（旧锚点可能还准，但必须尽快重测）
  if (!ok && clockRetryTimer === null) {
    clockRetryTimer = window.setTimeout(() => {
      clockRetryTimer = null
      void syncClock()
    }, nextRetryDelayMs())
  }
}

async function musicTimeNow(): Promise<{ now: number }> {
  const resp = await fetch('/api/music/time', { credentials: 'same-origin' })
  if (!resp.ok) throw new Error(`time ${resp.status}`)
  return (await resp.json()) as { now: number }
}

const progressTimer = window.setInterval(() => {
  const np = nowPlaying.value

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
    buffering.value = false
    return
  }

  displayProgress.value = Math.max(0, player.targetMs(np) / 1000)

  if (!isCalibrated()) return
  player.enforce(np)
  blocked.value = player.blocked
  syncOffsetMs.value = Math.abs(player.lastOffsetMs)
}, 250)

const clockTimer = window.setInterval(() => void syncClock(), 60_000)

const heartbeatTimer = window.setInterval(() => {
  if (inRoom.value || music.desiredInRoom) void music.heartbeat()
}, 30_000)

function onWake(): void {
  void syncClock()
  void music.load()
  void music.heartbeat()
}

function onVisibility(): void {
  if (document.visibilityState === 'visible') onWake()
}

// ---------------------------------------------------------------- 音频元素事件

function updateDuration(el: HTMLAudioElement): void {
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

function onDurationChange(): void {
  const el = audioEl.value
  if (el) updateDuration(el)
}

async function onEnded(): Promise<void> {
  const np = nowPlaying.value
  if (!np || np.paused) return
  const token = playingToken.value
  if (token === null) return
  await music.ended(token)
}

function onPlaying(): void {
  buffering.value = false
  audioError.value = null
  audioRetries = 0
}

function onCanPlay(): void {
  buffering.value = false
}

function onWaiting(): void {
  buffering.value = true
}

function onAudioError(): void {
  if (!playingNodeId.value || !nowPlaying.value || !inRoom.value) return
  const el = audioEl.value
  const code = el?.error?.code
  audioError.value = isOnlineRef(playingNodeId.value)
    ? '在线流加载失败 —— 可能断流了，正在重试…'
    : code === 4
      ? '这首歌的格式电视放不了（试试 mp3 / m4a / wav）'
      : '音频加载失败 —— 可能文件被删或已被移出听歌房'
  buffering.value = false
  // 除了"格式不支持"，网络抖动/流断掉都自动重试 2 次（重建元素重新拉流）
  if (code !== 4 && audioRetries < 2) {
    audioRetries++
    if (retryTimer !== null) window.clearTimeout(retryTimer)
    retryTimer = window.setTimeout(() => {
      retryTimer = null
      audioReloadKey.value++
    }, 1200)
  }
}

// ---------------------------------------------------------------- 播放控制

async function togglePlay(): Promise<void> {
  const np = nowPlaying.value
  if (!np) return
  if (!inRoom.value) {
    leftByUser = false
    await music.join()
    return
  }
  if (np.paused) await music.resume()
  else await music.pause()
}

async function skipTrack(): Promise<void> {
  if (!inRoom.value) return
  await music.skip()
}

async function seekTo(sec: number): Promise<void> {
  const np = nowPlaying.value
  if (!np || !inRoom.value) return
  const target = Math.max(0, Math.min(sec, durationSec.value || sec))
  const el = audioEl.value
  if (el && Number.isFinite(el.duration) && el.duration > 0) {
    el.currentTime = Math.min(target, el.duration)
  }
  await music.seek(Math.round(target * 1000))
}

function seekBy(delta: number): boolean {
  if (!nowPlaying.value || !inRoom.value) return false
  void seekTo(displayProgress.value + delta)
  return true
}

function restartTrack(): void {
  void seekTo(0)
}

async function unlockAudio(): Promise<void> {
  const np = nowPlaying.value
  const el = audioEl.value
  if (!el || !np) return
  el.currentTime = Math.min(player.targetMs(np) / 1000, el.duration || 0)
  await el.play().catch(() => undefined)
  player.blocked = false
  blocked.value = false
}

// ---------------------------------------------------------------- 监听器

watch(
  audioEl,
  (el) => {
    if (!el) return
    player.attach(el)
    applyVolume()
    const np = nowPlaying.value
    if (np) player.enforce(np)
  },
  { immediate: true },
)

watch(
  preloadEl,
  (el) => {
    if (el) el.muted = true
  },
  { immediate: true },
)

watch(
  nowPlaying,
  (np, old) => {
    if (!np) {
      player.detach()
      playingNodeId.value = null
      playingToken.value = null
      durationSec.value = 0
      buffering.value = false
      audioError.value = null
      return
    }
    if (np.nodeId !== playingNodeId.value) {
      player.detach()
      durationSec.value = 0
      buffering.value = false
      audioError.value = null
      audioRetries = 0
      playingToken.value = np.playedToken
      playingNodeId.value = np.nodeId
      return
    }
    if (np.playedToken !== old?.playedToken) {
      const el = audioEl.value
      if (el && Number.isFinite(el.duration)) el.currentTime = 0
      playingToken.value = np.playedToken
      player.enforce(np)
    }
  },
  { immediate: true },
)

watch(inRoom, (inside) => {
  if (inside) return
  player.detach()
  playingNodeId.value = null
  playingToken.value = null
  buffering.value = false
})

watch(blocked, (isBlocked) => {
  if (isBlocked) void nextTick(() => tvFocus(blockerBtn.value))
})

// 下一首预加载：队列第一首（队列里不含正在播的那首）
const preloadSrc = ref<string | null>(null)
const nextQueueRef = computed(() => queue.value[0]?.nodeId ?? null)

watch(
  [nextQueueRef, playingNodeId, inRoom],
  () => {
    const next = nextQueueRef.value
    if (!next || !inRoom.value || next === playingNodeId.value) {
      preloadSrc.value = null
      return
    }
    const url = trackUrl(next)
    if (url !== preloadSrc.value) preloadSrc.value = url
  },
  { immediate: true },
)

// ---------------------------------------------------------------- 页签与焦点

function navTabEl(key: Tab): HTMLElement | null {
  return navRef.value?.querySelector<HTMLElement>(`[data-tab="${key}"]`) ?? null
}

function contentFirst(): HTMLElement | null {
  const list = tvFocusables(contentRef.value ?? document)
  return list[0] ?? null
}

function switchTab(next: Tab, opts: { focus?: boolean } = {}): void {
  tab.value = next
  if (next === 'playlists') void music.loadPlaylists()
  if (next === 'files') void music.loadTracks()
  if (opts.focus === false) return
  void nextTick(() => {
    if (next === 'online') {
      tvFocus(searchInput.value ?? contentFirst())
      return
    }
    const first = contentFirst()
    if (first) tvFocus(first)
    else tvFocus(navTabEl(next))
  })
}

// ---------------------------------------------------------------- 队列 / 歌单 / 文件 / 在线曲库

const pendingRemoveId = ref<string | null>(null)
let pendingRemoveTimer: number | null = null

/** 队列行：第一次 OK = 进入待确认，3 秒内再按一次才真的撤下（防遥控器误触）。 */
async function queueRowClick(q: MusicQueueItem): Promise<void> {
  if (pendingRemoveId.value === q.id) {
    if (pendingRemoveTimer !== null) {
      window.clearTimeout(pendingRemoveTimer)
      pendingRemoveTimer = null
    }
    pendingRemoveId.value = null
    await music.removeQueued(q.id)
    if (music.error) showToast(music.error, 'err')
    else showToast(`已撤下：${q.name}`)
    return
  }
  pendingRemoveId.value = q.id
  if (pendingRemoveTimer !== null) window.clearTimeout(pendingRemoveTimer)
  pendingRemoveTimer = window.setTimeout(() => {
    pendingRemoveId.value = null
    pendingRemoveTimer = null
  }, 3000)
}

const playlistBusy = ref(false)
const enqueueingItemId = ref<string | null>(null)

async function openPlaylist(id: string): Promise<void> {
  const detail = await music.openPlaylist(id)
  void nextTick(() => {
    const first = contentRef.value?.querySelector<HTMLElement>('.tv-panel__head [data-tv-focusable]')
    if (first) tvFocus(first)
    else tvEnsureFocus()
  })
  if (!detail) showToast(music.error ?? '打开歌单失败', 'err')
}

function closePlaylist(): void {
  music.closePlaylist()
  void nextTick(() => {
    const row = contentRef.value?.querySelector<HTMLElement>('.tv-list .tv-item')
    tvFocus(row ?? navTabEl('playlists'))
  })
}

async function playAllPlaylist(): Promise<void> {
  const p = music.activePlaylist
  if (!p || playlistBusy.value) return
  if (!inRoom.value) {
    leftByUser = false
    await music.join()
  }
  if (!inRoom.value) {
    showToast('先加入听歌房才能排歌', 'err')
    return
  }
  playlistBusy.value = true
  try {
    const { added, skipped } = await music.enqueuePlaylist(p.id)
    if (added > 0) {
      showToast(`已排进队列 ${added} 首${skipped > 0 ? `，跳过 ${skipped} 首` : ''}`)
    } else {
      showToast('没能排进队列（队列已满，或者歌单里的文件已失效）', 'err')
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : '排歌失败', 'err')
  } finally {
    playlistBusy.value = false
  }
}

async function enqueuePlaylistItem(item: MusicPlaylistItem): Promise<void> {
  if (enqueueingItemId.value) return
  if (!inRoom.value) {
    leftByUser = false
    await music.join()
  }
  if (!inRoom.value) {
    showToast('先加入听歌房才能排歌', 'err')
    return
  }
  enqueueingItemId.value = item.id
  try {
    const ok =
      item.source === 'online'
        ? await music.enqueueOnline(item.nodeId, item.title)
        : await music.enqueue(item.nodeId)
    if (!ok) {
      showToast(music.error ?? '排不进队列', 'err')
      return
    }
    showToast(`已排进队列：${item.title}`)
  } finally {
    enqueueingItemId.value = null
  }
}

async function enqueueFile(t: { id: string; name: string }): Promise<void> {
  if (!inRoom.value) {
    leftByUser = false
    await music.join()
  }
  if (!inRoom.value) {
    showToast('先加入听歌房才能排歌', 'err')
    return
  }
  const ok = await music.enqueue(t.id)
  if (ok) showToast(`已排进队列：${t.name}`)
  else showToast(music.error ?? '排不进队列', 'err')
}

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
const onlineResults = ref<OnlineTrack[]>([])
const onlineSearched = ref(false)
const lastQuery = ref('')
const onlineUnavailableText = ref<string | null>(null)
const onlineDegradedText = ref<string | null>(null)
const onlineState = ref<Record<string, 'pending' | 'done'>>({})

async function searchOnline(): Promise<void> {
  const q = onlineQuery.value.trim()
  onlineUnavailableText.value = null
  onlineDegradedText.value = null
  if (!q) {
    onlineResults.value = []
    onlineSearched.value = false
    return
  }
  onlineLoading.value = true
  lastQuery.value = q
  try {
    const resp = await fetch(`/api/music/online/search?q=${encodeURIComponent(q)}&limit=30`, {
      credentials: 'same-origin',
    })
    if (!resp.ok) {
      onlineResults.value = []
      onlineSearched.value = false
      onlineUnavailableText.value =
        resp.status === 404
          ? '在线曲库暂时不可用：服务端还没有这个接口'
          : `在线曲库暂时不可用：服务端返回 ${resp.status}`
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
    onlineState.value = {}
    void nextTick(() => {
      if (onlineResults.value.length > 0) {
        const firstRow = contentRef.value?.querySelector<HTMLElement>('.tv-list .tv-item')
        if (firstRow) tvFocus(firstRow)
      }
    })
  } catch {
    onlineResults.value = []
    onlineSearched.value = false
    onlineUnavailableText.value = '在线曲库暂时不可用：连不上服务端'
  } finally {
    onlineLoading.value = false
  }
}

async function enqueueOnline(t: OnlineTrack): Promise<void> {
  if (!t.playable) {
    showToast('这个条目取不到音轨（可能已失效或需要大会员）', 'err')
    return
  }
  if (onlineState.value[t.id]) return
  if (!inRoom.value) {
    leftByUser = false
    await music.join()
  }
  if (!inRoom.value) {
    showToast('先加入听歌房才能排歌', 'err')
    return
  }
  onlineState.value = { ...onlineState.value, [t.id]: 'pending' }
  const ok = await music.enqueueOnline(t.id, t.name)
  if (!ok) {
    const next = { ...onlineState.value }
    delete next[t.id]
    onlineState.value = next
    showToast(music.error ?? '排不进队列', 'err')
    return
  }
  onlineState.value = { ...onlineState.value, [t.id]: 'done' }
  showToast(`已排进队列：${t.name}`)
}

// ---------------------------------------------------------------- 返回 / 媒体键

let backHintArmed = false
let backHintTimer: number | null = null

function goBack(): boolean {
  const active = document.activeElement
  if (active instanceof HTMLElement && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
    active.blur()
    return true
  }
  if (tab.value === 'playlists' && music.activePlaylistId) {
    closePlaylist()
    return true
  }
  if (tab.value !== 'now') {
    switchTab('now', { focus: false })
    void nextTick(() => tvFocus(navTabEl('now')))
    return true
  }
  // 根界面：第一次返回给提示，3 秒内再按一次才让壳子退出（防手滑退出应用）
  if (!backHintArmed) {
    backHintArmed = true
    showToast('再按一次返回键退出听歌房')
    backHintTimer = window.setTimeout(() => {
      backHintArmed = false
      backHintTimer = null
    }, 3000)
    return true
  }
  if (backHintTimer !== null) {
    window.clearTimeout(backHintTimer)
    backHintTimer = null
  }
  backHintArmed = false
  return false
}

function handleMedia(action: TvKeyAction): boolean {
  switch (action) {
    case 'playpause':
      void togglePlay()
      return true
    case 'next':
      void skipTrack()
      return true
    case 'prev':
      restartTrack()
      return true
    case 'forward':
      return seekBy(15)
    case 'rewind':
      return seekBy(-15)
    case 'channelup':
      adjustVolume(0.05)
      return true
    case 'channeldown':
      adjustVolume(-0.05)
      return true
    case 'mute':
      toggleMute()
      return true
    default:
      return false
  }
}

useTvKeys({ back: goBack, media: handleMedia, seek: (delta) => seekBy(delta) })

// ---------------------------------------------------------------- 生命周期

// 焦点被 DOM 重建带走时，自动落回某个可聚焦元素上
watch(
  [tab, inRoom, () => nowPlaying.value?.nodeId ?? null, () => music.activePlaylistId, () => queue.value.length],
  () => {
    void nextTick(() => tvEnsureFocus())
  },
)

onMounted(async () => {
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('online', onWake)
  music.connectRealtime()
  music.startPolling()

  await music.load()
  void music.loadTracks()
  void music.loadPlaylists()
  if (music.room && !music.room.inRoom) {
    await music.join()
  }
  void syncClock()
  void nextTick(() => {
    // 首次进入：焦点落在内容区第一个可操作控件上
    if (!tvEnsureFocus()) tvFocusFirst(contentRef.value ?? document)
  })
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('online', onWake)
  window.clearInterval(progressTimer)
  window.clearInterval(clockTimer)
  window.clearInterval(heartbeatTimer)
  if (clockRetryTimer !== null) window.clearTimeout(clockRetryTimer)
  if (retryTimer !== null) window.clearTimeout(retryTimer)
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  if (hudTimer !== null) window.clearTimeout(hudTimer)
  if (pendingRemoveTimer !== null) window.clearTimeout(pendingRemoveTimer)
  if (backHintTimer !== null) window.clearTimeout(backHintTimer)
  music.stopPolling()
  player.detach()
  if (inRoom.value) void music.leave()
})
</script>

<template>
  <div class="tv">
    <!-- 顶栏：品牌 + 页签 + 状态 -->
    <header class="tv-top">
      <div class="tv-brand">
        <span class="tv-brand__logo"><Icon name="audio" :size="26" /></span>
        <span class="tv-brand__name">听歌房</span>
        <span class="tv-brand__site">{{ auth.siteName }}</span>
      </div>

      <nav ref="navRef" class="tv-tabs" aria-label="听歌房导航">
        <button
          v-for="t in tabs"
          :key="t.key"
          class="tv-tab"
          :class="{ 'tv-tab--active': tab === t.key }"
          :data-tab="t.key"
          :data-testid="'tab-' + t.key"
          data-tv-focusable
          @click="switchTab(t.key)"
        >
          <Icon :name="t.icon" :size="20" />
          <span>{{ t.label }}</span>
          <span v-if="t.key === 'queue' && queue.length > 0" class="tv-tab__badge">{{ queue.length }}</span>
        </button>
      </nav>

      <div class="tv-status">
        <span class="tv-dot" :class="{ 'tv-dot--on': rt.connected }" />
        <span>{{ rt.connected ? '实时连接' : '连接断开' }}</span>
        <span v-if="members.length > 0" class="tv-status__sep">· {{ members.length }} 人在厅</span>
        <span class="tv-status__sep">· {{ auth.user?.displayName }}</span>
      </div>
    </header>

    <!-- 内容区 -->
    <main ref="contentRef" class="tv-main">
      <!-- ================= 正在播放 ================= -->
      <section v-if="tab === 'now'" class="tv-now">
        <template v-if="!roomReady">
          <div class="tv-empty">
            <div class="tv-empty__disc"><Icon name="audio" :size="88" /></div>
            <h2>正在连接听歌房…</h2>
          </div>
        </template>

        <template v-else-if="!inRoom">
          <div class="tv-join">
            <div class="tv-empty__disc"><Icon name="audio" :size="88" /></div>
            <h2>还没加入听歌房</h2>
            <p>加入后会和全厅同步播放；也可以先去在线曲库排一首歌</p>
            <div class="tv-row">
              <button class="tv-btn tv-btn--primary tv-btn--lg" data-tv-focusable data-testid="join-room" @click="joinRoom">
                加入听歌房
              </button>
              <button class="tv-btn tv-btn--lg" data-tv-focusable @click="switchTab('online')">去在线曲库</button>
            </div>
          </div>
        </template>

        <template v-else-if="!nowPlaying">
          <div class="tv-empty">
            <div class="tv-empty__disc"><Icon name="audio" :size="88" /></div>
            <h2>现在没有人在放歌</h2>
            <p>排一首进去，全厅一起听</p>
            <div class="tv-row">
              <button class="tv-btn tv-btn--primary tv-btn--lg" data-tv-focusable data-testid="go-online" @click="switchTab('online')">
                <Icon name="search" :size="22" /> 在线曲库搜歌
              </button>
              <button
                v-if="music.tracks.length > 0"
                class="tv-btn tv-btn--lg"
                data-tv-focusable
                @click="switchTab('files')"
              >
                从文件里挑
              </button>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="tv-hero">
            <div class="tv-cover" :style="coverStyle(nowPlaying.name)">
              <Icon name="audio" :size="120" />
              <span class="tv-cover__badge">{{ sourceLabel(nowPlaying) }}</span>
            </div>

            <div class="tv-hero__info">
              <div class="tv-chips">
                <span class="tv-chip">{{ nowPlaying.startedByName }} 点了这首</span>
                <span v-if="nowPlaying.paused" class="tv-chip tv-chip--paused">
                  已暂停{{ nowPlaying.pausedByName ? `（${nowPlaying.pausedByName} 按的）` : '' }}
                </span>
                <span v-if="buffering && !nowPlaying.paused" class="tv-chip tv-chip--warn">缓冲中…</span>
                <span v-if="!clockReady" class="tv-chip tv-chip--warn">正在对时…</span>
                <span v-if="syncOffsetMs > 400" class="tv-chip tv-chip--warn">同步偏差 {{ syncOffsetMs }}ms</span>
              </div>

              <h1 class="tv-hero__title" data-testid="tv-now-title">{{ nowPlaying.name }}</h1>
              <p class="tv-hero__sub">
                {{ sourceLabel(nowPlaying) }} · 全厅同步播放 · 已播 {{ formatTime(displayProgress) }}
              </p>

              <!-- 聚焦进度条后：左右键 快退/快进 10 秒 -->
              <div
                class="tv-progress"
                tabindex="-1"
                data-tv-focusable
                data-tv-seek
                data-testid="tv-progress"
                role="slider"
                :aria-valuenow="Math.round(displayProgress)"
                :aria-valuemax="Math.round(durationSec)"
              >
                <div class="tv-progress__fill" :style="{ width: progressPct + '%' }" />
                <div class="tv-progress__knob" :style="{ left: progressPct + '%' }" />
              </div>
              <div class="tv-progress__meta">
                <span>{{ formatTime(displayProgress) }}</span>
                <span>{{ durationSec > 0 ? formatTime(durationSec) : '--:--' }}</span>
              </div>

              <div class="tv-controls">
                <button class="tv-ctl" data-tv-focusable :disabled="!canSeek" @click="restartTrack">从头播</button>
                <button
                  class="tv-ctl tv-ctl--main"
                  data-tv-focusable
                  data-testid="tv-play-toggle"
                  @click="togglePlay"
                >
                  <Icon :name="nowPlaying.paused ? 'play' : 'pause'" :size="30" />
                  <span>{{ nowPlaying.paused ? '继续' : '暂停' }}</span>
                </button>
                <button class="tv-ctl" data-tv-focusable data-testid="tv-skip" @click="skipTrack">下一首</button>
                <button class="tv-ctl" data-tv-focusable @click="leaveRoom">离开听歌房</button>
              </div>

              <p v-if="audioError" class="tv-error">{{ audioError }}</p>
              <p class="tv-tip">聚焦进度条时 ←/→ 快退/快进 10 秒 · 频道/翻页键 调音量 · 媒体键 播放/切歌</p>

              <div v-if="queue.length > 0" class="tv-nextup">
                <span class="tv-nextup__label">接下来</span>
                <span v-for="(q, i) in queue.slice(0, 3)" :key="q.id" class="tv-nextup__item">
                  {{ i + 1 }}. {{ q.name }}
                </span>
                <span v-if="queue.length > 3" class="tv-nextup__more">… 还有 {{ queue.length - 3 }} 首</span>
              </div>
            </div>
          </div>
        </template>
      </section>

      <!-- ================= 队列 ================= -->
      <section v-else-if="tab === 'queue'" class="tv-panel">
        <header class="tv-panel__head">
          <h2>播放队列</h2>
          <span class="tv-panel__meta">{{ queue.length }} 首等待 · 当前播完自动切下一首</span>
        </header>
        <div v-if="queue.length === 0" class="tv-empty2">
          队列是空的 —— 去「在线曲库」或「歌单」里排几首吧
        </div>
        <ul v-else class="tv-list">
          <li
            v-for="(q, i) in queue"
            :key="q.id"
            class="tv-item"
            tabindex="-1"
            data-tv-focusable
            data-testid="tv-queue-item"
            @click="queueRowClick(q)"
          >
            <span class="tv-item__idx">{{ i + 1 }}</span>
            <span class="tv-item__cover" :style="coverStyle(q.name)"><Icon name="audio" :size="22" /></span>
            <span class="tv-item__main">
              <span class="tv-item__title">{{ q.name }}</span>
              <span class="tv-item__sub">{{ sourceLabel(q) }} · {{ q.addedByName }} 排的</span>
            </span>
            <span class="tv-item__tag" :class="{ 'tv-item__tag--warn': pendingRemoveId === q.id }">
              {{ pendingRemoveId === q.id ? '再按一次 OK 撤下' : 'OK 撤下' }}
            </span>
          </li>
        </ul>
      </section>

      <!-- ================= 歌单 ================= -->
      <section v-else-if="tab === 'playlists'" class="tv-panel">
        <!-- 歌单列表 -->
        <template v-if="!music.activePlaylistId">
          <header class="tv-panel__head">
            <h2>歌单</h2>
            <span class="tv-panel__meta">{{ music.playlists.length }} 个 · 全站可见，成员共建</span>
          </header>
          <div v-if="music.playlists.length === 0" class="tv-empty2">
            还没有歌单 —— 可以在电脑或手机上新建歌单，这里就能整单播放
          </div>
          <ul v-else class="tv-list">
            <li
              v-for="p in music.playlists"
              :key="p.id"
              class="tv-item"
              tabindex="-1"
              data-tv-focusable
              data-testid="tv-playlist-item"
              @click="openPlaylist(p.id)"
            >
              <span class="tv-item__cover tv-item__cover--lg" :style="coverStyle(p.name)">
                <Icon name="audio" :size="26" />
              </span>
              <span class="tv-item__main">
                <span class="tv-item__title">{{ p.name }}</span>
                <span class="tv-item__sub">
                  {{ p.itemCount }} 首 · {{ p.creatorName }} 创建{{ p.description ? ' · ' + p.description : '' }}
                </span>
              </span>
              <span class="tv-item__tag">OK 打开</span>
            </li>
          </ul>
        </template>

        <!-- 歌单详情 -->
        <template v-else>
          <header class="tv-panel__head">
            <button class="tv-btn tv-btn--sm" data-tv-focusable @click="closePlaylist">← 返回歌单</button>
            <h2>{{ music.activePlaylist?.name ?? '歌单' }}</h2>
            <span class="tv-panel__meta">{{ music.activePlaylist?.itemCount ?? 0 }} 首</span>
            <button
              class="tv-btn tv-btn--primary"
              data-tv-focusable
              data-testid="tv-play-all"
              :disabled="playlistBusy"
              @click="playAllPlaylist"
            >
              <Icon name="play" :size="20" /> 播放全部
            </button>
          </header>
          <div v-if="!music.activePlaylist" class="tv-empty2">正在加载歌单…</div>
          <div v-else-if="music.activePlaylist.items.length === 0" class="tv-empty2">
            这个歌单还是空的 —— 在电脑或手机上把歌加进来
          </div>
          <ul v-else class="tv-list">
            <li
              v-for="(it, i) in music.activePlaylist.items"
              :key="it.id"
              class="tv-item"
              tabindex="-1"
              data-tv-focusable
              data-testid="tv-playlist-song"
              @click="enqueuePlaylistItem(it)"
            >
              <span class="tv-item__idx">{{ i + 1 }}</span>
              <span class="tv-item__cover" :style="coverStyle(it.title)"><Icon name="audio" :size="22" /></span>
              <span class="tv-item__main">
                <span class="tv-item__title">{{ it.title }}</span>
                <span class="tv-item__sub">
                  {{ it.artist || (it.source === 'online' ? '在线曲库' : '文件曲库') }}
                  <template v-if="it.durationMs > 0"> · {{ formatDuration(it.durationMs) }}</template>
                  · {{ it.addedByName }} 添加
                </span>
              </span>
              <span class="tv-item__tag" :class="{ 'tv-item__tag--done': enqueueingItemId === it.id }">
                {{ enqueueingItemId === it.id ? '排入中…' : 'OK 排进队列' }}
              </span>
            </li>
          </ul>
        </template>
      </section>

      <!-- ================= 在线曲库 ================= -->
      <section v-else-if="tab === 'online'" class="tv-panel">
        <header class="tv-panel__head">
          <h2>在线曲库</h2>
          <span class="tv-panel__meta">哔哩哔哩 · 搜到直接排进队列，全厅同步播放</span>
        </header>

        <form class="tv-search" @submit.prevent="searchOnline">
          <input
            ref="searchInput"
            v-model="onlineQuery"
            class="tv-search__input"
            data-tv-focusable
            data-testid="tv-search-input"
            type="search"
            enterkeyhint="search"
            autocomplete="off"
            placeholder="按 OK 唤起键盘，输入歌名 / 歌手 / UP 主"
          />
          <button
            class="tv-search__btn"
            type="submit"
            data-tv-focusable
            data-testid="tv-search-submit"
            :disabled="onlineLoading"
          >
            {{ onlineLoading ? '搜索中…' : '搜索' }}
          </button>
        </form>

        <p v-if="onlineUnavailableText" class="tv-error tv-error--block">{{ onlineUnavailableText }}</p>
        <p v-else-if="onlineDegradedText" class="tv-degraded">{{ onlineDegradedText }}</p>
        <div
          v-if="onlineSearched && onlineResults.length === 0 && !onlineLoading && !onlineUnavailableText"
          class="tv-empty2"
        >
          没有搜到「{{ lastQuery }}」相关的歌 —— 换个关键词试试
        </div>

        <ul v-if="onlineResults.length > 0" class="tv-list">
          <li
            v-for="(t, i) in onlineResults"
            :key="t.id"
            class="tv-item"
            :class="{ 'tv-item--dim': !t.playable }"
            tabindex="-1"
            data-tv-focusable
            data-testid="tv-online-item"
            @click="enqueueOnline(t)"
          >
            <span class="tv-item__idx">{{ i + 1 }}</span>
            <span class="tv-item__cover" :style="coverStyle(t.name)"><Icon name="audio" :size="22" /></span>
            <span class="tv-item__main">
              <span class="tv-item__title">{{ t.name }}</span>
              <span class="tv-item__sub">
                {{ t.artist || '未知 UP 主' }}{{ t.album ? ' · ' + t.album : '' }}
                <template v-if="t.durationMs > 0"> · {{ formatDuration(t.durationMs) }}</template>
              </span>
            </span>
            <span
              class="tv-item__tag"
              :class="{
                'tv-item__tag--done': onlineState[t.id] === 'done',
                'tv-item__tag--warn': !t.playable,
              }"
            >
              {{
                !t.playable
                  ? '无音轨'
                  : onlineState[t.id] === 'done'
                    ? '已排进队列'
                    : onlineState[t.id] === 'pending'
                      ? '排入中…'
                      : 'OK 排进队列'
              }}
            </span>
          </li>
        </ul>
      </section>

      <!-- ================= 文件曲库 ================= -->
      <section v-else-if="tab === 'files'" class="tv-panel">
        <header class="tv-panel__head">
          <h2>文件曲库</h2>
          <span class="tv-panel__meta">{{ music.tracks.length }} 首我能读到的音频</span>
        </header>
        <div v-if="music.tracks.length === 0" class="tv-empty2">
          共享区/个人区里没有我能读到的音频文件 —— 用「在线曲库」也一样能听
        </div>
        <ul v-else class="tv-list">
          <li
            v-for="(t, i) in music.tracks"
            :key="t.id"
            class="tv-item"
            tabindex="-1"
            data-tv-focusable
            data-testid="tv-file-item"
            @click="enqueueFile(t)"
          >
            <span class="tv-item__idx">{{ i + 1 }}</span>
            <span class="tv-item__cover" :style="coverStyle(t.name)"><Icon name="audio" :size="22" /></span>
            <span class="tv-item__main">
              <span class="tv-item__title">{{ t.name }}</span>
              <span class="tv-item__sub">文件曲库 · {{ t.ownerName }}</span>
            </span>
            <span class="tv-item__tag">OK 排进队列</span>
          </li>
        </ul>
      </section>
    </main>

    <!-- 底部常驻播放条 -->
    <footer class="tv-bar">
      <div class="tv-bar__now">
        <span class="tv-bar__cover" :style="coverStyle(nowPlaying?.name ?? '听歌房')">
          <Icon name="audio" :size="24" />
        </span>
        <div class="tv-bar__meta">
          <span class="tv-bar__title">{{ nowPlaying ? nowPlaying.name : '听歌房' }}</span>
          <span class="tv-bar__sub">
            <template v-if="!inRoom">未加入听歌房</template>
            <template v-else-if="nowPlaying">
              {{ nowPlaying.paused ? '已暂停' : buffering ? '缓冲中…' : '播放中' }} ·
              {{ formatTime(displayProgress) }} / {{ durationSec > 0 ? formatTime(durationSec) : '--:--' }}
            </template>
            <template v-else>在厅里，等待排歌</template>
          </span>
        </div>
      </div>

      <div class="tv-bar__controls">
        <button class="tv-bar__btn" data-tv-focusable :disabled="!nowPlaying" @click="togglePlay">
          <Icon :name="nowPlaying?.paused ? 'play' : 'pause'" :size="22" />
          <span>{{ nowPlaying?.paused ? '继续' : '暂停' }}</span>
        </button>
        <button class="tv-bar__btn" data-tv-focusable :disabled="!nowPlaying" @click="skipTrack">下一首</button>
        <button class="tv-bar__btn" data-tv-focusable @click="adjustVolume(-0.05)">音量−</button>
        <button class="tv-bar__btn" data-tv-focusable @click="adjustVolume(0.05)">音量＋</button>
      </div>

      <div class="tv-bar__hint">OK 确认 · 返回 上级 · 频道/翻页键 音量 · 媒体键 播放/切歌</div>
    </footer>

    <!-- 音量 HUD -->
    <div v-if="volumeHud !== null" class="tv-hud">{{ volumeHud }}</div>

    <!-- 提示条 -->
    <div v-if="toast" class="tv-toast" :class="{ 'tv-toast--err': toast.kind === 'err' }">
      {{ toast.text }}
    </div>

    <!-- 浏览器拦截自动播放时的解锁遮罩 -->
    <div v-if="blocked && inRoom && nowPlaying" class="tv-blocker">
      <p>电视/浏览器需要一次确认才能出声</p>
      <button ref="blockerBtn" class="tv-btn tv-btn--primary tv-btn--lg" data-tv-focusable @click="unlockAudio">
        按 OK 开始播放
      </button>
    </div>

    <!-- 主音频元素：key 换曲/重试时重建；播放器每 250ms 按服务端进度校正 -->
    <audio
      v-if="inRoom && playingNodeId"
      :key="`${playingNodeId}:${audioReloadKey}`"
      ref="audioEl"
      class="tv-audio"
      :src="trackUrl(playingNodeId)"
      preload="auto"
      @loadedmetadata="onLoadedMetadata"
      @durationchange="onDurationChange"
      @ended="onEnded"
      @error="onAudioError"
      @playing="onPlaying"
      @waiting="onWaiting"
      @stalled="onWaiting"
      @canplay="onCanPlay"
    />

    <!-- 下一首预加载：不播放，只让浏览器/服务端提前把流准备好 -->
    <audio
      v-if="preloadSrc"
      ref="preloadEl"
      class="tv-audio"
      :src="preloadSrc"
      preload="auto"
      muted
    />
  </div>
</template>

<style scoped>
.tv {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  color: #eef3fb;
  font-size: 1.05rem;
  background:
    radial-gradient(70rem 36rem at 12% -12%, #16386e 0%, transparent 60%),
    radial-gradient(52rem 30rem at 92% 6%, #3a1b6b 0%, transparent 55%),
    #070b14;
  overflow: hidden;
}

.tv-audio {
  display: none;
}

/* ---------------- 顶栏 ---------------- */

.tv-top {
  flex: none;
  display: flex;
  align-items: center;
  gap: 1.4rem;
  height: 5rem;
  padding: 0 2rem;
  background: rgba(8, 13, 26, 0.72);
  border-bottom: 0.06rem solid rgba(120, 150, 200, 0.18);
}

.tv-brand {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex: none;
}

.tv-brand__logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.9rem;
  height: 2.9rem;
  border-radius: 0.8rem;
  background: linear-gradient(135deg, #4f9cff, #7c5cff);
  color: #fff;
}

.tv-brand__name {
  font-size: 1.5rem;
  font-weight: 800;
  letter-spacing: 0.02em;
}

.tv-brand__site {
  font-size: 0.95rem;
  color: #7e91ad;
  margin-left: 0.2rem;
}

.tv-tabs {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex: 1;
  min-width: 0;
  margin-left: 0.8rem;
}

.tv-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  height: 3.1rem;
  padding: 0 1.2rem;
  border-radius: 0.9rem;
  border: 0.08rem solid transparent;
  background: rgba(255, 255, 255, 0.06);
  color: #c7d7ee;
  font-size: 1.1rem;
  font-weight: 600;
  white-space: nowrap;
  flex: none;
}

.tv-tab--active {
  background: linear-gradient(135deg, #3d7ef0, #5a5cff);
  color: #fff;
  font-weight: 700;
}

.tv-tab__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.5rem;
  height: 1.5rem;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.35);
  font-size: 0.85rem;
  font-weight: 700;
}

.tv-status {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex: none;
  font-size: 0.95rem;
  color: #93a6c4;
  white-space: nowrap;
}

.tv-status__sep {
  color: #7e91ad;
}

.tv-dot {
  width: 0.62rem;
  height: 0.62rem;
  border-radius: 50%;
  background: #ff6b6b;
  box-shadow: 0 0 0.6rem rgba(255, 107, 107, 0.6);
}

.tv-dot--on {
  background: #3ddc84;
  box-shadow: 0 0 0.6rem rgba(61, 220, 132, 0.6);
}

/* ---------------- 内容区 ---------------- */

.tv-main {
  flex: 1;
  min-height: 0;
  padding: 1.4rem 2rem 0.8rem;
  position: relative;
}

.tv-now {
  height: 100%;
}

/* ---- 正在播放：大封面英雄区 ---- */

.tv-hero {
  height: 100%;
  display: flex;
  align-items: center;
  gap: 3.2rem;
  padding: 0 1.4rem;
}

.tv-cover {
  position: relative;
  flex: none;
  width: 22rem;
  height: 22rem;
  border-radius: 1.8rem;
  background: linear-gradient(150deg, var(--cover-a, #4b7bd8), var(--cover-b, #2c3f6e));
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.82);
  box-shadow: 0 2rem 4rem rgba(0, 0, 0, 0.5);
  overflow: hidden;
}

.tv-cover__badge {
  position: absolute;
  left: 1.2rem;
  bottom: 1.2rem;
  padding: 0.3rem 0.8rem;
  border-radius: 0.6rem;
  background: rgba(0, 0, 0, 0.42);
  color: #fff;
  font-size: 0.95rem;
  font-weight: 600;
}

.tv-hero__info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.tv-chips {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  min-height: 2rem;
}

.tv-chip {
  display: inline-flex;
  align-items: center;
  padding: 0.22rem 0.7rem;
  border-radius: 0.5rem;
  background: rgba(255, 255, 255, 0.09);
  color: #b9cbe6;
  font-size: 0.95rem;
  white-space: nowrap;
}

.tv-chip--warn {
  background: rgba(255, 180, 60, 0.18);
  color: #ffd08a;
}

.tv-chip--paused {
  background: rgba(79, 156, 255, 0.2);
  color: #a9d0ff;
}

.tv-hero__title {
  margin: 0;
  font-size: 3rem;
  line-height: 1.18;
  font-weight: 800;
  letter-spacing: 0.01em;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.tv-hero__sub {
  margin: 0;
  font-size: 1.15rem;
  color: #9fb2cd;
}

.tv-progress {
  position: relative;
  height: 1.05rem;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  margin-top: 1rem;
  flex: none;
}

.tv-progress__fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  background: linear-gradient(90deg, #4f9cff, #8a6bff);
}

.tv-progress__knob {
  position: absolute;
  top: 50%;
  width: 1.7rem;
  height: 1.7rem;
  border-radius: 50%;
  background: #fff;
  transform: translate(-50%, -50%);
  box-shadow: 0 0.2rem 0.8rem rgba(0, 0, 0, 0.45);
}

.tv-progress__meta {
  display: flex;
  justify-content: space-between;
  margin-top: 0.5rem;
  font-size: 1.05rem;
  color: #b9cbe6;
  font-variant-numeric: tabular-nums;
}

.tv-controls {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  flex-wrap: wrap;
  margin-top: 0.9rem;
}

.tv-ctl {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  height: 3.6rem;
  padding: 0 1.4rem;
  border-radius: 0.9rem;
  border: 0.08rem solid rgba(140, 170, 220, 0.3);
  background: rgba(24, 36, 62, 0.85);
  color: #eaf1fc;
  font-size: 1.2rem;
  font-weight: 600;
}

.tv-ctl[disabled] {
  opacity: 0.45;
}

.tv-ctl--main {
  height: 4rem;
  padding: 0 2rem;
  border-color: transparent;
  background: linear-gradient(135deg, #4f9cff, #3d7ef0);
  color: #fff;
  font-size: 1.35rem;
  font-weight: 700;
}

.tv-tip {
  margin: 0.5rem 0 0;
  font-size: 0.92rem;
  color: #7e91ad;
}

.tv-error {
  margin: 0.4rem 0 0;
  font-size: 1.05rem;
  color: #ff9c9c;
}

.tv-error--block {
  margin: 0 0 0.8rem;
  padding: 0.5rem 0.8rem;
  border-radius: 0.5rem;
  background: rgba(255, 90, 90, 0.14);
}

.tv-degraded {
  margin: 0 0 0.7rem;
  padding: 0.45rem 0.8rem;
  border-radius: 0.5rem;
  background: rgba(255, 180, 60, 0.14);
  color: #ffd08a;
  font-size: 1rem;
}

.tv-nextup {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
  margin-top: 0.7rem;
  font-size: 1rem;
  color: #9fb2cd;
}

.tv-nextup__label {
  color: #6f83a0;
  flex: none;
}

.tv-nextup__item {
  background: rgba(255, 255, 255, 0.06);
  padding: 0.25rem 0.7rem;
  border-radius: 0.5rem;
  max-width: 22rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tv-nextup__more {
  color: #7e91ad;
}

/* ---- 加入 / 空态 ---- */

.tv-join,
.tv-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  text-align: center;
  padding: 0 2rem;
}

.tv-join h2,
.tv-empty h2 {
  margin: 0;
  font-size: 2.4rem;
  font-weight: 800;
}

.tv-join p,
.tv-empty p {
  margin: 0;
  font-size: 1.25rem;
  color: #9fb2cd;
}

.tv-empty__disc {
  width: 11rem;
  height: 11rem;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #cfe0f7;
  background: radial-gradient(circle at 35% 30%, #2b4a86, #101a33 70%);
  border: 0.2rem solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 1.4rem 3rem rgba(0, 0, 0, 0.45);
  flex: none;
}

.tv-row {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  flex-wrap: wrap;
  justify-content: center;
  margin-top: 0.6rem;
}

.tv-empty2 {
  padding: 2.4rem 1rem;
  text-align: center;
  font-size: 1.2rem;
  color: #8fa3c0;
}

/* ---- 面板（队列/歌单/在线/文件） ---- */

.tv-panel {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.tv-panel__head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0.2rem 0 1rem;
  flex-wrap: wrap;
}

.tv-panel__head h2 {
  margin: 0;
  font-size: 1.9rem;
  font-weight: 800;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 46rem;
}

.tv-panel__meta {
  font-size: 1rem;
  color: #8fa3c0;
}

.tv-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  height: 3rem;
  padding: 0 1.2rem;
  border-radius: 0.75rem;
  border: 0.08rem solid rgba(140, 170, 220, 0.3);
  background: rgba(24, 36, 62, 0.85);
  color: #eaf1fc;
  font-size: 1.05rem;
  font-weight: 600;
  white-space: nowrap;
}

.tv-btn--primary {
  border-color: transparent;
  background: linear-gradient(135deg, #4f9cff, #3d7ef0);
  color: #fff;
}

.tv-btn--sm {
  height: 2.7rem;
  font-size: 0.98rem;
}

.tv-btn--lg {
  height: 3.9rem;
  padding: 0 2rem;
  border-radius: 1rem;
  font-size: 1.3rem;
  font-weight: 700;
}

.tv-btn[disabled] {
  opacity: 0.55;
}

.tv-search {
  flex: none;
  display: flex;
  gap: 0.8rem;
  margin-bottom: 0.9rem;
}

.tv-search__input {
  flex: 1;
  min-width: 0;
  height: 3.5rem;
  padding: 0 1.2rem;
  border-radius: 0.85rem;
  border: 0.1rem solid rgba(130, 160, 210, 0.35);
  background: rgba(8, 13, 26, 0.9);
  color: #f2f6fc;
  font-size: 1.3rem;
  font-family: inherit;
  outline: none;
  user-select: text;
}

.tv-search__input::placeholder {
  color: #5f718c;
}

.tv-search__btn {
  flex: none;
  height: 3.5rem;
  padding: 0 1.8rem;
  border-radius: 0.85rem;
  border: none;
  background: linear-gradient(135deg, #4f9cff, #3d7ef0);
  color: #fff;
  font-size: 1.15rem;
  font-weight: 700;
}

.tv-search__btn[disabled] {
  opacity: 0.55;
}

.tv-list {
  list-style: none;
  margin: 0;
  padding: 0 0.4rem 0.6rem 0;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.tv-item {
  flex: none;
  display: flex;
  align-items: center;
  gap: 1rem;
  min-height: 4.3rem;
  padding: 0.5rem 1rem;
  border-radius: 0.9rem;
  background: rgba(255, 255, 255, 0.055);
  border: 0.08rem solid transparent;
}

.tv-item--dim {
  opacity: 0.55;
}

.tv-item__idx {
  flex: none;
  width: 2rem;
  text-align: center;
  font-size: 1.05rem;
  color: #7f93b0;
  font-variant-numeric: tabular-nums;
}

.tv-item__cover {
  flex: none;
  width: 3rem;
  height: 3rem;
  border-radius: 0.65rem;
  background: linear-gradient(150deg, var(--cover-a, #4b7bd8), var(--cover-b, #2c3f6e));
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.9);
}

.tv-item__cover--lg {
  width: 4.2rem;
  height: 4.2rem;
  border-radius: 0.9rem;
}

.tv-item__main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.tv-item__title {
  font-size: 1.2rem;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tv-item__sub {
  font-size: 0.95rem;
  color: #93a6c4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tv-item__tag {
  flex: none;
  font-size: 0.95rem;
  color: #9fb2cd;
  background: rgba(255, 255, 255, 0.07);
  padding: 0.25rem 0.7rem;
  border-radius: 0.5rem;
  white-space: nowrap;
}

.tv-item__tag--warn {
  color: #ffd08a;
  background: rgba(255, 180, 60, 0.18);
}

.tv-item__tag--done {
  color: #8fe3b0;
  background: rgba(60, 200, 120, 0.16);
}

/* ---------------- 底部播放条 ---------------- */

.tv-bar {
  flex: none;
  height: 5.3rem;
  margin: 0 1.6rem 1.1rem;
  padding: 0 1.4rem;
  border-radius: 1.2rem;
  background: rgba(12, 19, 34, 0.9);
  border: 0.08rem solid rgba(120, 150, 200, 0.22);
  box-shadow: 0 -0.6rem 2.4rem rgba(0, 0, 0, 0.35);
  display: flex;
  align-items: center;
  gap: 1.2rem;
}

.tv-bar__now {
  flex: 1.1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.8rem;
}

.tv-bar__cover {
  flex: none;
  width: 3.2rem;
  height: 3.2rem;
  border-radius: 0.7rem;
  background: linear-gradient(150deg, var(--cover-a, #4b7bd8), var(--cover-b, #2c3f6e));
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.9);
}

.tv-bar__meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}

.tv-bar__title {
  font-size: 1.1rem;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tv-bar__sub {
  font-size: 0.9rem;
  color: #8fa3c0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tv-bar__controls {
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.tv-bar__btn {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  height: 3.1rem;
  padding: 0 1rem;
  border-radius: 0.8rem;
  border: 0.08rem solid rgba(140, 170, 220, 0.25);
  background: rgba(255, 255, 255, 0.07);
  color: #e8eefb;
  font-size: 1rem;
  font-weight: 600;
  white-space: nowrap;
}

.tv-bar__btn[disabled] {
  opacity: 0.45;
}

.tv-bar__hint {
  flex: none;
  font-size: 0.82rem;
  color: #6f819d;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 28%;
}

/* ---------------- HUD / Toast / 遮罩 ---------------- */

.tv-hud {
  position: fixed;
  top: 5.8rem;
  right: 2.4rem;
  z-index: 50;
  padding: 0.8rem 1.4rem;
  border-radius: 0.9rem;
  background: rgba(8, 13, 26, 0.94);
  border: 0.08rem solid rgba(120, 150, 200, 0.3);
  color: #fff;
  font-size: 1.25rem;
  font-weight: 700;
  box-shadow: 0 1rem 2.4rem rgba(0, 0, 0, 0.45);
}

.tv-toast {
  position: fixed;
  left: 50%;
  bottom: 7.8rem;
  transform: translateX(-50%);
  z-index: 60;
  padding: 0.8rem 1.6rem;
  border-radius: 0.9rem;
  background: rgba(10, 16, 30, 0.95);
  border: 0.08rem solid rgba(120, 150, 200, 0.32);
  color: #eaf1fc;
  font-size: 1.2rem;
  text-align: center;
  max-width: 72vw;
  box-shadow: 0 1rem 2.4rem rgba(0, 0, 0, 0.45);
}

.tv-toast--err {
  color: #ffb0b0;
  border-color: rgba(255, 120, 120, 0.45);
}

.tv-blocker {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1.4rem;
  background: rgba(4, 8, 16, 0.8);
  font-size: 1.5rem;
  color: #dfe9f8;
}

.tv-blocker p {
  margin: 0;
}
</style>
