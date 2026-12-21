<!--
  打字背单词。

  玩法参考 qwerty-learner（GPL-3，代码没搬只借鉴交互）：逐词显示，键盘
  输入，打错必须重打该词 —— 保住肌肉记忆的正确性。进度与错题本存服务端，
  换设备接着练。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'
import { api, type TypingProgress, type TypingWrong } from '@/api'
import { TYPING_DICTS, type TypingDict, type TypingWord } from '@/lib/dicts'
import { useUi } from '@/stores/ui'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()

const ui = useUi()

// ---------------------------------------------------------------- 状态

const progress = ref<TypingProgress[]>([])
const wrong = ref<TypingWrong[]>([])
const loading = ref(true)

type Mode = 'home' | 'practice'
const mode = ref<Mode>('home')
const currentDict = ref<TypingDict | null>(null)
const currentChapter = ref(0)

async function loadAll(): Promise<void> {
  loading.value = true
  try {
    const [p, w] = await Promise.all([api.typing.progress(), api.typing.wrong()])
    progress.value = p.progress
    wrong.value = w.wrong
  } catch (err) {
    ui.notify('error', '打字练习', err instanceof Error ? err.message : '加载失败')
  } finally {
    loading.value = false
  }
}

function positionOf(dictId: string, chapter: number): number {
  return progress.value.find((p) => p.dict === dictId && p.chapter === chapter)?.position ?? 0
}

// ---------------------------------------------------------------- 练习

const words = computed<TypingWord[]>(() => currentDict.value?.chapters[currentChapter.value]?.words ?? [])

/** 当前练到第几个词。 */
const pos = ref(0)
/** 已经敲对的字符数（含当前词的进度）。 */
const typed = ref('')
/** 本词是否出过错（出过错的词进错题本）。 */
const wordHadError = ref(false)
/** 本 章 统计。 */
const stats = ref({ words: 0, errors: 0, startAt: 0 })
/** 章节结算弹层。 */
const finished = ref(false)
/** 默写模式：隐藏释义（只看拼写回忆意思）。 */
const blind = ref(false)

const word = computed(() => words.value[pos.value] ?? null)
const wordChars = computed(() => word.value?.w.split('') ?? [])
const isWrongWord = computed(() => {
  const w = word.value
  return w !== null && wrong.value.some((x) => x.dict === currentDict.value?.id && x.word === w.w)
})

async function startPractice(dict: TypingDict, chapter: number): Promise<void> {
  currentDict.value = dict
  currentChapter.value = chapter
  const len = dict.chapters[chapter]?.words.length ?? 0
  const saved = positionOf(dict.id, chapter)
  /**
   * 练完的章节再点进来要**从头重练**。
   *
   * 之前直接 `Math.min(saved, len)`：练完后 saved == len，pos 指到数组外，
   * `word` 为 null —— 模板里 `v-else-if="word"` 不成立，整页只剩顶栏
   * （用户看到"点进去一片空白"）。归零重练才是符合直觉的行为。
   */
  pos.value = saved >= len ? 0 : saved
  typed.value = ''
  wordHadError.value = false
  stats.value = { words: 0, errors: 0, startAt: Date.now() }
  finished.value = false
  mode.value = 'practice'
  focusInput()
}

async function savePosition(): Promise<void> {
  if (!currentDict.value) return
  try {
    await api.typing.saveProgress({
      dict: currentDict.value.id,
      chapter: currentChapter.value,
      position: pos.value,
    })
  } catch {
    // 进度保存失败不打断练习（下一次换词会再存）
  }
}

async function recordWrongWord(): Promise<void> {
  if (!currentDict.value || !word.value) return
  try {
    await api.typing.recordWrong({ dict: currentDict.value.id, word: word.value.w })
    const exist = wrong.value.find((x) => x.dict === currentDict.value!.id && x.word === word.value!.w)
    if (exist) {
      exist.wrongCount += 1
      exist.lastAt = Date.now()
    } else {
      wrong.value = [{ dict: currentDict.value.id, word: word.value.w, wrongCount: 1, lastAt: Date.now() }, ...wrong.value]
    }
  } catch {
    // 错题记录失败同样不打断
  }
}

async function finishChapter(): Promise<void> {
  finished.value = true
  await savePosition()
}

/** 章内继续下一章（如有）。 */
async function nextChapter(): Promise<void> {
  if (!currentDict.value) return
  const next = currentChapter.value + 1
  if (next < currentDict.value.chapters.length) {
    await startPractice(currentDict.value, next)
  } else {
    mode.value = 'home'
  }
}

// ---------------------------------------------------------------- 键盘输入

const inputEl = ref<HTMLInputElement | null>(null)

function focusInput(): void {
  // 等一拍让输入框挂出来
  requestAnimationFrame(() => inputEl.value?.focus())
}

/**
 * 输入法组词期间（composition）不校验。
 *
 * 中文用户把输入法留在中文状态打英文时，input 事件会在组词中间态触发，
 * value 是拼音串/半成品 —— 逐字符比对会立刻判错并清空，等于打不出来。
 * compositionend 后再统一校验一次。
 */
const composing = ref(false)

function onCompositionStart(): void {
  composing.value = true
}

function onCompositionEnd(): void {
  composing.value = false
  onInput()
}

function onInput(): void {
  const el = inputEl.value
  const w = word.value
  if (!el || !w || composing.value) return
  const value = el.value
  const target = w.w

  // 逐字符比对：错一个就整词重打 —— qwerty-learner 的核心约束
  for (let i = 0; i < value.length; i++) {
    if (value[i] !== target[i]) {
      wordHadError.value = true
      stats.value.errors += 1
      el.value = ''
      typed.value = ''
      return
    }
  }
  typed.value = value

  if (value === target) {
    stats.value.words += 1
    if (wordHadError.value) void recordWrongWord()
    const next = pos.value + 1
    pos.value = next
    el.value = ''
    typed.value = ''
    wordHadError.value = false
    if (next >= words.value.length) {
      void finishChapter()
    } else {
      void savePosition()
    }
  }
}

function onKeydown(event: KeyboardEvent): void {
  // Ctrl+V 切默写模式（qwerty-learner 的同款快捷键，Ctrl+Shift+V 显示释义）
  if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'v') {
    event.preventDefault()
    blind.value = !blind.value
  }
  // Enter / Tab 跳过当前词（跳过的词不进错题本）
  if ((event.key === 'Enter' || event.key === 'Tab') && mode.value === 'practice') {
    event.preventDefault()
    const next = pos.value + 1
    if (inputEl.value) inputEl.value.value = ''
    typed.value = ''
    wordHadError.value = false
    pos.value = Math.min(next, words.value.length)
    if (pos.value >= words.value.length) void finishChapter()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void loadAll()
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

watch(mode, (m) => {
  if (m === 'practice') focusInput()
})

// ---------------------------------------------------------------- 展示辅助

const elapsedMin = computed(() => Math.max(1, Math.round((Date.now() - stats.value.startAt) / 60_000)))

function chapterState(dict: TypingDict, i: number): 'done' | 'doing' | 'todo' {
  const p = positionOf(dict.id, i)
  const len = dict.chapters[i]?.words.length ?? 0
  if (p >= len && len > 0) return 'done'
  if (p > 0) return 'doing'
  return 'todo'
}

async function clearWrongAll(): Promise<void> {
  if (!window.confirm('清空错题本？')) return
  try {
    await api.typing.clearWrong({})
    wrong.value = []
  } catch (err) {
    ui.notify('error', '错题本', err instanceof Error ? err.message : '清空失败')
  }
}

function removeWrong(wordStr: string): void {
  void (async () => {
    try {
      await api.typing.clearWrong({ word: wordStr })
      wrong.value = wrong.value.filter((x) => x.word !== wordStr)
    } catch {
      // 同上，不打断
    }
  })()
}
</script>

<template>
  <div class="typing-app">
    <header class="bar">
      <div class="bar-title"><Icon name="text" :size="18" />打字背单词</div>
      <div class="spacer" />
      <button v-if="mode === 'practice'" class="wl-btn wl-btn--sm bar__mode" @click="blind = !blind">
        {{ blind ? '默写中：看中文打 （Ctrl+V 切换）' : '对照模式：显示英文（Ctrl+V 切默写）' }}
      </button>
      <button class="wl-icon-btn" :disabled="loading" title="刷新" @click="loadAll()">
        <Icon name="refresh" :size="16" :class="{ spin: loading }" />
      </button>
    </header>

    <!-- 选库首页 -->
    <div v-if="mode === 'home'" class="home">
      <section class="dicts">
        <article v-for="d in TYPING_DICTS" :key="d.id" class="dict-card">
          <h3 class="dict-name">{{ d.name }}</h3>
          <div class="chapters">
            <button
              v-for="(ch, i) in d.chapters"
              :key="i"
              class="chapter"
              :class="`chapter--${chapterState(d, i)}`"
              @click="startPractice(d, i)"
            >
              <span class="chapter-title">{{ ch.title }}</span>
              <span class="chapter-pos">
                {{ chapterState(d, i) === 'done' ? '✓' : `${positionOf(d.id, i)}/${ch.words.length}` }}
              </span>
            </button>
          </div>
        </article>
      </section>

      <!-- 错题本 -->
      <section class="wrong">
        <header class="wrong-head">
          <strong>错题本（{{ wrong.length }}）</strong>
          <div class="spacer" />
          <button v-if="wrong.length > 0" class="wl-btn wl-btn--sm" @click="clearWrongAll">清空</button>
        </header>
        <p v-if="wrong.length === 0" class="empty">出过错的词会出现在这里，练完一章来复习</p>
        <div v-for="x in wrong.slice(0, 30)" :key="x.dict + x.word" class="wrong-row">
          <code class="wrong-word">{{ x.word }}</code>
          <span class="wrong-meta">错 {{ x.wrongCount }} 次</span>
          <button class="wl-icon-btn" title="移出错题本" @click="removeWrong(x.word)">
            <Icon name="close" :size="12" />
          </button>
        </div>
      </section>
    </div>

    <!-- 练习页 -->
    <div v-else-if="mode === 'practice' && word" class="practice" @click="focusInput">
      <div class="p-head">
        <button class="wl-btn wl-btn--sm" @click="mode = 'home'">
          <Icon name="chevron-left" :size="13" />返回
        </button>
        <span class="p-title">{{ currentDict?.name }} · {{ currentDict?.chapters[currentChapter]?.title }}</span>
        <div class="spacer" />
        <span class="p-stat">正确 {{ stats.words }}</span>
        <span class="p-stat">出错 {{ stats.errors }}</span>
      </div>

      <div class="p-progress">
        <div class="p-progress-bar" :style="{ width: `${(pos / words.length) * 100}%` }" />
      </div>

      <div class="p-stage">
        <div class="p-phonetic" :class="{ 'p-phonetic--hidden': blind }">{{ word.ipa || '　' }}</div>
        <div class="p-word" :class="{ 'p-word--long': wordChars.length > 28 }">
          <span
            v-for="(c, i) in wordChars"
            :key="i"
            class="p-char"
            :class="{
              'p-char--done': i < typed.length,
              'p-char--blank': blind && i >= typed.length,
            }"
          >{{ blind && i >= typed.length ? '·' : c }}</span>
        </div>
        <div class="p-meaning">{{ word.t }}</div>
        <input
          ref="inputEl"
          class="p-input"
          :placeholder="`输入 ${word.w.length > 24 ? '上面的语句' : word.w} 后回车继续 · 错了整句重打`"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          @input="onInput"
          @compositionstart="onCompositionStart"
          @compositionend="onCompositionEnd"
        />
        <div class="p-hint">
          Enter / Tab 跳过 · Ctrl+V 切默写（看中文打英文/SQL）·
          <Icon v-if="isWrongWord" name="alert" :size="12" class="p-hint-wrong" /> 这个词在你的错题本里
        </div>
      </div>
    </div>

    <!-- 章节结算 -->
    <div v-if="finished" class="mask">
      <div class="result">
        <h3>本章完成 🎉</h3>
        <p class="result-line">练习 {{ stats.words }} 个词 · 出错 {{ stats.errors }} 次 · 用时约 {{ elapsedMin }} 分钟</p>
        <p class="result-line">进度已保存，下次进来接着练</p>
        <div class="result-actions">
          <button class="wl-btn" @click="mode = 'home'; finished = false">回列表</button>
          <button class="wl-btn wl-btn--primary" @click="finished = false; nextChapter()">下一章</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.typing-app {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px var(--space-2);
  min-height: 44px;
  padding: 4px var(--space-3);
  border-bottom: 1px solid var(--line-hair);
  flex: none;
}

.bar-title {
  display: flex;
  align-items: center;
  flex: none;
  gap: var(--space-2);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.bar__mode {
  height: auto;
  max-width: 100%;
  min-height: var(--ctl-h, 32px);
  padding: 4px 10px;
  line-height: 1.3;
  text-align: center;
  white-space: normal;
}

.spacer {
  flex: 1;
}

/* ---------------- 首页 */

.home {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: var(--space-3);
  padding-bottom: calc(var(--space-3) + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.dicts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
  gap: var(--space-3);
}

.dict-card {
  min-width: 0;
  border: 1px solid var(--line-hair);
  border-radius: 10px;
  padding: var(--space-3);
  background: var(--surface-1);
}

.dict-name {
  margin: 0 0 var(--space-2);
  font-size: 14px;
}

.chapters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.chapter {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
  padding: 5px 10px;
  border: 1px solid var(--line-hair);
  border-radius: 8px;
  background: var(--surface-2);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.chapter:hover {
  border-color: var(--accent);
}

.chapter--done {
  border-color: color-mix(in srgb, var(--accent) 50%, transparent);
  background: color-mix(in srgb, var(--accent) 10%, var(--surface-2));
}

.chapter--doing {
  border-style: dashed;
}

.chapter-pos {
  flex: none;
  color: var(--text-tertiary);
  font-size: 11px;
}

.chapter-title {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* ---------------- 错题本 */

.wrong {
  min-width: 0;
  border: 1px solid var(--line-hair);
  border-radius: 10px;
  padding: var(--space-3);
  background: var(--surface-1);
}

.wrong-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  font-size: 13px;
  margin-bottom: var(--space-2);
}

.wrong-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: 4px 0;
}

.wrong-word {
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.wrong-meta {
  font-size: 11px;
  color: var(--text-tertiary);
  flex: 1;
}

.empty {
  margin: var(--space-2) 0;
  font-size: 12px;
  color: var(--text-tertiary);
}

/* ---------------- 练习页 */

.practice {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  cursor: text;
}

.p-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--line-hair);
}

.p-head .wl-btn {
  flex: none;
}

.p-title {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.p-stat {
  flex: none;
  font-size: 12px;
  color: var(--text-tertiary);
  white-space: nowrap;
}

.p-progress {
  height: 3px;
  background: var(--surface-2);
}

.p-progress-bar {
  height: 100%;
  background: var(--accent);
  transition: width 0.2s ease;
}

.p-stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  padding: var(--space-4);
}

.p-phonetic {
  max-width: 100%;
  font-size: 16px;
  color: var(--text-tertiary);
  font-family: monospace;
  text-align: center;
  overflow-wrap: anywhere;
}

.p-phonetic--hidden {
  visibility: hidden;
}

.p-word {
  display: flex;
  gap: 2px;
  flex-wrap: wrap;
  justify-content: center;
  max-width: 92%;
}

.p-char {
  font-size: 40px;
  font-weight: 600;
  font-family: monospace;
  color: var(--text-tertiary);
  min-width: 0.6em;
  /* 空格也是字符（SQL 语句里有），别让它被折叠没 */
  white-space: pre;
}

/* SQL 语句这类长内容：字号收到能一行放下两三行折行的程度 */
.p-word--long {
  gap: 0;
}

.p-word--long .p-char {
  font-size: 19px;
  min-width: 0.55em;
  line-height: 1.7;
}

.p-char--done {
  color: var(--accent);
}

/* 默写模式里还没打到的字符：用点占位，保留长度提示但不泄露拼写 */
.p-char--blank {
  color: var(--line-strong, var(--text-tertiary));
  opacity: 0.5;
}

.p-meaning {
  max-width: 100%;
  font-size: 15px;
  color: var(--text-secondary);
  text-align: center;
  overflow-wrap: anywhere;
}

.p-input {
  width: min(420px, 100%);
  min-width: 0;
  padding: 10px 14px;
  font-size: 16px;
  text-align: center;
  border: 1px solid var(--line-hair);
  border-radius: 10px;
  background: var(--surface-1);
  color: var(--text);
  outline: none;
}

.p-input:focus {
  border-color: var(--accent);
}

.p-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px;
  max-width: 100%;
  font-size: 11px;
  line-height: 1.45;
  color: var(--text-tertiary);
  text-align: center;
}

.p-hint-wrong {
  color: var(--warning, #d97706);
}

/* ---------------- 结算 */

.mask {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: rgb(0 0 0 / 0.35);
}

.result {
  width: min(380px, 100%);
  max-height: 100%;
  overflow-y: auto;
  background: var(--surface-1);
  border: 1px solid var(--line-hair);
  border-radius: 12px;
  padding: var(--space-4);
  text-align: center;
}

.result h3 {
  margin: 0 0 var(--space-2);
}

.result-line {
  margin: var(--space-1) 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.result-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: center;
  margin-top: var(--space-3);
}

/* ---------------------------------------------------------------- 窄屏（手机） */

@media (max-width: 520px) {
  .bar {
    gap: 4px 6px;
    padding: 4px 8px;
  }

  .bar__mode {
    flex: 1 1 140px;
    padding: 4px 8px;
    font-size: 12px;
  }

  .home {
    gap: 8px;
    padding: 8px;
    padding-bottom: calc(8px + env(safe-area-inset-bottom));
  }

  .dicts {
    grid-template-columns: 1fr;
    gap: 8px;
  }

  .dict-card,
  .wrong {
    padding: 10px;
  }

  .practice {
    padding-bottom: env(safe-area-inset-bottom);
  }

  .p-head {
    flex-wrap: wrap;
    gap: 4px 6px;
    padding: 6px 8px;
  }

  .p-head .spacer {
    display: none;
  }

  .p-title {
    flex: 1 1 0;
  }

  .p-stat {
    font-size: 11px;
  }

  .p-stage {
    gap: 8px;
    padding: 10px 8px;
  }

  .p-word {
    max-width: 100%;
  }

  .p-char {
    font-size: 32px;
  }

  .p-word--long .p-char {
    font-size: 16px;
  }

  .p-meaning {
    font-size: 14px;
  }

  .result {
    padding: 12px;
  }
}

/* 触屏：章节按钮给足点击高度，输入框保持 16px */
@media (pointer: coarse), (hover: none) {
  .chapter {
    min-height: 40px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .wrong-row {
    min-height: 40px;
  }

  .p-head .wl-btn,
  .result-actions .wl-btn {
    min-height: 40px;
  }

  .p-input {
    min-height: 44px;
  }
}

/* 横屏手机：压紧练习页上下留白 */
@media (max-height: 500px) {
  .bar {
    min-height: 40px;
    padding-top: 2px;
    padding-bottom: 2px;
  }

  .home {
    gap: 6px;
    padding: 6px 8px;
  }

  .p-head {
    padding: 4px 8px;
  }

  .p-stage {
    gap: 6px;
    padding: 6px 8px;
  }

  .p-char {
    font-size: 30px;
  }

  .p-word--long .p-char {
    font-size: 16px;
  }
}

@media (max-height: 360px) {
  .p-stage {
    justify-content: flex-start;
  }
}
</style>
