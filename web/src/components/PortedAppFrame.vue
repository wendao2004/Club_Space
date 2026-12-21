<script setup lang="ts">
/**
 * 移植应用的窗口宿主（iframe）。
 *
 * 数据表与文档都是**独立构建的静态产物**，不是 Vue 组件：它们各自是几十上百个
 * 文件的 vanilla JS 应用，自己管 `#app` 根节点、自己挂全局键盘监听和 canvas。
 * 硬塞进 Vue 的组件树，等于让两套东西争夺同一棵 DOM 的所有权 —— 改一次上游
 * 就要跟着改一次。所以这里只做一件事：一个占满窗口的同源 iframe。
 *
 * 同源是关键：会话 cookie 照常带，`/api/<name>/*` 直接可用，不需要在父子之间
 * 传 token，也不需要在两套路由之间做桥。
 *
 * 代价是主题不跟随桌面（它们有自己的亮/暗切换，存在各自的 localStorage），
 * 以及 iframe 内的弹窗不会超出窗口边界 —— 对满屏应用都可以接受。
 *
 * 同源 iframe 还必须能识别"产物没构建"：后端对未构建的 `/<name>/` 返回 404
 * （见 index.ts 的 setNotFoundHandler），这里据此给出说明，而不是留一个白窗口。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'

const props = defineProps<{
  /** 必须带尾斜杠：产物里的资源是 './assets/...'，少了斜杠会算到上一级去。 */
  src: string
  title: string
  icon: string
  /** 产物缺失时提示的命令。 */
  buildCmd: string
  /**
   * 打开时顺带交给应用的文件（应用内相对路径，如 `@node/<id>/报告.docx`）。
   *
   * 走 `?file=`，由共用垫片 `/club/puter-club.js` 翻译成上游的桌面投递契约
   * （`ui.onItemsOpened`）。空串表示"打开应用首页"。
   */
  file?: string
  /** 附加查询参数（例如表格的 `lang=zh-Hans`）。 */
  query?: Record<string, string>
  /**
   * 正在打开的那个文件（文件区里的节点）。只用于"只读打开"时提供下载原件的
   * 出口 —— 应用把文件判成只读时，用户唯一的正经下一步就是下载后用本地软件改。
   */
  download?: { id: string; name: string } | null
}>()

const state = ref<'probing' | 'ready' | 'missing'>('probing')

/** 应用界面里已经发生、需要用户知道的事（只读打开 / 文件没被接收）。 */
type Notice =
  | { kind: 'readonly'; features: string[] }
  | { kind: 'unhandled' }
const notice = ref<Notice | null>(null)

const frameRef = ref<HTMLIFrameElement | null>(null)

/* ---------------------------------------------------------------- 窄屏垫片
 *
 * 移植应用各自带了移动端断点，但断点之间仍有缝隙（例如 768px 平板正好落在
 * 桌面版式里，ribbon 还被 overflow:hidden 裁着），少数弹层也没有给矮横屏
 * 限高。宿主在 iframe 里注入一小段防御性样式，只在 iframe 窄/矮时生效：
 *   - 只补上游没写的属性（:where() 零优先级，上游规则永远优先）；
 *   - 桌面宽窗口不注入、不改变上游任何既有响应式行为；
 *   - 760–900 的平板宽度让文档/笔记的 ribbon 能横向滑动，不再裁掉按钮；
 *   - 窄屏/矮屏兜底禁止 body 横向溢出，弹层限制在视口内并可内部滚动。
 * 注入发生在 iframe 的 load 之后，随 iframe 尺寸变化自动启用或移除。
 */
const MOBILE_SHIM_ID = 'wl-ported-mobile-shim'
const MOBILE_SHIM_CSS = `
@media (min-width: 701px) and (max-width: 900px) {
  .app .ribbon-panel,
  .ed-ribbon .ribbon-panel {
    overflow-x: auto;
    overflow-y: hidden;
  }
}
@media (max-width: 820px), (max-height: 520px) {
  html,
  body {
    overflow-x: hidden;
    overflow-x: clip;
  }
  :where(#app, .app, .app-shell, .shell, .workspace) {
    max-width: 100%;
    min-width: 0;
  }
  :where(dialog, [role='dialog'], .modal-panel, .dialog, .picker, .sheet) {
    max-width: calc(100vw - 12px);
    max-height: calc(100dvh - 12px);
  }
  :where(.dialog-footer, .modal-footer, .modal__foot, .modal__foot-right, .actions) {
    flex-wrap: wrap;
  }
}
@media (max-height: 520px) {
  :where(dialog, [role='dialog'], .modal-panel, .dialog, .picker, .sheet) {
    max-height: calc(100dvh - 12px);
    overflow-y: auto;
  }
}
`

/** iframe 当前是否处于手机/平板/矮横屏尺度；宽桌面窗口不启用垫片。 */
function isNarrowFrame(el: HTMLIFrameElement): boolean {
  try {
    return el.clientWidth <= 900 || el.clientHeight <= 520
  } catch {
    return false
  }
}

function syncMobileShim(): void {
  const frame = frameRef.value
  if (!frame) return
  let doc: Document | null = null
  try {
    doc = frame.contentDocument
  } catch {
    return
  }
  if (!doc?.head) return
  const enabled = isNarrowFrame(frame)
  const existing = doc.getElementById(MOBILE_SHIM_ID)
  if (enabled && !existing) {
    const style = doc.createElement('style')
    style.id = MOBILE_SHIM_ID
    style.textContent = MOBILE_SHIM_CSS
    doc.head.appendChild(style)
  } else if (!enabled && existing) {
    existing.remove()
  }
}

let frameResizeObserver: ResizeObserver | null = null
let observedFrame: HTMLIFrameElement | null = null

function observeFrame(): void {
  const frame = frameRef.value
  if (observedFrame === frame) return
  frameResizeObserver?.disconnect()
  frameResizeObserver = null
  observedFrame = frame
  if (!frame) return
  if (typeof ResizeObserver !== 'undefined') {
    frameResizeObserver = new ResizeObserver(() => syncMobileShim())
    frameResizeObserver.observe(frame)
  }
}

/** 真正塞进 iframe 的地址：`?file=` 与附加参数都在这里拼。 */
const frameSrc = computed(() => {
  const params = new URLSearchParams()
  if (props.file) params.set('file', props.file)
  for (const [k, v] of Object.entries(props.query ?? {})) {
    if (v) params.set(k, v)
  }
  const qs = params.toString()
  return qs ? `${props.src}?${qs}` : props.src
})

/**
 * 读应用自己的界面，判断它把文件开成了什么状态。
 *
 * 为什么宿主需要看一眼：.docx 里出现编辑器还不能无损保存的内容（文本框、
 * 图表、修订记录……）时，上游**故意**只读打开 —— 宁可不能改，也不能保存一次
 * 就把那些内容毁掉。这是对的，但界面上只有一行英文小字，用户看到的是
 * "打开了，但什么都改不了"。这条横幅把这个事实翻成中文说清楚，并给出下载出口。
 *
 * 判定只看两处稳定的语义结构（不是抓 class 名拼字符串）：上游的只读提示里
 * 一定有一句 "read-only"，以及 `details.preview-features` 那个可折叠列表。
 */
function scanReadOnly(): void {
  const doc = frameRef.value?.contentDocument
  if (!doc) return
  if (notice.value?.kind === 'readonly') return
  const details = doc.querySelector('details.preview-features')
  const sentence = [...doc.querySelectorAll('p')].some((n) => /read-only/i.test(n.textContent ?? ''))
  if (!details && !sentence) return
  const features = [...doc.querySelectorAll('details.preview-features li')]
    .map((li) => (li.textContent ?? '').trim())
    .filter(Boolean)
  notice.value = { kind: 'readonly', features }
}

let scanTimer = 0

/** 打开后盯着看一阵：文档解析是异步的，界面出来不等于提示已经渲染。 */
function watchReadOnly(): void {
  stopWatching()
  let rounds = 0
  scanTimer = window.setInterval(() => {
    scanReadOnly()
    if (notice.value?.kind === 'readonly' || ++rounds > 24) stopWatching()
  }, 800)
}

function stopWatching(): void {
  if (scanTimer) window.clearInterval(scanTimer)
  scanTimer = 0
}

/** iframe 文档就绪：开始读状态，注入窄屏垫片并监听尺寸变化。 */
function onFrameLoad(): void {
  watchReadOnly()
  syncMobileShim()
  observeFrame()
}

/** 垫片会告诉我们文件有没有真的被应用接收（见 puter-club.js 的 reportLaunch）。 */
function onMessage(event: MessageEvent): void {
  if (event.source !== frameRef.value?.contentWindow) return
  const data = event.data as { type?: string; ok?: boolean } | null
  if (!data || data.type !== 'wl-launch') return
  if (data.ok === false) notice.value = { kind: 'unhandled' }
}

window.addEventListener('message', onMessage)
window.addEventListener('resize', syncMobileShim)

async function probe(): Promise<void> {
  state.value = 'probing'
  try {
    // 探的是**裸地址**：带 `?file=` 的请求一样会回页面，但探活只关心
    // "这个产物建出来了吗"，不该因为某个文件被删了就报"还没构建"。
    const res = await fetch(props.src, { headers: { accept: 'text/html' } })
    state.value = res.ok ? 'ready' : 'missing'
  } catch {
    state.value = 'missing'
  }
}

/** 换文件就重新判断一次：上一份的只读结论不能带到下一份上。 */
watch(
  () => props.file,
  () => {
    notice.value = null
    stopWatching()
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  window.removeEventListener('resize', syncMobileShim)
  frameResizeObserver?.disconnect()
  frameResizeObserver = null
  observedFrame = null
  stopWatching()
})

probe()
watch(() => props.src, probe)
</script>

<template>
  <div class="ported">
    <!--
      只读 / 没接收的横幅。放在 iframe 上面而不是盖住它：用户要能一边看提示
      一边看文件内容，而不是先关掉提示才能继续。
    -->
    <div v-if="notice" class="ported__notice" :class="`ported__notice--${notice.kind}`">
      <Icon :name="notice.kind === 'readonly' ? 'eye' : 'alert'" :size="16" />
      <div class="ported__notice-body">
        <strong v-if="notice.kind === 'readonly'">只读打开</strong>
        <strong v-else>这个应用没有接收这份文件</strong>

        <template v-if="notice.kind === 'readonly'">
          <span>
            文件里有 {{ notice.features.length }} 处内容这个编辑器暂时还不能无损保存，所以只读打开 ——
            原文件不会被改动。要修改请下载后用本地软件。
          </span>
          <details v-if="notice.features.length">
            <summary>具体是哪些</summary>
            <ul>
              <li v-for="f in notice.features" :key="f">{{ f }}</li>
            </ul>
          </details>
        </template>
        <span v-else>
          它可能不支持这种格式。回文件管理器右键「打开方式」换一个应用，或者直接把文件拖到目标应用窗口上。
        </span>
      </div>

      <a
        v-if="notice.kind === 'readonly' && download"
        class="wl-btn ported__notice-btn"
        :href="`/api/files/${download.id}/download`"
        :download="download.name"
      >
        下载原件
      </a>
      <button class="wl-btn ported__notice-btn" @click="notice = null">知道了</button>
    </div>

    <iframe
      v-if="state === 'ready'"
      ref="frameRef"
      class="ported__frame"
      :src="frameSrc"
      :title="title"
      allow="clipboard-read; clipboard-write"
      @load="onFrameLoad"
    />


    <div v-else-if="state === 'missing'" class="ported__hint">
      <span class="ported__icon"><Icon :name="icon" :size="28" /></span>
      <h2 class="ported__title">{{ title }}还没构建</h2>
      <p class="ported__sub">这个应用是独立打包的静态产物，需要先构建一次：</p>
      <code class="ported__code">{{ buildCmd }}</code>
      <p class="ported__sub">
        产物会落到 <code>server/public/apps/</code>，重启服务后刷新本页即可。
      </p>
    </div>

    <div v-else class="ported__hint">
      <span class="ported__icon"><Icon :name="icon" :size="28" /></span>
      <p class="ported__sub">正在打开{{ title }}…</p>
    </div>
  </div>
</template>

<style scoped>
.ported {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--surface-1);
  color: var(--text);
}

/* ---------------------------------------------------------------- 状态横幅 */

.ported__notice {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  flex: none;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.ported__notice--readonly {
  background: color-mix(in srgb, var(--accent) 10%, var(--surface-2));
}

.ported__notice--unhandled {
  background: color-mix(in srgb, var(--danger) 12%, var(--surface-2));
}

.ported__notice-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.ported__notice-body strong {
  color: var(--text);
  font-size: 12.5px;
  font-weight: 600;
}

.ported__notice-body details summary {
  cursor: pointer;
  color: var(--text-tertiary);
}

.ported__notice-body ul {
  margin: 2px 0 0;
  padding-left: 18px;
  max-height: 96px;
  overflow: auto;
}

.ported__notice-btn {
  flex: none;
  text-decoration: none;
  white-space: nowrap;
}

.ported__frame {
  display: block;
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
  border: 0;
  background: var(--surface-1);
}

.ported__hint {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-6);
  height: 100%;
  overflow: auto;
}

.ported__icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 12px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.ported__title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
}

.ported__sub {
  margin: 0;
  max-width: 46ch;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-secondary);
}

.ported__code {
  padding: 6px 10px;
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border);
}
</style>
