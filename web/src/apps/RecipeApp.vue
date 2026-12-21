<script setup lang="ts">
/**
 * 灶边 · 社团菜谱本（从 star17965/zaobian 移植）。
 *
 * 原型是一个纯离线的手机竖屏 App（window.APP_DATA 写死六条配方、收藏存
 * localStorage）。搬进社团空间之后改了三件事，其余交互刻意保留原样：
 *
 *  1. 菜谱入库（SQLite），谁都能添自己的菜，改/删只认作者，管理员兜底；
 *  2. 收藏跟账号走，换台电脑也还在（原来是 localStorage）；
 *  3. 屏幕从手机竖屏变成桌面窗口 —— 但**做菜页仍然是一屏一步的大字号**
 *     （原型最值钱的部分就是站在灶台前能看清），所以它是覆盖整个窗口的
 *     深色层，不跟着窗口分栏。
 *
 * 一份取舍要写清楚：原型的标题用 Noto Serif SC 子集字体（400KB，只覆盖
 * 六条 demo 的用字）。成员自己添的菜名会缺字，所以这里**不带字体**，
 * 标题退回系统衬线（宋体系），宁可风格淡一点也不要缺字方块。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'
import type { Recipe, RecipeInput } from '@/api'
import { useRecipe } from '@/stores/recipe'
import { useAuth } from '@/stores/auth'
import { useUi } from '@/stores/ui'
import type { WindowInstance } from '@/stores/windows'
import {
  defaultScale,
  fmtWeight,
  formatClock,
  SCALE_CHOICES,
  scaleSteps,
  timerSeconds,
} from '@/lib/recipe-kitchen'

defineProps<{ win: WindowInstance }>()

const store = useRecipe()
const auth = useAuth()
const ui = useUi()

type View = 'home' | 'explore' | 'favorites' | 'mine' | 'detail' | 'edit'

const TABS: Array<{ id: View; label: string; icon: string }> = [
  { id: 'home', label: '今日', icon: 'pot' },
  { id: 'explore', label: '菜谱', icon: 'list' },
  { id: 'favorites', label: '收藏', icon: 'heart' },
  { id: 'mine', label: '我的', icon: 'user' },
]

const view = ref<View>('home')
const currentId = ref('')
const query = ref('')

const current = computed<Recipe | null>(() => store.recipes.find((r) => r.id === currentId.value) ?? null)

/** 详情页里"已备"的配料名（按菜谱分开记，切回来还记得）。 */
const checked = reactive<Record<string, string[]>>({})
/** 份量倍数（按菜谱分开记）。没选过就按原型的规矩取默认值。 */
const scales = reactive<Record<string, number>>({})

const factor = computed(() => {
  const recipe = current.value
  if (!recipe) return 1
  return scales[recipe.id] ?? defaultScale(recipe.bulk)
})

const scaledSteps = computed(() => (current.value ? scaleSteps(current.value.steps, factor.value) : []))
const scaledWeight = computed(() => {
  const recipe = current.value
  if (!recipe?.weight) return ''
  return fmtWeight(recipe.weight * factor.value)
})

// ---------------------------------------------------------------- 时间与问候

const now = ref(Date.now())

function todayLabel(ts: number): string {
  const d = new Date(ts)
  const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()]
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 星期${week}`
}

function greeting(ts: number): string {
  const h = new Date(ts).getHours()
  if (h < 6) return '夜深了'
  if (h < 11) return '早上好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
}

// ---------------------------------------------------------------- 标签与文案

/** 原型里手写的七句推荐语；新添的菜走 `分类 · N 步` 的兜底。 */
const TAGLINES: Record<string, string> = {
  番茄炒蛋: '先炒蛋再炒番茄，蛋嫩汁浓',
  清蒸鲈鱼: '水开上锅，八分钟就好',
  葱油拌面: '一勺葱油，拌开就香',
  小米南瓜粥: '小火慢煮，早上暖胃',
  番茄豆腐汤: '番茄炒出汁，汤才有味',
  柠檬水: '两片柠檬，一壶水',
}

function tagline(recipe: Recipe): string {
  const hit = TAGLINES[recipe.title]
  if (hit) return hit
  if (recipe.hasSteps) return `${recipe.cat} · ${recipe.steps.length} 步`
  return recipe.cat
}

function catSeal(cat: string): string {
  return cat.slice(0, 1)
}

function metaText(recipe: Recipe): string {
  const parts = [recipe.cat]
  parts.push(recipe.hasSteps ? `${recipe.steps.length} 步` : '原料档案')
  parts.push(recipe.hasNut ? '有营养' : '营养未收录')
  return parts.join(' · ')
}

// ---------------------------------------------------------------- 导航

function go(next: View) {
  view.value = next
  if (next !== 'detail' && next !== 'edit') currentId.value = ''
}

function openDetail(id: string) {
  currentId.value = id
  view.value = 'detail'
  if (scales[id] === undefined) {
    const recipe = store.recipes.find((r) => r.id === id)
    if (recipe) scales[id] = defaultScale(recipe.bulk)
  }
}

function back() {
  view.value = 'home'
  currentId.value = ''
}

// ---------------------------------------------------------------- 搜索（边打边筛，300ms）

let searchTimer = 0
watch(query, (value) => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    store.setQuery(value.trim())
    void store.load()
    if (view.value === 'home' && value.trim()) view.value = 'explore'
  }, 300)
})

function pickCat(cat: string) {
  store.setCat(cat)
  void store.load()
  if (view.value !== 'explore') view.value = 'explore'
}

async function reload() {
  await store.load()
}

// ---------------------------------------------------------------- 备料勾选

function isChecked(recipeId: string, name: string): boolean {
  return (checked[recipeId] ?? []).includes(name)
}

function toggleCheck(recipeId: string, name: string) {
  const list = checked[recipeId] ?? []
  checked[recipeId] = list.includes(name) ? list.filter((n) => n !== name) : [...list, name]
}

function checkedCount(recipe: Recipe): number {
  const list = checked[recipe.id] ?? []
  return recipe.ings.filter((ing) => list.includes(ing.n)).length
}

// ---------------------------------------------------------------- 计时器

interface RunningTimer {
  label: string
  endsAt: number
  totalSeconds: number
}

const timer = ref<RunningTimer | null>(null)
let tick = 0

const timerLeft = computed(() => (timer.value ? Math.max(0, Math.ceil((timer.value.endsAt - now.value) / 1000)) : 0))

function startTimer(seconds: number, label: string) {
  timer.value = { label, endsAt: Date.now() + seconds * 1000, totalSeconds: seconds }
  ui.notify('info', '开始计时', `${label} · ${formatClock(seconds)}`, 2500)
}

function stopTimer() {
  timer.value = null
}

// ---------------------------------------------------------------- 做菜模式

const cookStep = ref(0)
const cooking = computed<Recipe | null>(() => (view.value === 'detail' ? current.value : null))
const cookOpen = ref(false)
const cookDone = ref(false)

function startCook() {
  if (!current.value) return
  cookStep.value = 0
  cookDone.value = false
  cookOpen.value = true
}

function leaveCook() {
  cookOpen.value = false
  cookDone.value = false
}

function nextStep() {
  const recipe = current.value
  if (!recipe) return
  if (cookStep.value >= scaledSteps.value.length - 1) {
    cookDone.value = true
    return
  }
  cookStep.value += 1
}

function prevStep() {
  cookStep.value = Math.max(0, cookStep.value - 1)
}

const cookStepText = computed(() => scaledSteps.value[cookStep.value] ?? '')
const cookStepTimer = computed(() => timerSeconds(cookStepText.value))

// ---------------------------------------------------------------- 新建 / 编辑

interface EditorState {
  id: string
  title: string
  cat: string
  ings: Array<{ n: string; src: string }>
  steps: string[]
  nut: Array<{ k: string; v: string }>
  cal: string
  weight: string
  bulk: boolean
  note: string
}

const editor = reactive<EditorState>(blankEditor())

function blankEditor(): EditorState {
  return { id: '', title: '', cat: '', ings: [{ n: '', src: '' }], steps: [''], nut: [], cal: '', weight: '', bulk: false, note: '' }
}

function openCreate() {
  Object.assign(editor, blankEditor())
  view.value = 'edit'
  currentId.value = ''
}

function openEdit(recipe: Recipe) {
  Object.assign(editor, {
    id: recipe.id,
    title: recipe.title,
    cat: recipe.cat,
    ings: recipe.ings.length ? recipe.ings.map((ing) => ({ n: ing.n, src: ing.src })) : [{ n: '', src: '' }],
    steps: recipe.steps.length ? [...recipe.steps] : [''],
    nut: Object.entries(recipe.nut).map(([k, v]) => ({ k, v })),
    cal: recipe.cal === null ? '' : String(recipe.cal),
    weight: recipe.weight === null ? '' : String(recipe.weight),
    bulk: recipe.bulk,
    note: recipe.note,
  })
  view.value = 'edit'
  currentId.value = recipe.id
}

function addIng() {
  editor.ings.push({ n: '', src: '' })
}

function removeIng(index: number) {
  editor.ings.splice(index, 1)
  if (!editor.ings.length) editor.ings.push({ n: '', src: '' })
}

function addStep() {
  editor.steps.push('')
}

function removeStep(index: number) {
  editor.steps.splice(index, 1)
  if (!editor.steps.length) editor.steps.push('')
}

function addNut() {
  editor.nut.push({ k: '', v: '' })
}

function removeNut(index: number) {
  editor.nut.splice(index, 1)
}

function payload(): RecipeInput {
  const nut: Record<string, string> = {}
  for (const row of editor.nut) {
    const k = row.k.trim()
    const v = row.v.trim()
    if (k && v) nut[k] = v
  }
  const cal = editor.cal.trim() === '' ? null : Number(editor.cal)
  const weight = editor.weight.trim() === '' ? null : Number(editor.weight)
  return {
    title: editor.title.trim(),
    cat: editor.cat.trim(),
    ings: editor.ings.map((row) => ({ n: row.n.trim(), src: row.src.trim() })).filter((row) => row.n),
    steps: editor.steps.map((s) => s.trim()).filter(Boolean),
    nut,
    cal: cal !== null && Number.isFinite(cal) ? cal : null,
    weight: weight !== null && Number.isFinite(weight) ? weight : null,
    bulk: editor.bulk,
    note: editor.note.trim(),
  }
}

async function save() {
  if (!editor.title.trim()) {
    ui.notify('warning', '还差个菜名', '先给这道菜起个名字再保存。')
    return
  }
  if (editor.id) {
    const ok = await store.update(editor.id, payload())
    if (ok) {
      ui.notify('success', '改好了', `「${editor.title.trim()}」已更新。`)
      openDetail(editor.id)
    }
    return
  }
  const created = await store.create(payload())
  if (created) {
    ui.notify('success', '添进菜谱本了', `「${created.title}」以后大家都能看到。`)
    await store.load()
    openDetail(created.id)
  }
}

async function remove(recipe: Recipe) {
  if (!window.confirm(`把「${recipe.title}」从菜谱本里删掉？删了就找不回来了。`)) return
  const ok = await store.remove(recipe.id)
  if (ok) {
    ui.notify('success', '已删除', `「${recipe.title}」不在菜谱本里了。`)
    if (currentId.value === recipe.id) back()
  }
}

// ---------------------------------------------------------------- 收藏

async function toggleFav(recipe: Recipe) {
  await store.toggleFavorite(recipe.id)
}

// ---------------------------------------------------------------- 生命周期

onMounted(() => {
  store.connectRealtime()
  void store.load()
  tick = window.setInterval(() => {
    now.value = Date.now()
    if (timer.value && timerLeft.value <= 0) {
      ui.notify('success', '时间到', timer.value.label, 6000)
      timer.value = null
    }
  }, 1000)
})

onBeforeUnmount(() => {
  window.clearInterval(tick)
  window.clearTimeout(searchTimer)
})

watch(
  () => store.error,
  (err) => {
    if (err) ui.notify('error', '灶边', err)
  },
)
</script>

<template>
  <div class="recipe-app">
    <header class="bar">
      <span class="seal">灶</span>
      <div class="brand">
        <strong>灶边</strong>
        <span>社团菜谱本</span>
      </div>
      <nav class="tabs">
        <button
          v-for="tab in TABS"
          :key="tab.id"
          type="button"
          class="tab"
          :class="{ 'tab--on': view === tab.id }"
          @click="go(tab.id)"
        >
          <Icon :name="tab.icon" :size="15" />
          <span>{{ tab.label }}</span>
        </button>
      </nav>
      <div class="spacer" />
      <button type="button" class="wl-icon-btn" title="刷新" @click="reload">
        <Icon name="refresh" :size="16" :class="{ spin: store.loading }" />
      </button>
      <button type="button" class="wl-btn wl-btn--primary" @click="openCreate">
        <Icon name="plus" :size="14" />
        添一道菜
      </button>
    </header>

    <!-- ---------------------------------------------------------------- 今日 -->
    <section v-if="view === 'home'" class="body home">
      <p class="today">{{ todayLabel(now) }} · {{ greeting(now) }}</p>
      <h1 class="ask">今天，想吃什么？</h1>
      <p class="lede">
        {{ store.recipes.length }} 道菜谱 · {{ store.categories.length }} 个分类 · {{ store.contributors }} 位成员添过
      </p>

      <div class="search">
        <Icon name="search" :size="15" />
        <input v-model="query" type="search" placeholder="搜菜名、配料、分类" />
      </div>

      <div v-for="recipe in store.picks.slice(0, 1)" :key="`hero-${recipe.id}`" class="hero" @click="openDetail(recipe.id)">
        <div class="hero-top">
          <span class="eyebrow">本周编辑推荐</span>
          <button
            type="button"
            class="fav-btn"
            :class="{ 'fav-btn--on': recipe.fav }"
            :title="recipe.fav ? '取消收藏' : '收藏'"
            @click.stop="toggleFav(recipe)"
          >
            <Icon name="heart" :size="16" />
          </button>
        </div>
        <h2>{{ recipe.title }}</h2>
        <p class="hero-tagline">{{ tagline(recipe) }}</p>
        <div class="hero-chips">
          <span>{{ recipe.cat }}</span>
          <span>{{ recipe.hasSteps ? `${recipe.steps.length} 步` : '原料档案' }}</span>
          <span v-if="recipe.weight">原方 {{ fmtWeight(recipe.weight) }}</span>
          <span v-if="recipe.bulk">可减量</span>
        </div>
      </div>

      <div v-if="store.categories.length" class="cats">
        <button
          v-for="cat in store.categories"
          :key="cat.name"
          type="button"
          class="cat"
          :class="{ 'cat--on': store.cat === cat.name }"
          @click="pickCat(cat.name)"
        >
          <span class="cat-seal">{{ catSeal(cat.name) }}</span>
          <span class="cat-name">{{ cat.name }}</span>
          <span class="cat-count">{{ cat.count }}</span>
        </button>
      </div>

      <h3 class="section-head">今晚下饭</h3>
      <div class="grid">
        <article
          v-for="recipe in store.recipes.slice(0, 12)"
          :key="recipe.id"
          class="card"
          @click="openDetail(recipe.id)"
        >
          <div class="card-thumb">{{ catSeal(recipe.cat) }}</div>
          <div class="card-body">
            <h4>{{ recipe.title }}</h4>
            <p class="card-meta">{{ metaText(recipe) }}</p>
          </div>
          <button
            type="button"
            class="fav-btn fav-btn--sm"
            :class="{ 'fav-btn--on': recipe.fav }"
            @click.stop="toggleFav(recipe)"
          >
            <Icon name="heart" :size="14" />
          </button>
        </article>
      </div>
      <p v-if="!store.recipes.length && !store.loading" class="empty">菜谱本还是空的，点右上角「添一道菜」开始。</p>
    </section>

    <!-- ---------------------------------------------------------------- 菜谱库 -->
    <section v-else-if="view === 'explore'" class="body">
      <div class="explore-tools">
        <div class="search">
          <Icon name="search" :size="15" />
          <input v-model="query" type="search" placeholder="搜菜名、配料、分类" />
        </div>
        <div class="chips">
          <button type="button" class="chip" :class="{ 'chip--on': store.cat === '全部' }" @click="pickCat('全部')">全部</button>
          <button
            v-for="cat in store.categories"
            :key="cat.name"
            type="button"
            class="chip"
            :class="{ 'chip--on': store.cat === cat.name }"
            @click="pickCat(cat.name)"
          >
            {{ cat.name }} {{ cat.count }}
          </button>
        </div>
      </div>
      <p class="result-meta">
        找到 {{ store.recipes.length }} 道 · {{ store.cat }}<template v-if="store.query"> · 「{{ store.query }}」</template>
      </p>
      <div class="list">
        <article v-for="recipe in store.recipes" :key="recipe.id" class="row" @click="openDetail(recipe.id)">
          <div class="row-thumb">{{ catSeal(recipe.cat) }}</div>
          <div class="row-copy">
            <h4>{{ recipe.title }}</h4>
            <p class="row-sub">
              <span class="pill">{{ recipe.cat }}</span>
              <span>{{ recipe.hasSteps ? `${recipe.steps.length} 步` : '无步骤' }}</span>
              <span>{{ recipe.ings.length }} 种配料</span>
            </p>
            <p class="row-sub">
              <span :class="recipe.hasNut ? 'pill pill--ok' : 'pill pill--muted'">{{ recipe.hasNut ? '营养已收录' : '营养未收录' }}</span>
              <span v-if="recipe.builtin" class="pill pill--ok">菜谱库</span>
              <span v-else-if="recipe.ownerName">{{ recipe.ownerName }} 添的</span>
            </p>
          </div>
          <button type="button" class="fav-btn" :class="{ 'fav-btn--on': recipe.fav }" @click.stop="toggleFav(recipe)">
            <Icon name="heart" :size="16" />
          </button>
        </article>
        <p v-if="!store.recipes.length && !store.loading" class="empty">这个条件下没有菜谱。</p>
      </div>
    </section>

    <!-- ---------------------------------------------------------------- 收藏 -->
    <section v-else-if="view === 'favorites'" class="body">
      <h1 class="page-title">收藏</h1>
      <p class="lede">{{ store.favCount }} 道收藏 · 跟着你的账号走</p>
      <div class="list">
        <article v-for="recipe in store.recipes.filter((r) => r.fav)" :key="recipe.id" class="row" @click="openDetail(recipe.id)">
          <div class="row-thumb">{{ catSeal(recipe.cat) }}</div>
          <div class="row-copy">
            <h4>{{ recipe.title }}</h4>
            <p class="row-sub">
              <span class="pill">{{ recipe.cat }}</span>
              <span>{{ recipe.hasSteps ? `${recipe.steps.length} 步` : '原料档案' }}</span>
            </p>
          </div>
          <button type="button" class="fav-btn fav-btn--on" @click.stop="toggleFav(recipe)">
            <Icon name="heart" :size="16" />
          </button>
        </article>
        <p v-if="!store.favCount" class="empty">还没有收藏。在菜谱上点心形就收进来了。</p>
      </div>
    </section>

    <!-- ---------------------------------------------------------------- 我的 -->
    <section v-else-if="view === 'mine'" class="body">
      <h1 class="page-title">我的</h1>
      <div class="profile">
        <div class="avatar">{{ (auth.user?.displayName ?? '?').slice(0, 1) }}</div>
        <div>
          <strong>{{ auth.user?.displayName ?? '未登录' }}</strong>
          <p class="row-sub">{{ auth.user ? `@${auth.user.username}` : '' }} · 菜谱本成员</p>
        </div>
      </div>
      <div class="stats">
        <div class="stat"><b>{{ store.recipes.filter((r) => r.mine).length }}</b><span>我添的菜</span></div>
        <div class="stat"><b>{{ store.favCount }}</b><span>我的收藏</span></div>
        <div class="stat"><b>{{ store.contributors }}</b><span>添过菜的人</span></div>
      </div>
      <h3 class="section-head">我添的菜谱</h3>
      <div class="list">
        <article v-for="recipe in store.recipes.filter((r) => r.mine)" :key="recipe.id" class="row" @click="openDetail(recipe.id)">
          <div class="row-thumb">{{ catSeal(recipe.cat) }}</div>
          <div class="row-copy">
            <h4>{{ recipe.title }}</h4>
            <p class="row-sub"><span class="pill">{{ recipe.cat }}</span><span>{{ recipe.ings.length }} 种配料</span></p>
          </div>
          <button type="button" class="row-act" title="改" @click.stop="openEdit(recipe)">
            <Icon name="rename" :size="15" />
          </button>
          <button type="button" class="row-act row-act--danger" title="删" @click.stop="remove(recipe)">
            <Icon name="trash" :size="15" />
          </button>
        </article>
        <p v-if="!store.recipes.some((r) => r.mine)" class="empty">你还没添过菜。右上角「添一道菜」。</p>
      </div>
      <div class="about-note">
        <h3 class="section-head">关于菜谱本</h3>
        <p>菜谱存在社团空间自己的数据库里，不联网也能看。谁都能添自己的菜，改和删只认作者本人，管理员兜底。</p>
        <p>收藏跟着账号走 —— 换台电脑、换个浏览器，收藏还在。</p>
        <p>六条示例配方来自灶边原型（MIT 授权），当底子用，随便改。</p>
      </div>
    </section>

    <!-- ---------------------------------------------------------------- 详情 -->
    <section v-else-if="view === 'detail' && current" class="body detail">
      <div class="detail-top">
        <button type="button" class="wl-icon-btn" title="返回" @click="back">
          <Icon name="arrow-left" :size="16" />
        </button>
        <div class="spacer" />
        <button
          type="button"
          class="fav-btn"
          :class="{ 'fav-btn--on': current.fav }"
          :title="current.fav ? '取消收藏' : '收藏'"
          @click="toggleFav(current)"
        >
          <Icon name="heart" :size="17" />
        </button>
        <button v-if="current.mine || auth.isAdmin" type="button" class="wl-icon-btn" title="改" @click="openEdit(current)">
          <Icon name="rename" :size="16" />
        </button>
        <button
          v-if="current.mine || auth.isAdmin"
          type="button"
          class="wl-icon-btn danger"
          title="删"
          @click="remove(current)"
        >
          <Icon name="trash" :size="16" />
        </button>
      </div>

      <div class="dhero">
        <span class="dhero-seal">{{ catSeal(current.cat) }}</span>
        <div>
          <p class="eyebrow">
            {{ current.cat }} · {{ current.builtin ? '菜谱库' : current.bulk ? '门店配方' : '家常配方' }}
          </p>
          <h1>{{ current.title }}</h1>
          <p class="dsub">{{ tagline(current) }}</p>
        </div>
      </div>

      <div class="chips">
        <span class="chip chip--static">{{ current.hasSteps ? `${current.steps.length} 步` : '无步骤' }}</span>
        <span class="chip chip--static">{{ current.ings.length }} 种配料</span>
        <span v-if="current.bulk" class="chip chip--static">可减量</span>
        <span class="chip chip--static">{{ current.hasNut ? '营养已收录' : '营养未收录' }}</span>
        <span v-if="current.favCount" class="chip chip--static">{{ current.favCount }} 人收藏</span>
      </div>

      <div v-if="current.weight" class="scale-card">
        <div class="scale-head">
          <strong>份量</strong>
          <span>原方 {{ fmtWeight(current.weight) }}<template v-if="factor !== 1"> · 现在 {{ scaledWeight }}</template></span>
        </div>
        <div class="seg">
          <button
            v-for="choice in SCALE_CHOICES"
            :key="choice.label"
            type="button"
            class="seg-btn"
            :class="{ 'seg-btn--on': Math.abs(factor - choice.factor) < 0.001 }"
            @click="scales[current.id] = choice.factor"
          >
            {{ choice.label }}
          </button>
        </div>
        <p class="hint">只换算 g / ml 这类重量容量；温度、时长保持原方 —— 半份菜不该烤半分钟。</p>
      </div>

      <div class="block">
        <div class="block-head">
          <h3>备料</h3>
          <span>{{ checkedCount(current) }} / {{ current.ings.length }} 已备</span>
        </div>
        <ul class="ings">
          <li v-for="ing in current.ings" :key="ing.n" class="ing">
            <label>
              <input type="checkbox" :checked="isChecked(current.id, ing.n)" @change="toggleCheck(current.id, ing.n)" />
              <span class="ing-name">{{ ing.n }}</span>
              <span v-if="ing.src" class="ing-src">{{ ing.src }}</span>
            </label>
          </li>
        </ul>
        <p v-if="!current.ings.length" class="empty">还没写配料。</p>
      </div>

      <div class="block">
        <div class="block-head">
          <h3>步骤</h3>
          <span>{{ scaledSteps.length }} 步</span>
        </div>
        <ol class="steps">
          <li v-for="(step, index) in scaledSteps" :key="index" class="step">
            <span class="step-no">{{ String(index + 1).padStart(2, '0') }}</span>
            <p>{{ step }}</p>
            <button
              v-if="timerSeconds(step)"
              type="button"
              class="timer-chip"
              @click="startTimer(timerSeconds(step)!, `第 ${index + 1} 步`)"
            >
              <Icon name="clock" :size="13" />
              {{ formatClock(timerSeconds(step)!) }}
            </button>
          </li>
        </ol>
        <p v-if="!scaledSteps.length" class="empty">这道菜只有原料档案，还没写做法。</p>
      </div>

      <div class="archive">
        <h3>营养档案</h3>
        <template v-if="current.hasNut">
          <div class="nut-grid">
            <div v-for="(value, key) in current.nut" :key="key" class="nut-item">
              <b>{{ value }}</b>
              <span>{{ key }}</span>
            </div>
          </div>
          <p v-if="current.cal" class="archive-note">每 100g 约 {{ current.cal }} Kcal。</p>
        </template>
        <p v-else class="archive-note">这道菜没录营养数据。我们不把"没查到"写成 0。</p>
        <p v-if="current.note" class="archive-note">{{ current.note }}</p>
        <p v-if="current.builtin" class="archive-note">
          来源：老乡鸡《菜品溯源报告》 · 经 CookLikeHOC（github.com/Gar-b-age/CookLikeHOC）整理
        </p>
        <p v-else class="archive-note">来源：{{ current.ownerName }} 添于 {{ todayLabel(current.createdAt) }}</p>
      </div>

      <div class="cta">
        <button type="button" class="wl-btn" @click="toggleFav(current)">
          <Icon name="heart" :size="14" />
          {{ current.fav ? '已收藏' : '收藏' }}
        </button>
        <button v-if="current.hasSteps" type="button" class="wl-btn wl-btn--primary" @click="startCook">
          开始做菜 · {{ scaledSteps.length }} 步
        </button>
      </div>
    </section>

    <!-- ---------------------------------------------------------------- 编辑 -->
    <section v-else-if="view === 'edit'" class="body editor">
      <div class="detail-top">
        <button type="button" class="wl-icon-btn" title="返回" @click="editor.id ? openDetail(editor.id) : back()">
          <Icon name="arrow-left" :size="16" />
        </button>
        <h1 class="page-title">{{ editor.id ? '改菜谱' : '添一道菜' }}</h1>
        <div class="spacer" />
        <button type="button" class="wl-btn wl-btn--primary" :disabled="store.submitting" @click="save">
          {{ store.submitting ? '保存中…' : '保存' }}
        </button>
      </div>

      <div class="field">
        <label class="wl-label">菜名</label>
        <input v-model="editor.title" class="wl-input" maxlength="40" placeholder="比如 番茄炒蛋" />
      </div>
      <div class="field">
        <label class="wl-label">分类</label>
        <input v-model="editor.cat" class="wl-input" maxlength="12" placeholder="炒菜 / 蒸菜 / 早餐…（不填算家常）" />
      </div>

      <div class="field">
        <label class="wl-label">配料</label>
        <div v-for="(ing, index) in editor.ings" :key="index" class="ing-edit">
          <input v-model="ing.n" class="wl-input" placeholder="配料名" />
          <input v-model="ing.src" class="wl-input" placeholder="来源 / 摊位（可空）" />
          <button type="button" class="row-act" title="删掉这条" @click="removeIng(index)">
            <Icon name="minus" :size="14" />
          </button>
        </div>
        <button type="button" class="wl-btn wl-btn--sm" @click="addIng">
          <Icon name="plus" :size="13" />
          加一条配料
        </button>
      </div>

      <div class="field">
        <label class="wl-label">步骤</label>
        <div v-for="(step, index) in editor.steps" :key="index" class="step-edit">
          <span class="step-no">{{ String(index + 1).padStart(2, '0') }}</span>
          <textarea v-model="editor.steps[index]" class="wl-input" rows="2" placeholder="写清火候和时长，比如「小火煮 25 分钟」" />
          <button type="button" class="row-act" title="删掉这步" @click="removeStep(index)">
            <Icon name="minus" :size="14" />
          </button>
        </div>
        <button type="button" class="wl-btn wl-btn--sm" @click="addStep">
          <Icon name="plus" :size="13" />
          加一步
        </button>
        <p class="hint">步骤里写「25 分钟」「8 分钟」这类时间，做菜页会自己生成计时按钮。</p>
      </div>

      <div class="field">
        <label class="wl-label">营养（可空）</label>
        <div v-for="(row, index) in editor.nut" :key="index" class="ing-edit">
          <input v-model="row.k" class="wl-input" placeholder="项目，比如 蛋白质" />
          <input v-model="row.v" class="wl-input" placeholder="数值，比如 9.2 g" />
          <button type="button" class="row-act" title="删掉这条" @click="removeNut(index)">
            <Icon name="minus" :size="14" />
          </button>
        </div>
        <button type="button" class="wl-btn wl-btn--sm" @click="addNut">
          <Icon name="plus" :size="13" />
          加一条营养
        </button>
        <p class="hint">没查到就别填 —— 空着显示「未收录」，比写 0 诚实。</p>
      </div>

      <div class="field-row">
        <div class="field">
          <label class="wl-label">每 100g 热量（Kcal）</label>
          <input v-model="editor.cal" class="wl-input" inputmode="decimal" placeholder="可空" />
        </div>
        <div class="field">
          <label class="wl-label">原方总重（g 或 ml）</label>
          <input v-model="editor.weight" class="wl-input" inputmode="decimal" placeholder="可空" />
        </div>
      </div>

      <label class="check-line">
        <input v-model="editor.bulk" type="checkbox" />
        <span>门店批量份（默认按半份展示）</span>
      </label>

      <div class="field">
        <label class="wl-label">备注（可空）</label>
        <textarea v-model="editor.note" class="wl-input" rows="2" placeholder="来源、改动记录、谁教的都行" />
      </div>
    </section>

    <!-- ---------------------------------------------------------------- 做菜（深色灶台） -->
    <div v-if="cookOpen && cooking" class="cook">
      <template v-if="!cookDone">
        <header class="cook-head">
          <button type="button" class="cook-close" @click="leaveCook">
            <Icon name="close" :size="18" />
          </button>
          <span class="cook-count">{{ String(cookStep + 1).padStart(2, '0') }} / {{ String(scaledSteps.length).padStart(2, '0') }}</span>
        </header>
        <div class="cook-progress">
          <span :style="{ width: `${((cookStep + 1) / scaledSteps.length) * 100}%` }" />
        </div>
        <div class="cook-body">
          <p class="cook-eyebrow">{{ cooking.title }} · STEP {{ String(cookStep + 1).padStart(2, '0') }}</p>
          <div class="cook-stepno">{{ String(cookStep + 1).padStart(2, '0') }}</div>
          <p class="cook-text">{{ cookStepText }}</p>
          <button v-if="cookStepTimer" type="button" class="cook-timer" @click="startTimer(cookStepTimer, `第 ${cookStep + 1} 步`)">
            <Icon name="clock" :size="16" />
            计时 {{ formatClock(cookStepTimer) }}
          </button>
          <details class="cook-ings">
            <summary>看配料</summary>
            <ul>
              <li v-for="ing in cooking.ings" :key="ing.n">{{ ing.n }}<template v-if="ing.src"> · {{ ing.src }}</template></li>
            </ul>
          </details>
        </div>
        <footer class="cook-foot">
          <button type="button" class="cook-btn" :disabled="cookStep === 0" @click="prevStep">上一步</button>
          <button type="button" class="cook-btn cook-btn--primary" @click="nextStep">
            {{ cookStep >= scaledSteps.length - 1 ? '完成，开饭' : '下一步' }}
          </button>
        </footer>
      </template>

      <template v-else>
        <div class="done">
          <span class="done-seal">灶</span>
          <h1>开饭了。</h1>
          <p>「{{ cooking.title }}」做好了。趁热吃，锅气不等人。</p>
          <div class="done-foot">
            <button type="button" class="cook-btn" @click="leaveCook">回菜谱</button>
            <button type="button" class="cook-btn cook-btn--primary" @click="startCook">再做一遍</button>
          </div>
        </div>
      </template>
    </div>

    <!-- 计时器浮条：做菜页和详情页都能看见 -->
    <div v-if="timer" class="timer-bar">
      <Icon name="clock" :size="14" />
      <span>{{ timer.label }}</span>
      <b>{{ formatClock(timerLeft) }}</b>
      <button type="button" class="wl-icon-btn" title="取消计时" @click="stopTimer">
        <Icon name="close" :size="13" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.recipe-app {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  min-width: 0;
  position: relative;
  /* 米纸底：原型的主色调，比纯白暖一点，跟桌面壁纸也不打架 */
  background: var(--surface-0);
  font-family: var(--font-ui);
}

/* ---------------------------------------------------------------- 顶栏 */

.bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 48px;
  min-width: 0;
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--line-hair);
  flex: none;
}

.seal {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: var(--radius-sm);
  background: #b7442d;
  color: #fff;
  font-size: 15px;
  transform: rotate(-4deg);
  /* 标题用系统衬线兜底：不搬原型的 400KB 中文字体子集，成员自己添的菜名会缺字 */
  font-family: "Songti SC", "STSong", "SimSun", serif;
}

.brand {
  display: flex;
  flex-direction: column;
  flex: none;
  min-width: 0;
  line-height: 1.15;
}

.brand strong {
  font-size: var(--fs-subtitle);
  letter-spacing: 2px;
  white-space: nowrap;
}

.brand span {
  font-size: 10px;
  color: var(--text-tertiary);
}

.tabs {
  display: flex;
  gap: 2px;
  min-width: 0;
  margin-left: var(--space-3);
}

.tab {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--fs-caption);
  cursor: pointer;
}

.tab:hover {
  background: var(--hover);
}

.tab--on {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: var(--fw-medium);
}

.spacer {
  flex: 1;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* ---------------------------------------------------------------- 通用 */

.body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

/* 滚动容器里的子块保留自身高度：否则像分类条这种带 overflow-x 的块
   会被 flex 压成 0 高（滚动容器自动最小尺寸为 0），在家宽下整条消失。 */
.body > * {
  flex-shrink: 0;
}

.today {
  margin: 0;
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
  letter-spacing: 1px;
}

.ask,
.page-title {
  margin: 0;
  font-size: var(--fs-display);
  line-height: var(--lh-tight);
  font-family: "Songti SC", "STSong", "SimSun", serif;
  font-weight: var(--fw-medium);
}

.page-title {
  font-size: var(--fs-title);
}

.lede {
  margin: 0;
  font-size: var(--fs-caption);
  color: var(--text-secondary);
}

.section-head {
  margin: var(--space-2) 0 0;
  font-size: var(--fs-subtitle);
  font-weight: var(--fw-medium);
}

.empty {
  margin: auto;
  padding: var(--space-4);
  color: var(--text-tertiary);
  font-size: var(--fs-body);
  text-align: center;
}

.hint {
  margin: 0;
  font-size: 11px;
  color: var(--text-tertiary);
  line-height: var(--lh);
}

.search {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 36px;
  padding: 0 var(--space-3);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-1);
  color: var(--text-tertiary);
}

.search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: var(--fs-body);
}

/* ---------------------------------------------------------------- 首页 */

.hero {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--space-4);
  border-radius: var(--radius-lg);
  background: linear-gradient(150deg, #245745, #17332a);
  color: #f4ead9;
  cursor: pointer;
}

.hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.eyebrow {
  margin: 0;
  font-size: 11px;
  letter-spacing: 2px;
  text-transform: uppercase;
  opacity: 0.75;
}

.hero h2 {
  margin: 2px 0 0;
  font-size: 24px;
  font-family: "Songti SC", "STSong", "SimSun", serif;
  font-weight: var(--fw-medium);
}

.hero-tagline {
  margin: 0;
  font-size: var(--fs-body);
  opacity: 0.85;
}

.hero-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.hero-chips span {
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  font-size: 11px;
}

.cats {
  display: flex;
  flex: none;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  padding-bottom: 2px;
  -webkit-overflow-scrolling: touch;
}

.cat {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 62px;
  padding: var(--space-2) 6px;
  border: 1px solid transparent;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  cursor: pointer;
}

.cat:hover {
  background: var(--hover);
}

.cat--on {
  border-color: var(--accent-line);
  background: var(--accent-soft);
  color: var(--accent);
}

.cat-seal {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid currentColor;
  font-family: "Songti SC", "STSong", "SimSun", serif;
}

.cat-name {
  font-size: 11px;
}

.cat-count {
  font-size: 10px;
  color: var(--text-tertiary);
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr));
  gap: var(--space-2);
}

.card {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--line-hair);
  border-radius: var(--radius);
  background: var(--surface-1);
  cursor: pointer;
}

.card:hover {
  border-color: var(--border-strong);
}

.card-thumb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-secondary);
  font-family: "Songti SC", "STSong", "SimSun", serif;
  flex: none;
}

.card-body {
  min-width: 0;
  flex: 1;
}

.card h4 {
  margin: 0;
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.card-meta {
  margin: 2px 0 0;
  font-size: 11px;
  color: var(--text-tertiary);
}

.fav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  flex: none;
}

.fav-btn:hover {
  background: var(--hover);
}

.fav-btn--sm {
  width: 26px;
  height: 26px;
}

.fav-btn--on {
  color: #b7442d;
}

/* ---------------------------------------------------------------- 菜谱库 */

.explore-tools {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chip {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--fs-caption);
  cursor: pointer;
}

.chip:hover {
  background: var(--hover);
}

.chip--on {
  border-color: transparent;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: var(--fw-medium);
}

.chip--static {
  display: inline-flex;
  align-items: center;
  cursor: default;
}

.result-meta {
  margin: 0;
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
}

.list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--line-hair);
  border-radius: var(--radius);
  background: var(--surface-1);
  cursor: pointer;
}

.row:hover {
  border-color: var(--border-strong);
}

.row-thumb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-secondary);
  font-family: "Songti SC", "STSong", "SimSun", serif;
  flex: none;
}

.row-copy {
  min-width: 0;
  flex: 1;
}

.row-copy h4 {
  margin: 0;
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
  overflow-wrap: anywhere;
}

.row-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 3px 0 0;
  font-size: 11px;
  color: var(--text-tertiary);
}

.pill {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--text-secondary);
}

.pill--ok {
  background: var(--success-soft);
  color: var(--success);
}

.pill--muted {
  background: var(--surface-2);
  color: var(--text-tertiary);
}

.row-act {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  flex: none;
}

.row-act:hover {
  background: var(--hover);
}

.row-act--danger:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

/* ---------------------------------------------------------------- 我的 */

.profile {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: #b7442d;
  color: #fff;
  font-family: "Songti SC", "STSong", "SimSun", serif;
  font-size: 18px;
}

.stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
}

.stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--space-3);
  border-radius: var(--radius);
  background: var(--surface-1);
}

.stat b {
  font-size: var(--fs-num);
  font-weight: var(--fw-medium);
}

.stat span {
  font-size: 11px;
  color: var(--text-tertiary);
}

.about-note {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--fs-caption);
  color: var(--text-secondary);
  line-height: var(--lh);
}

.about-note p {
  margin: 0;
}

/* ---------------------------------------------------------------- 详情 */

.detail-top {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex: none;
}

.detail-top .danger:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.dhero {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-4);
  border-radius: var(--radius-lg);
  background: var(--surface-1);
  border: 1px solid var(--line-hair);
}

.dhero-seal {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 54px;
  height: 54px;
  border-radius: var(--radius);
  background: #173d30;
  color: #f4ead9;
  font-size: 26px;
  font-family: "Songti SC", "STSong", "SimSun", serif;
  flex: none;
}

.dhero > div {
  min-width: 0;
}

.dhero h1 {
  margin: 4px 0 2px;
  font-size: 22px;
  font-family: "Songti SC", "STSong", "SimSun", serif;
  font-weight: var(--fw-medium);
  overflow-wrap: anywhere;
}

.dsub {
  margin: 0;
  font-size: var(--fs-caption);
  color: var(--text-secondary);
}

.scale-card {
  padding: var(--space-3);
  border: 1px solid var(--line-hair);
  border-radius: var(--radius);
  background: var(--surface-1);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.scale-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--fs-caption);
  color: var(--text-secondary);
}

.seg {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
}

.seg-btn {
  flex: 1;
  height: 28px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--fs-caption);
  cursor: pointer;
}

.seg-btn--on {
  background: var(--surface-0);
  color: var(--text);
  font-weight: var(--fw-medium);
  box-shadow: var(--shadow-card);
}

.block {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}

.block-head h3,
.archive h3 {
  margin: 0;
  font-size: var(--fs-subtitle);
  font-weight: var(--fw-medium);
}

.block-head span {
  font-size: 11px;
  color: var(--text-tertiary);
}

.ings {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ing label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 6px var(--space-2);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.ing label:hover {
  background: var(--hover);
}

.ing-name {
  font-size: var(--fs-body);
}

.ing-src {
  font-size: 11px;
  color: var(--text-tertiary);
}

.steps {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.step {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--line-hair);
  border-radius: var(--radius);
  background: var(--surface-1);
}

.step p {
  margin: 0;
  flex: 1;
  font-size: var(--fs-body);
  line-height: var(--lh);
}

.step-no {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-tertiary);
  padding-top: 2px;
}

.timer-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--accent-line);
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  flex: none;
}

.archive {
  padding: var(--space-3);
  border: 1px solid var(--line-hair);
  border-radius: var(--radius);
  background: var(--surface-1);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.nut-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
  gap: var(--space-2);
}

.nut-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
}

.nut-item b {
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
}

.nut-item span {
  font-size: 11px;
  color: var(--text-tertiary);
}

.archive-note {
  margin: 0;
  font-size: var(--fs-caption);
  color: var(--text-secondary);
  line-height: var(--lh);
}

.cta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding-top: var(--space-2);
  position: sticky;
  bottom: 0;
  background: linear-gradient(to top, var(--surface-0) 70%, transparent);
  padding-bottom: var(--space-2);
}

/* ---------------------------------------------------------------- 编辑 */

.editor .detail-top h1 {
  margin: 0 0 0 var(--space-2);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-row {
  display: flex;
  gap: var(--space-2);
}

.field-row .field {
  flex: 1;
}

.ing-edit,
.step-edit {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.ing-edit .wl-input,
.step-edit .wl-input {
  min-width: 0;
}

.ing-edit .wl-input:first-child {
  flex: 1;
}

.ing-edit .wl-input:nth-child(2) {
  flex: 1;
}

.step-edit textarea {
  flex: 1;
  resize: vertical;
}

.check-line {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--fs-body);
  color: var(--text-secondary);
}

/* 表单里的小按钮：scoped 样式，其它面板不共享 */
.wl-btn--sm {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  align-self: flex-start;
  font-size: var(--fs-caption);
}

/* ---------------------------------------------------------------- 做菜（恒定深色，不跟主题） */

.cook {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  /* 灶台模式永远深色：站在炉子前看白底会晃眼，原型也是这么定的 */
  background: #12211b;
  color: #e9e2d4;
}

.cook-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 48px;
  padding: 0 var(--space-3);
  flex: none;
}

.cook-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  color: inherit;
  cursor: pointer;
}

.cook-count {
  font-family: var(--font-mono);
  font-size: var(--fs-caption);
  letter-spacing: 2px;
  opacity: 0.7;
}

.cook-progress {
  height: 2px;
  background: rgba(255, 255, 255, 0.12);
  flex: none;
}

.cook-progress span {
  display: block;
  height: 100%;
  background: #c89b5a;
  transition: width var(--dur-slow) var(--ease-out);
}

.cook-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-5) var(--space-5) var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.cook-eyebrow {
  margin: 0;
  font-size: var(--fs-caption);
  letter-spacing: 2px;
  opacity: 0.6;
}

.cook-stepno {
  font-family: var(--font-mono);
  font-size: 42px;
  line-height: 1;
  color: #c89b5a;
}

.cook-text {
  margin: 0;
  font-size: 26px;
  line-height: 1.6;
  font-family: "Songti SC", "STSong", "SimSun", serif;
}

.cook-timer {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  height: 36px;
  padding: 0 var(--space-3);
  border: 1px solid rgba(200, 155, 90, 0.6);
  border-radius: 999px;
  background: rgba(200, 155, 90, 0.14);
  color: #e8c98f;
  font: inherit;
  font-size: var(--fs-body);
  cursor: pointer;
}

.cook-ings {
  font-size: var(--fs-caption);
  opacity: 0.75;
}

.cook-ings summary {
  cursor: pointer;
}

.cook-ings ul {
  margin: 6px 0 0;
  padding-left: 18px;
}

.cook-foot {
  display: flex;
  gap: var(--space-2);
  padding: var(--space-3);
  flex: none;
}

.cook-btn {
  flex: 1;
  height: 46px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: var(--radius);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: var(--fs-body);
  cursor: pointer;
}

.cook-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.cook-btn--primary {
  border-color: transparent;
  background: #c89b5a;
  color: #221a10;
  font-weight: var(--fw-medium);
}

.done {
  margin: auto;
  padding: var(--space-5);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
}

.done-seal {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  border-radius: var(--radius);
  background: #b7442d;
  color: #fff;
  font-size: 30px;
  font-family: "Songti SC", "STSong", "SimSun", serif;
  transform: rotate(-4deg);
}

.done h1 {
  margin: 0;
  font-size: 28px;
  font-family: "Songti SC", "STSong", "SimSun", serif;
}

.done p {
  margin: 0;
  font-size: var(--fs-body);
  opacity: 0.8;
}

.done-foot {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.done-foot .cook-btn {
  padding: 0 var(--space-4);
}

/* ---------------------------------------------------------------- 计时浮条 */

.timer-bar {
  position: absolute;
  left: 50%;
  bottom: var(--space-3);
  transform: translateX(-50%);
  max-width: calc(100% - 2 * var(--space-2));
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 6px 6px 6px var(--space-3);
  border: 1px solid var(--accent-line);
  border-radius: 999px;
  background: var(--surface-2);
  box-shadow: var(--shadow-popup);
  font-size: var(--fs-caption);
  z-index: 11;
}

.timer-bar > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.timer-bar b {
  flex: none;
  font-family: var(--font-mono);
  font-size: var(--fs-subtitle);
}

/* 分类条在窄屏（手机和平板）换行，避免一整排 pill 横向越界；
   宽窗口保持单行横向滚动。 */
@media (max-width: 900px) {
  .cats {
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
    overflow-x: visible;
  }

  .cat {
    flex: 0 0 auto;
  }
}

@media (max-width: 520px) {
  .brand span,
  .tab span {
    display: none;
  }

  /* 窄屏顶栏分两行：第一行品牌 + 操作，第二行页签排满整行可横向滚动 */
  .bar {
    flex-wrap: wrap;
    height: auto;
    min-height: 44px;
    row-gap: 4px;
    gap: var(--space-1);
    padding: 6px var(--space-3);
  }

  .tabs {
    order: 5;
    flex: 1 0 100%;
    margin-left: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .tabs::-webkit-scrollbar {
    display: none;
  }

  .body {
    padding: var(--space-3);
  }

  .dhero {
    padding: var(--space-3);
    gap: var(--space-2);
  }

  .dhero-seal {
    width: 44px;
    height: 44px;
    font-size: 22px;
  }

  .dhero h1 {
    font-size: 19px;
  }

  .cook-text {
    font-size: 21px;
  }
}

@media (max-width: 420px) {
  .field-row {
    flex-direction: column;
  }

  .block-head,
  .scale-head {
    flex-wrap: wrap;
  }

  .step {
    flex-wrap: wrap;
  }

  .step p {
    flex: 1 1 140px;
    min-width: 0;
  }
}

@media (min-width: 521px) and (max-height: 500px) {
  .bar {
    height: 40px;
  }
}

@media (max-height: 500px) {
  .bar {
    padding-top: 4px;
    padding-bottom: 4px;
  }

  .cook-head {
    height: 40px;
  }

  .cook-body {
    padding: var(--space-3) var(--space-4) var(--space-2);
    gap: var(--space-2);
  }

  .cook-stepno {
    font-size: 30px;
  }

  .cook-text {
    font-size: 19px;
    line-height: 1.5;
  }

  .cook-foot {
    padding: var(--space-2) var(--space-3);
  }

  .cook-btn {
    height: 40px;
  }

  .done {
    padding: var(--space-3);
    gap: var(--space-2);
  }
}
</style>
