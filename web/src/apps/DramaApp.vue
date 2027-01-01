<!--
  短剧（红果短剧，经服务器代理）。

  三段式：推荐/搜索列表 → 剧详情（简介 + 分集）→ 播放器。
  播放不是"点开就给 src"：上游分集是加密 + H.265 的，服务端要先转成 H.264 MP4
  （约 3-10 秒），所以播放器打开后先轮询 /api/drama/episodes/:id/playback，
  直到 state=ready 再把 streamUrl 交给 <video>。状态文案里说清楚在干什么，
  不让用户对着黑屏猜。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '@/components/Icon.vue'
import {
  ApiError,
  fetchDramaDetail,
  fetchDramaDiscover,
  fetchDramaPlayback,
  searchDramas,
  type DramaCard,
  type DramaDetailPayload,
  type DramaEpisode,
  type DramaList,
  type DramaPlayback,
} from '@/api'
import { useUi } from '@/stores/ui'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()

const ui = useUi()

type View = 'browse' | 'detail' | 'player'
type Detail = NonNullable<DramaDetailPayload['drama']>

const view = ref<View>('browse')

// ---------------------------------------------------------------- 列表与搜索

const cards = ref<DramaCard[]>([])
const listLoading = ref(false)
const listMoreLoading = ref(false)
const listCursor = ref<string | null>(null)
const listHasMore = ref(false)
const listDegraded = ref(false)
const listMessage = ref<string | null>(null)
/** 当前列表是推荐流还是搜索结果（决定刷新/加载更多时调哪个接口）。 */
const listMode = ref<'discover' | 'search'>('discover')
const query = ref('')
const activeKeyword = ref('')

/**
 * 列表请求序号。
 *
 * 打开应用时推荐流（约 5 秒）还没回来，用户就可能已经搜索了；或者上一次搜索还在路上就点了重试。
 * 旧响应后到会把新结果覆盖掉（标题写着「搜索结果」、列表却是推荐）——只应用最新一次请求的结果。
 * 翻页（more）沿用当前序号：若期间有新的非翻页请求，这次翻页的结果直接丢弃。
 */
let listSeq = 0

async function loadList(
  more: boolean,
  fetcher: (cursor?: string) => Promise<DramaList>,
  failMessage: string,
): Promise<void> {
  if (more) {
    if (!listCursor.value || listMoreLoading.value || listLoading.value) return
    listMoreLoading.value = true
  } else {
    listLoading.value = true
  }
  const seq = more ? listSeq : ++listSeq
  try {
    const res = await fetcher(more ? (listCursor.value ?? undefined) : undefined)
    if (seq !== listSeq) return
    if (more) cards.value = [...cards.value, ...res.items]
    else cards.value = res.items
    listCursor.value = res.cursor
    listHasMore.value = res.hasMore
    listDegraded.value = res.degraded
    listMessage.value = res.message
  } catch (err) {
    if (seq !== listSeq) return
    if (!more) cards.value = []
    ui.notify('error', failMessage, err instanceof Error ? err.message : undefined)
  } finally {
    if (seq === listSeq) {
      listLoading.value = false
      listMoreLoading.value = false
    }
  }
}

async function loadDiscover(more = false): Promise<void> {
  if (!more) listMode.value = 'discover'
  await loadList(more, fetchDramaDiscover, '短剧推荐加载失败')
}

async function runSearch(more = false): Promise<void> {
  const keyword = activeKeyword.value.trim()
  if (!keyword) return
  if (!more) {
    activeKeyword.value = keyword
    listMode.value = 'search'
  }
  const kw = keyword
  await loadList(more, (cursor) => searchDramas(kw, cursor), '搜索短剧失败')
}

function submitSearch(): void {
  const keyword = query.value.trim()
  if (!keyword) {
    cancelSearch()
    return
  }
  activeKeyword.value = keyword
  rememberSearch(keyword)
  void runSearch(false)
}

function cancelSearch(): void {
  query.value = ''
  if (listMode.value === 'search') {
    activeKeyword.value = ''
    void loadDiscover(false)
  }
}

function loadMore(): void {
  if (listMode.value === 'search') void runSearch(true)
  else void loadDiscover(true)
}

function retryList(): void {
  if (listMode.value === 'search') void runSearch(false)
  else void loadDiscover(false)
}

// ---------------------------------------------------------------- 观看进度与最近搜索（本地记录）

/** 每部剧存一条：看到哪一集、看到第几秒（参考 hongguo-open-player 的本地进度记忆）。 */
interface ProgressEntry {
  seriesId: string
  seriesTitle: string
  coverUrl: string | null
  episodeId: string
  episodeNumber: number
  episodeTitle: string
  seconds: number
  duration: number
  at: number
}

const PROGRESS_KEY = 'wl-drama-progress'
const LEGACY_RECENT_KEY = 'wl-drama-recent'
const SEARCHES_KEY = 'wl-drama-recent-searches'
const DEF_KEY = 'wl-drama-def'
const MAX_RECENT = 12

const progress = ref<Record<string, ProgressEntry>>({})
const recent = computed<ProgressEntry[]>(() =>
  Object.values(progress.value)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_RECENT),
)
const recentSearches = ref<string[]>([])

function persistProgress(): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress.value))
  } catch {
    /* 隐身模式/配额满：记录只是锦上添花，不打断播放 */
  }
}

function loadProgress(): void {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, ProgressEntry> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v && typeof v === 'object' && typeof (v as ProgressEntry).episodeId === 'string') {
            const e = v as ProgressEntry
            out[k] = { ...e, seconds: Number(e.seconds) || 0, duration: Number(e.duration) || 0, at: Number(e.at) || 0 }
          }
        }
        progress.value = out
        return
      }
    }
    // 兼容上一版只存了"最近观看"数组（没有秒数）的旧数据：搬过来后删掉旧键
    const legacyRaw = localStorage.getItem(LEGACY_RECENT_KEY)
    if (legacyRaw) {
      const legacy: unknown = JSON.parse(legacyRaw)
      if (Array.isArray(legacy)) {
        for (const item of legacy) {
          if (!item || typeof item !== 'object') continue
          const e = item as Partial<ProgressEntry>
          if (typeof e.seriesId !== 'string' || typeof e.episodeId !== 'string') continue
          progress.value[e.seriesId] = {
            seriesId: e.seriesId,
            seriesTitle: String(e.seriesTitle ?? ''),
            coverUrl: e.coverUrl ?? null,
            episodeId: e.episodeId,
            episodeNumber: Number(e.episodeNumber) || 0,
            episodeTitle: String(e.episodeTitle ?? ''),
            seconds: 0,
            duration: 0,
            at: Number(e.at) || 0,
          }
        }
        persistProgress()
        localStorage.removeItem(LEGACY_RECENT_KEY)
      }
    }
  } catch {
    progress.value = {}
  }
}

function saveProgress(entry: ProgressEntry): void {
  progress.value = { ...progress.value, [entry.seriesId]: entry }
  persistProgress()
}

function clearRecent(): void {
  progress.value = {}
  persistProgress()
}

function loadSearches(): void {
  try {
    const raw = localStorage.getItem(SEARCHES_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (Array.isArray(parsed)) recentSearches.value = parsed.filter((x): x is string => typeof x === 'string').slice(0, 10)
  } catch {
    recentSearches.value = []
  }
}

function rememberSearch(keyword: string): void {
  const next = [keyword, ...recentSearches.value.filter((k) => k !== keyword)].slice(0, 10)
  recentSearches.value = next
  try {
    localStorage.setItem(SEARCHES_KEY, JSON.stringify(next))
  } catch {
    /* 忽略 */
  }
}

function clearSearches(): void {
  recentSearches.value = []
  try {
    localStorage.removeItem(SEARCHES_KEY)
  } catch {
    /* 忽略 */
  }
}

function pickSearch(keyword: string): void {
  query.value = keyword
  submitSearch()
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// ---------------------------------------------------------------- 详情

const detail = ref<Detail | null>(null)
const detailLoading = ref(false)
const detailDegraded = ref(false)
const detailMessage = ref<string | null>(null)

async function openDetail(seriesId: string): Promise<void> {
  view.value = 'detail'
  detail.value = null
  detailDegraded.value = false
  detailMessage.value = null
  detailLoading.value = true
  stopPlayback()
  try {
    const res = await fetchDramaDetail(seriesId)
    if (res.degraded || !res.drama) {
      detailDegraded.value = res.degraded
      detailMessage.value = res.message
      return
    }
    detail.value = res.drama
    scheduleDetailWarm()
  } catch (err) {
    detailMessage.value = err instanceof Error ? err.message : '加载剧详情失败'
    detailDegraded.value = err instanceof ApiError && err.status === 0
  } finally {
    detailLoading.value = false
  }
}

function backToBrowse(): void {
  stopPlayback()
  view.value = 'browse'
}

function backToDetail(): void {
  const seriesId = detail.value?.id
  stopPlayback()
  if (seriesId) void openDetail(seriesId)
  else view.value = 'browse'
}

// ---------------------------------------------------------------- 播放

const currentSeries = ref<{ id: string; title: string; coverUrl: string | null } | null>(null)
const currentEp = ref<DramaEpisode | null>(null)
const currentEpIndex = ref(-1)
const playback = ref<DramaPlayback | null>(null)
const streamUrl = ref('')
const definition = ref(localStorage.getItem(DEF_KEY) || '480p')
const videoEl = ref<HTMLVideoElement | null>(null)
const stageEl = ref<HTMLDivElement | null>(null)
const videoError = ref<string | null>(null)
/** 这一集上次看到的秒数（loadedmetadata 时应用，应用完清零）。 */
const resumeSeconds = ref(0)

let pollSeq = 0
let pollTimer: number | undefined
let prefetchTimer: number | undefined
let detailWarmTimer: number | undefined
let lastProgressSave = 0

const episodeList = computed<DramaEpisode[]>(() => detail.value?.episodes ?? [])
const definitions = computed<string[]>(() => {
  const list = playback.value?.definitions ?? []
  if (list.length > 0) return list
  return ['360p', '480p', '540p', '720p', '1080p']
})
const hasPrev = computed(() => currentEpIndex.value > 0)
const hasNext = computed(() => currentEpIndex.value >= 0 && currentEpIndex.value < episodeList.value.length - 1)

/** 播放器里给用户看的状态文案。 */
const playerNotice = computed<string>(() => {
  if (videoError.value) return videoError.value
  const p = playback.value
  if (!p) return '正在准备播放…'
  if (p.state === 'ready') return ''
  if (p.state === 'failed') return p.message ?? p.error ?? '这一集暂时不能播放'
  if (p.state === 'queued') return '排队中，前面还有一集在转码…'
  if (p.state === 'transcoding') {
    const pct = p.progress > 0 ? ` ${p.progress}%` : ''
    return p.definition !== definition.value
      ? `正在转码 ${p.definition}${pct}…`
      : `正在转码 ${p.definition} 版本${pct}，首次播放需要几秒钟…`
  }
  return ''
})

const playerError = computed(() => Boolean(videoError.value) || playback.value?.state === 'failed')

function clearDetailWarm(): void {
  if (detailWarmTimer !== undefined) {
    window.clearTimeout(detailWarmTimer)
    detailWarmTimer = undefined
  }
}

/**
 * 打开剧详情后、用户看简介和选集的这一两秒，顺手让服务端把"最可能点开的那一集"
 * （上次看到的那集，没有就第一集）预热转好。用户点播放时多半已经 ready，
 * 不用对着转码提示等十几秒（NAS 上转一集约 16 秒）。
 */
function scheduleDetailWarm(): void {
  clearDetailWarm()
  const d = detail.value
  if (!d) return
  const saved = progress.value[d.id]
  const ep = d.episodes.find((e) => saved && e.id === saved.episodeId) ?? d.episodes.find((e) => e.playable)
  if (!ep) return
  detailWarmTimer = window.setTimeout(() => {
    detailWarmTimer = undefined
    if (view.value !== 'detail' || !detail.value) return
    void fetchDramaPlayback(ep.id, definition.value, { warm: true }).catch(() => {})
  }, 1200)
}

function stopPlayback(): void {
  // 离开/切集前先记下当前进度，再停播
  saveWatchPosition()
  clearDetailWarm()
  pollSeq += 1
  if (pollTimer !== undefined) {
    window.clearTimeout(pollTimer)
    pollTimer = undefined
  }
  if (prefetchTimer !== undefined) {
    window.clearTimeout(prefetchTimer)
    prefetchTimer = undefined
  }
  videoEl.value?.pause()
  playback.value = null
  streamUrl.value = ''
  videoError.value = null
}

function playEpisode(ep: DramaEpisode, def?: string): void {
  if (!ep.playable) {
    ui.notify('info', '这一集暂时不能播放')
    return
  }
  const list = episodeList.value
  if (list.every((e) => e.id !== ep.id)) return
  stopPlayback()
  currentEp.value = ep
  currentEpIndex.value = list.findIndex((e) => e.id === ep.id)
  view.value = 'player'
  if (def) definition.value = def
  const saved = progress.value[currentSeries.value?.id ?? '']
  resumeSeconds.value = saved && saved.episodeId === ep.id && saved.seconds > 3 ? saved.seconds : 0
  void askPlayback(pollSeq)
}

function changeDefinition(def: string): void {
  if (def === definition.value) return
  definition.value = def
  try {
    localStorage.setItem(DEF_KEY, def)
  } catch {
    /* 忽略 */
  }
  if (!currentEp.value) return
  stopPlayback()
  void askPlayback(pollSeq)
}

async function askPlayback(seq: number): Promise<void> {
  const ep = currentEp.value
  if (!ep) return
  if (definitions.value.includes(definition.value) === false) definition.value = definitions.value[0] ?? '480p'
  let info: DramaPlayback
  try {
    info = await fetchDramaPlayback(ep.id, definition.value)
  } catch (err) {
    if (seq !== pollSeq) return
    videoError.value = err instanceof Error ? err.message : '播放服务暂时不可用'
    return
  }
  if (seq !== pollSeq) return
  playback.value = info
  if (info.definition && info.definition !== definition.value) definition.value = info.definition
  if (info.state === 'ready' && info.streamUrl) {
    streamUrl.value = info.streamUrl
    rememberEpisodeStart()
    schedulePrefetchNext()
    void nextTick(() => {
      videoEl.value?.play().catch(() => {
        /* 浏览器拦了自动播放时保留控制条，用户点一下即可 */
      })
    })
    return
  }
  if (info.state === 'failed') return
  // queued / transcoding：1.2 秒后再问
  pollTimer = window.setTimeout(() => {
    void askPlayback(seq)
  }, 1200)
}

/** 刚切到某一集、画面还没出来时先把"最近观看"落到这一集（秒数沿用旧进度）。 */
function rememberEpisodeStart(): void {
  const ep = currentEp.value
  const series = currentSeries.value
  if (!ep || !series) return
  const prev = progress.value[series.id]
  saveProgress({
    seriesId: series.id,
    seriesTitle: series.title,
    coverUrl: series.coverUrl,
    episodeId: ep.id,
    episodeNumber: ep.number,
    episodeTitle: ep.title,
    seconds: resumeSeconds.value,
    duration: prev && prev.episodeId === ep.id ? prev.duration : 0,
    at: Date.now(),
  })
}

/** 从视频元素读当前进度并落盘；片尾 3 秒内算看完，秒数归零。 */
function saveWatchPosition(): void {
  const ep = currentEp.value
  const series = currentSeries.value
  if (!ep || !series) return
  const v = videoEl.value
  let seconds = 0
  let duration = 0
  if (v && Number.isFinite(v.duration) && v.duration > 0) {
    duration = Math.floor(v.duration)
    seconds = Math.floor(v.currentTime)
    if (seconds >= duration - 3) seconds = 0
  }
  // 还没加载出元数据（duration=0）时不要拿 0 秒覆盖掉已有的续播进度
  if (duration === 0) return
  saveProgress({
    seriesId: series.id,
    seriesTitle: series.title,
    coverUrl: series.coverUrl,
    episodeId: ep.id,
    episodeNumber: ep.number,
    episodeTitle: ep.title,
    seconds,
    duration,
    at: Date.now(),
  })
}

function onTimeUpdate(): void {
  const now = Date.now()
  if (now - lastProgressSave < 5000) return
  lastProgressSave = now
  saveWatchPosition()
}

function onVideoPause(): void {
  saveWatchPosition()
}

function onLoadedMetadata(): void {
  const v = videoEl.value
  if (!v) return
  const at = resumeSeconds.value
  resumeSeconds.value = 0
  if (at > 3 && Number.isFinite(v.duration) && v.duration > at + 3) {
    try {
      v.currentTime = at
      ui.notify('info', '已从上次位置继续', `第${currentEp.value?.number ?? ''}集 · ${formatClock(at)}`)
    } catch {
      /* 个别浏览器在 readyState 不足时设 currentTime 会抛错，忽略即可 */
    }
  }
}

function onVideoEnded(): void {
  // 播完这一集：进度归零，自动连播下一集
  resumeSeconds.value = 0
  saveWatchPosition()
  if (hasNext.value) playSibling(1)
}

/** 播起来之后悄悄让服务端把下一集转好：切下一集时多半已经 ready。 */
function schedulePrefetchNext(): void {
  if (prefetchTimer !== undefined) window.clearTimeout(prefetchTimer)
  prefetchTimer = window.setTimeout(() => {
    prefetchTimer = undefined
    const next = episodeList.value[currentEpIndex.value + 1]
    if (!next?.playable) return
    // warm=1：只预热；用户点了别的集时服务端会立刻取消它，给真实请求让出转码位。
    void fetchDramaPlayback(next.id, definition.value, { warm: true }).catch(() => {})
  }, 2500)
}

function playSibling(delta: number): void {
  const list = episodeList.value
  const idx = currentEpIndex.value + delta
  if (idx < 0 || idx >= list.length) return
  const ep = list[idx]!
  playEpisode(ep)
}

function onVideoError(): void {
  // 视频元素报错时先别急着下结论：media error 可能是转码缓存被清理、文件不在
  // 或服务端重启了。给一句可操作的话，而不是让画面停在黑屏。
  videoError.value = '视频加载失败，点「重试」再试一次'
}

function retryPlayback(): void {
  if (!currentEp.value) return
  stopPlayback()
  void askPlayback(pollSeq)
}

// 详情页点集数 / 最近观看点进来
function playFromDetail(ep: DramaEpisode): void {
  if (!detail.value) return
  currentSeries.value = { id: detail.value.id, title: detail.value.title, coverUrl: detail.value.coverUrl }
  playEpisode(ep)
}

function resumeRecent(entry: ProgressEntry): void {
  currentSeries.value = { id: entry.seriesId, title: entry.seriesTitle, coverUrl: entry.coverUrl }
  void openDetail(entry.seriesId).then(() => {
    const list = detail.value?.episodes ?? []
    const ep = list.find((e) => e.id === entry.episodeId) ?? list[0]
    if (ep && detail.value) {
      currentSeries.value = { id: detail.value.id, title: detail.value.title, coverUrl: detail.value.coverUrl }
      playEpisode(ep)
    }
  })
}

function onDefinitionChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  changeDefinition(value)
}

function toggleFullscreen(): void {
  const el = stageEl.value as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null
  if (!el) return
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {})
  } else if (el.requestFullscreen) {
    void el.requestFullscreen().catch(() => {})
  } else {
    el.webkitRequestFullscreen?.()
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
}

/** 播放器快捷键（对齐参考项目 hongguo-open-player / 移动端播放器习惯）。 */
function onKeydown(e: KeyboardEvent): void {
  if (view.value !== 'player' || isTypingTarget(e.target)) return
  const v = videoEl.value
  if (!v) return
  const key = e.key
  if (key === ' ' || key === 'k' || key === 'K') {
    e.preventDefault()
    if (v.paused) void v.play().catch(() => {})
    else v.pause()
  } else if (key === 'ArrowLeft') {
    e.preventDefault()
    v.currentTime = Math.max(0, v.currentTime - 5)
  } else if (key === 'ArrowRight') {
    e.preventDefault()
    v.currentTime = Math.min(Number.isFinite(v.duration) ? v.duration : v.currentTime + 5, v.currentTime + 5)
  } else if (key === 'ArrowUp' || key === 'PageUp') {
    e.preventDefault()
    if (hasPrev.value) playSibling(-1)
  } else if (key === 'ArrowDown' || key === 'PageDown') {
    e.preventDefault()
    if (hasNext.value) playSibling(1)
  } else if (key === 'f' || key === 'F') {
    e.preventDefault()
    toggleFullscreen()
  } else if (key === 'm' || key === 'M') {
    e.preventDefault()
    v.muted = !v.muted
  }
}

function episodeLabel(number: number): string {
  return `第${number}集`
}

function formatHeat(heat: number): string {
  if (!Number.isFinite(heat) || heat <= 0) return ''
  if (heat >= 100_000_000) return `${(heat / 100_000_000).toFixed(1)} 亿热度`
  if (heat >= 10_000) return `${(heat / 10_000).toFixed(1)} 万热度`
  return `${heat} 热度`
}

function hideBrokenImage(event: Event): void {
  const el = event.target as HTMLImageElement | null
  if (el) el.style.display = 'none'
}

loadProgress()
loadSearches()
void loadDiscover(false)

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopPlayback()
})
</script>

<template>
  <div class="drama-app">
    <!-- 顶栏 -->
    <header class="topbar">
      <template v-if="view === 'browse'">
        <div class="brand"><Icon name="video" :size="18" /><span>短剧</span></div>
        <form class="searchbox" @submit.prevent="submitSearch">
          <Icon name="search" :size="15" class="search-icon" />
          <input
            v-model="query"
            class="wl-input search-input"
            type="search"
            maxlength="40"
            placeholder="搜剧名、题材，比如：老板"
            enterkeyhint="search"
          />
          <button v-if="query" type="button" class="wl-icon-btn" title="清空搜索" @click="cancelSearch">
            <Icon name="close" :size="14" />
          </button>
          <button type="submit" class="wl-btn wl-btn--primary search-btn">搜索</button>
        </form>
      </template>
      <template v-else>
        <button class="wl-icon-btn" title="返回" @click="view === 'player' ? backToDetail() : backToBrowse()">
          <Icon name="arrow-left" :size="16" />
        </button>
        <div class="topbar-title">
          {{
            view === 'player'
              ? `${currentSeries?.title ?? ''} · ${currentEp ? episodeLabel(currentEp.number) : ''}`
              : (detail?.title ?? '剧详情')
          }}
        </div>
        <button class="wl-icon-btn" title="刷新" @click="view === 'detail' && detail ? openDetail(detail.id) : null" v-if="view === 'detail'">
          <Icon name="refresh" :size="15" :class="{ spin: detailLoading }" />
        </button>
      </template>
    </header>

    <!-- 浏览：推荐 + 最近观看 + 搜索 -->
    <main v-if="view === 'browse'" class="panel">
      <div v-if="listMode === 'discover' && recentSearches.length > 0 && !query" class="recent-searches">
        <span class="rs-label">最近搜索</span>
        <button v-for="k in recentSearches" :key="k" class="rs-chip" @click="pickSearch(k)">{{ k }}</button>
        <button class="wl-icon-btn rs-clear" title="清空最近搜索" @click="clearSearches">
          <Icon name="trash" :size="13" />
        </button>
      </div>

      <section v-if="recent.length > 0 && listMode === 'discover'" class="recent">
        <div class="section-head">
          <h3>最近观看</h3>
          <button class="wl-icon-btn" title="清空最近观看" @click="clearRecent">
            <Icon name="trash" :size="14" />
          </button>
        </div>
        <div class="recent-list">
          <button v-for="r in recent" :key="r.seriesId" class="recent-item" @click="resumeRecent(r)">
            <span class="recent-cover">
              <img v-if="r.coverUrl" :src="r.coverUrl" alt="" loading="lazy" @error="hideBrokenImage" />
              <span class="fallback">{{ r.seriesTitle.slice(0, 1) }}</span>
            </span>
            <span class="recent-text">
              <span class="recent-title">{{ r.seriesTitle }}</span>
              <span class="recent-sub">
                {{ episodeLabel(r.episodeNumber) }}<template v-if="r.seconds > 3"> · {{ formatClock(r.seconds) }}</template>
              </span>
            </span>
          </button>
        </div>
      </section>

      <div class="section-head">
        <h3>{{ listMode === 'search' ? `「${activeKeyword}」的搜索结果` : '推荐' }}</h3>
        <span v-if="listMode === 'search'" class="wl-badge">按首播/综合排序</span>
      </div>

      <div v-if="listDegraded" class="notice notice--error">
        <span>{{ listMessage ?? '短剧源暂时连不上，稍后再试' }}</span>
        <button class="wl-btn" @click="retryList">重试</button>
      </div>
      <div v-else-if="listLoading && cards.length === 0" class="state">
        <span class="dot-spinner" />正在加载…
      </div>
      <div v-else-if="cards.length === 0" class="state">
        {{ listMode === 'search' ? '没有搜到相关的剧，换个关键词试试' : '暂时没有推荐内容' }}
      </div>

      <div v-if="!listDegraded && cards.length > 0" class="grid">
        <button v-for="c in cards" :key="c.id" class="card" @click="openDetail(c.id)">
          <span class="poster">
            <img v-if="c.coverUrl" :src="c.coverUrl" alt="" loading="lazy" @error="hideBrokenImage" />
            <span class="fallback">{{ c.title.slice(0, 1) }}</span>
          </span>
          <span class="card-title">{{ c.title }}</span>
          <span class="card-meta">{{ c.episodeCount > 0 ? `共 ${c.episodeCount} 集` : '' }}</span>
        </button>
      </div>

      <div v-if="!listDegraded && listHasMore" class="more">
        <button class="wl-btn" :disabled="listMoreLoading" @click="loadMore">
          {{ listMoreLoading ? '加载中…' : '加载更多' }}
        </button>
      </div>
    </main>

    <!-- 详情 -->
    <main v-else-if="view === 'detail'" class="panel detail">
      <div v-if="detailLoading" class="state"><span class="dot-spinner" />正在加载剧详情…</div>
      <div v-else-if="!detail" class="state notice--error">
        <span>{{ detailMessage ?? '这部剧暂时取不到（可能已下架）' }}</span>
        <button class="wl-btn" @click="backToBrowse">回到推荐</button>
      </div>
      <template v-else>
        <section class="hero">
          <span class="poster poster--hero">
            <img v-if="detail.coverUrl" :src="detail.coverUrl" alt="" @error="hideBrokenImage" />
            <span class="fallback">{{ detail.title.slice(0, 1) }}</span>
          </span>
          <div class="hero-info">
            <h2 class="hero-title">{{ detail.title }}</h2>
            <div class="chips">
              <span v-if="detail.rightText || detail.episodeCount > 0" class="wl-badge">
                {{ detail.rightText || `全 ${detail.episodeCount} 集` }}
              </span>
              <span v-if="formatHeat(detail.heat)" class="wl-badge">{{ formatHeat(detail.heat) }}</span>
              <span v-for="t in detail.tags" :key="t" class="wl-badge">{{ t }}</span>
            </div>
            <div v-if="detail.seasons.length > 1" class="seasons">
              <span class="seasons-label">全季</span>
              <button
                v-for="s in detail.seasons"
                :key="s.id"
                class="wl-btn season-btn"
                :class="{ 'season-btn--on': s.current }"
                :disabled="s.current"
                :title="s.title"
                @click="openDetail(s.id)"
              >
                第{{ s.index }}季
              </button>
            </div>
            <p v-if="detail.description" class="hero-desc">{{ detail.description }}</p>
          </div>
        </section>

        <div class="section-head">
          <h3>选集</h3>
          <span class="hint">共 {{ detail.episodes.length }} 集 · 点集数直接播放</span>
        </div>
        <div class="episodes">
          <button
            v-for="ep in detail.episodes"
            :key="ep.id"
            class="ep-btn"
            :class="{ 'ep-btn--disabled': !ep.playable }"
            :disabled="!ep.playable"
            :title="ep.title"
            @click="playFromDetail(ep)"
          >
            {{ ep.number }}
          </button>
        </div>
      </template>
    </main>

    <!-- 播放 -->
    <main v-else class="panel player">
      <div ref="stageEl" class="stage">
        <video
          v-show="streamUrl && !playerError"
          ref="videoEl"
          class="video"
          :src="streamUrl || undefined"
          controls
          playsinline
          preload="auto"
          @timeupdate="onTimeUpdate"
          @loadedmetadata="onLoadedMetadata"
          @pause="onVideoPause"
          @ended="onVideoEnded"
          @error="onVideoError"
        ></video>

        <div
          v-if="!playerError && playback && (playback.state === 'transcoding' || playback.state === 'queued')"
          class="stage-bar"
          aria-hidden="true"
        >
          <span :style="{ width: (playback.progress || 0) + '%' }" />
        </div>

        <div v-if="playerNotice" class="stage-cover" :class="{ 'stage-cover--error': playerError }">
          <template v-if="!playerError">
            <span class="dot-spinner" />
            <p class="stage-text">{{ playerNotice }}</p>
            <p class="stage-sub">服务端正在把这一集转成浏览器能直接播的格式</p>
          </template>
          <template v-else>
            <Icon name="alert" :size="26" />
            <p class="stage-text">{{ playerNotice }}</p>
            <button class="wl-btn" @click="retryPlayback">重试</button>
          </template>
        </div>
      </div>

      <div class="player-bar">
        <div class="player-info">
          <span class="player-ep">{{ currentEp ? episodeLabel(currentEp.number) : '' }}</span>
          <span class="player-sub">{{ currentEp?.title && currentEp.title !== episodeLabel(currentEp.number) ? currentEp.title : '' }}</span>
        </div>
        <span class="player-keys" aria-hidden="true">空格 播放 · ← → 5 秒 · ↑ ↓ 切集 · F 全屏 · M 静音</span>
        <div class="player-actions">
          <select class="wl-input def-select" :value="definition" aria-label="清晰度" @change="onDefinitionChange">
            <option v-for="d in definitions" :key="d" :value="d">{{ d }}</option>
          </select>
          <button class="wl-btn" :disabled="!hasPrev" @click="playSibling(-1)">上一集</button>
          <button class="wl-btn wl-btn--primary" :disabled="!hasNext" @click="playSibling(1)">
            下一集<Icon name="skip-next" :size="14" />
          </button>
        </div>
      </div>
    </main>
  </div>
</template>

<style scoped>
.drama-app {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--surface-0);
  color: var(--text);
  font-size: var(--fs-body);
}

/* ---------------- 顶栏 */

.topbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3);
  border-bottom: 1px solid var(--line-hair);
  background: var(--surface-1);
}

.brand {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: var(--fs-subtitle);
  white-space: nowrap;
  color: var(--text);
}

.searchbox {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-left: var(--space-2);
}

.search-icon {
  flex: none;
  color: var(--text-tertiary);
}

.search-input {
  flex: 1;
  min-width: 0;
}

.search-btn {
  flex: none;
}

.topbar-title {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  font-size: var(--fs-subtitle);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ---------------- 面板通用 */

.panel {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-3) var(--space-4) var(--space-5);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.section-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.section-head h3 {
  margin: 0;
  font-size: var(--fs-subtitle);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.section-head .hint {
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.section-head .wl-icon-btn {
  margin-left: auto;
}

.state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-3);
  color: var(--text-tertiary);
  font-size: var(--fs-body);
  text-align: center;
  flex-wrap: wrap;
}

.notice {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
}

.notice--error {
  background: var(--danger-soft);
  color: var(--danger);
  flex-wrap: wrap;
  justify-content: space-between;
}

.notice--error .wl-btn {
  color: var(--text);
}

/* ---------------- 最近观看 */

.recent {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.recent-list {
  display: flex;
  gap: var(--space-2);
  overflow-x: auto;
  padding-bottom: 2px;
}

.recent-item {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 178px;
  padding: 6px;
  border-radius: var(--radius);
  border: 1px solid var(--border-subtle);
  background: var(--surface-1);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}

.recent-item:hover {
  border-color: var(--border-strong);
  background: var(--surface-2);
}

.recent-cover,
.poster {
  position: relative;
  flex: none;
  overflow: hidden;
  background: linear-gradient(150deg, var(--accent-soft), var(--surface-3));
  border-radius: var(--radius-sm);
}

.recent-cover {
  width: 38px;
  height: 52px;
}

.recent-cover img,
.poster img {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fallback {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  font-weight: 600;
  color: var(--accent);
  text-transform: uppercase;
}

.recent-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.recent-title {
  font-size: var(--fs-caption);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recent-sub {
  font-size: 11px;
  color: var(--text-tertiary);
}

/* ---------------- 卡片网格 */

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(124px, 1fr));
  gap: var(--space-3);
}

.card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}

.card .poster {
  width: 100%;
  aspect-ratio: 3 / 4.4;
  border: 1px solid var(--border-subtle);
  transition: transform var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
}

.card:hover .poster {
  transform: translateY(-2px);
  border-color: var(--accent-line);
}

.card-title {
  font-size: var(--fs-body);
  line-height: var(--lh-tight);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.card-meta {
  font-size: 11px;
  color: var(--text-tertiary);
  min-height: 14px;
}

.more {
  display: flex;
  justify-content: center;
  padding-top: var(--space-2);
}

/* ---------------- 详情 */

.hero {
  display: flex;
  gap: var(--space-4);
  align-items: flex-start;
}

.poster--hero {
  width: 112px;
  aspect-ratio: 3 / 4.4;
  border: 1px solid var(--border-subtle);
}

.hero-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.hero-title {
  margin: 0;
  font-size: var(--fs-title);
  line-height: var(--lh-tight);
  overflow-wrap: anywhere;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.hero-desc {
  margin: 0;
  font-size: var(--fs-body);
  color: var(--text-secondary);
  line-height: var(--lh);
  overflow-wrap: anywhere;
}

.episodes {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(54px, 1fr));
  gap: var(--space-2);
}

.ep-btn {
  height: 38px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-1);
  color: var(--text);
  font-size: var(--fs-body);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
}

.ep-btn:hover:not(:disabled) {
  background: var(--accent-soft);
  border-color: var(--accent-line);
  color: var(--accent);
}

.ep-btn--disabled {
  color: var(--text-disabled);
  cursor: not-allowed;
}

/* ---------------- 最近搜索 */

.recent-searches {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

.rs-label {
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
  white-space: nowrap;
}

.rs-chip {
  max-width: 160px;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-1);
  color: var(--text-secondary);
  font-size: var(--fs-caption);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.rs-chip:hover {
  border-color: var(--accent-line);
  color: var(--accent);
  background: var(--accent-soft);
}

.rs-clear {
  margin-left: 2px;
}

/* ---------------- 全季切换 */

.seasons {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.seasons-label {
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
  white-space: nowrap;
}

.season-btn {
  height: 26px;
  padding: 0 10px;
  font-size: var(--fs-caption);
}

.season-btn--on {
  border-color: var(--accent-line);
  background: var(--accent-soft);
  color: var(--accent);
  opacity: 1;
  cursor: default;
}

/* ---------------- 播放器 */

.player {
  padding: 0;
  gap: 0;
  overflow: hidden;
}

.stage {
  position: relative;
  flex: 1;
  min-height: 0;
  background: #000;
  display: flex;
  align-items: center;
  justify-content: center;
}

.video {
  width: 100%;
  height: 100%;
  max-height: 100%;
  object-fit: contain;
  background: #000;
}

.stage-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: var(--border);
  z-index: 2;
}

.stage-bar span {
  display: block;
  height: 100%;
  background: var(--accent);
  transition: width 0.3s linear;
}

.stage-cover {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-4);
  text-align: center;
  background: var(--surface-0);
  color: var(--text-secondary);
}

.stage-cover--error {
  color: var(--danger);
}

.stage-text {
  margin: 0;
  font-size: var(--fs-body);
  font-weight: 600;
  color: var(--text);
  overflow-wrap: anywhere;
}

.stage-cover--error .stage-text {
  color: var(--danger);
}

.stage-sub {
  margin: 0;
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
}

.player-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--line-hair);
  background: var(--surface-1);
  flex-wrap: wrap;
}

.player-info {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
}

.player-ep {
  font-weight: 600;
  font-size: var(--fs-subtitle);
  white-space: nowrap;
}

.player-sub {
  min-width: 0;
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.player-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.def-select {
  width: auto;
  min-width: 76px;
}

.player-keys {
  display: none;
  font-size: 11px;
  color: var(--text-tertiary);
  white-space: nowrap;
}

@media (min-width: 820px) {
  .player-keys {
    display: inline;
  }
}

.stage:fullscreen,
.stage:-webkit-full-screen {
  width: 100vw;
  height: 100vh;
}

.stage:fullscreen .video {
  max-height: 100vh;
}

/* ---------------- 小动效 */

.dot-spinner {
  width: 14px;
  height: 14px;
  flex: none;
  border-radius: 50%;
  border: 2px solid var(--border-strong);
  border-top-color: var(--accent);
  animation: drama-spin 0.8s linear infinite;
}

.spin {
  animation: drama-spin 0.8s linear infinite;
}

@keyframes drama-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ---------------- 窄屏适配（手机竖屏 / 窄窗口） */

@media (max-width: 560px) {
  .topbar {
    flex-wrap: wrap;
    padding: var(--space-2);
  }

  .searchbox {
    order: 3;
    flex-basis: 100%;
    margin-left: 0;
  }

  .panel {
    padding: var(--space-2) var(--space-3) var(--space-4);
  }

  .grid {
    grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
    gap: var(--space-2);
  }

  .hero {
    gap: var(--space-3);
  }

  .poster--hero {
    width: 84px;
  }

  .episodes {
    grid-template-columns: repeat(auto-fill, minmax(48px, 1fr));
  }

  .player-actions {
    flex-basis: 100%;
  }

  .player-actions .wl-btn {
    flex: 1;
  }
}
</style>
