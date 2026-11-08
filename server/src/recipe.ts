/**
 * 灶边（社团菜谱本）领域层。
 *
 * 为什么是"入库 + 成员共建"而不是照搬原型的 `window.APP_DATA`：
 * 原型把菜谱写死在 data.js 里，换台电脑就没了、也没法多人一起补。
 * 这里把菜谱放进 SQLite，收藏跟着账号走，谁都能添一道自己的菜，
 * 改和删只认作者本人（管理员兜底）。
 *
 * 数据形状刻意保留原型那套：配料是 {n, src}（菜名 + 供应商/摊位），
 * 步骤是纯文本数组 —— 份量换算靠正则读步骤里的 g/ml，所以步骤必须是
 * 人能读的自然语句，不能拆成结构化字段。
 *
 * 一条硬规则：**缺数据不等于 0**。没录营养就是 `nut` 空对象、`cal` 为
 * null，前端显示"未收录"，绝不补零。原型也是这么做的，理由一样：
 * 把"没查到"显示成"0 千卡"是骗人。
 */
import { getDb, newId, now, transaction } from './db.ts'
import { HttpError } from './files.ts'
import { BUILTIN_RECIPES } from './recipe-builtin.ts'

/** 菜名上限。40 字够写"农家小炒肉（鸡蛋干版本）"这种长名字，也拦得住整段粘进来的菜谱。 */
export const MAX_TITLE = 40
/** 分类名上限。分类是要出现在筛选条上的短标签，不是句子。 */
export const MAX_CAT = 12
/** 配料条数上限。家用菜谱很少超过 20 种，40 是给宴席菜留的余量。 */
export const MAX_INGS = 40
/** 步骤条数上限。 */
export const MAX_STEPS = 30
/** 单步文本上限。足够放"中途搅动两次，煮到南瓜化开、粥体浓稠即可"这类长句。 */
export const MAX_STEP_TEXT = 400
/** 小贴士 / 来源说明上限。 */
export const MAX_NOTE = 400
/** 营养条目上限（键值对个数）。 */
export const MAX_NUT_KEYS = 10

export interface RecipeIngredient {
  /** 配料名，如"番茄"。 */
  n: string
  /** 来源 / 摊位 / 牌子，可为空。 */
  src: string
}

export interface RecipeView {
  id: string
  title: string
  cat: string
  ings: RecipeIngredient[]
  steps: string[]
  /** 营养键值对，如 { 蛋白质: '9.2 g' }。没录就是 {}。 */
  nut: Record<string, string>
  /** 每 100g 热量（Kcal）。没录就是 null。 */
  cal: number | null
  /** 原方总重（g 或 ml）。没录就是 null。 */
  weight: number | null
  /** 门店批量份：默认展示半份。 */
  bulk: boolean
  note: string
  ownerId: string
  ownerName: string
  /** 是不是我加的（决定能不能改）。 */
  mine: boolean
  /** 我收藏了没有。 */
  fav: boolean
  /** 一共多少人收藏。 */
  favCount: number
  hasNut: boolean
  hasSteps: boolean
  /**
   * 是否为内置菜谱（老乡鸡《菜品溯源报告》/ CookLikeHOC）。
   *
   * 内置菜谱和成员自己加的菜在同一个表里，靠这一列区分：
   * 界面会给它一个「菜谱库」标识，成员自定义的菜照常显示作者。
   * 内置菜谱的 owner_id 是第一个打开菜谱本的人（表要求 NOT NULL），
   * 不代表它是这个人写的。
   */
  builtin: boolean
  createdAt: number
  updatedAt: number
}

export interface RecipeOptions {
  q?: string
  cat?: string
  favOnly?: boolean
  limit?: number
}

export interface RecipeInput {
  title: string
  cat?: string
  ings?: RecipeIngredient[]
  steps?: string[]
  nut?: Record<string, string>
  cal?: number | null
  weight?: number | null
  bulk?: boolean
  note?: string
}

interface RawRecipe {
  id: string
  title: string
  cat: string
  ings: string
  steps: string
  nut: string
  cal: number | null
  weight: number | null
  bulk: number
  note: string
  builtin: number
  source_key: string | null
  owner_id: string
  owner_name: string
  fav: number
  fav_count: number
  created_at: number
  updated_at: number
}

const RECIPE_SELECT = `
  SELECT r.*, u.display_name AS owner_name,
         (SELECT COUNT(*) FROM recipe_favorites f WHERE f.recipe_id = r.id) AS fav_count,
         EXISTS(SELECT 1 FROM recipe_favorites f WHERE f.recipe_id = r.id AND f.user_id = ?) AS fav
    FROM recipes r
    JOIN users u ON u.id = r.owner_id`

function parseJson<T>(text: string, fallback: T): T {
  try {
    const value = JSON.parse(text) as T
    return value ?? fallback
  } catch {
    return fallback
  }
}

function toView(row: RawRecipe, viewerId: string): RecipeView {
  const ings = parseJson<RecipeIngredient[]>(row.ings, [])
  const steps = parseJson<string[]>(row.steps, [])
  const nut = parseJson<Record<string, string>>(row.nut, {})
  return {
    id: row.id,
    title: row.title,
    cat: row.cat,
    ings: Array.isArray(ings) ? ings : [],
    steps: Array.isArray(steps) ? steps : [],
    nut: nut && typeof nut === 'object' ? nut : {},
    cal: row.cal,
    weight: row.weight,
    bulk: row.bulk === 1,
    note: row.note,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    mine: row.owner_id === viewerId,
    fav: row.fav === 1,
    favCount: row.fav_count,
    hasNut: Object.keys(nut && typeof nut === 'object' ? nut : {}).length > 0,
    hasSteps: Array.isArray(steps) && steps.length > 0,
    builtin: row.builtin === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function getRecipe(id: string, viewerId: string): RecipeView {
  const row = getDb().prepare(`${RECIPE_SELECT} WHERE r.id = ?`).get(viewerId, id) as RawRecipe | undefined
  if (!row) throw new HttpError(404, '这道菜不在菜谱本里')
  return toView(row, viewerId)
}

/** 分类条：只统计、不做白名单 —— 分类是成员自己起的标签。 */
export function listRecipeCategories(): Array<{ name: string; count: number }> {
  return getDb()
    .prepare('SELECT cat AS name, COUNT(*) AS count FROM recipes GROUP BY cat ORDER BY count DESC, name ASC')
    .all() as Array<{ name: string; count: number }>
}

export function listRecipes(viewerId: string, options: RecipeOptions = {}): RecipeView[] {
  ensureDemoRecipes(viewerId)
  ensureBuiltinRecipes(viewerId)
  const where: string[] = []
  const params: Array<string | number> = [viewerId]
  const q = options.q?.trim().toLowerCase() ?? ''
  if (q) {
    where.push('(LOWER(r.title) LIKE ? OR LOWER(r.cat) LIKE ? OR LOWER(r.ings) LIKE ? OR LOWER(r.steps) LIKE ?)')
    const like = `%${q}%`
    params.push(like, like, like, like)
  }
  const cat = options.cat?.trim() ?? ''
  if (cat && cat !== '全部') {
    where.push('r.cat = ?')
    params.push(cat)
  }
  if (options.favOnly) {
    where.push('EXISTS(SELECT 1 FROM recipe_favorites f WHERE f.recipe_id = r.id AND f.user_id = ?)')
    params.push(viewerId)
  }
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 400)
  const sql = `${RECIPE_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY r.updated_at DESC LIMIT ?`
  params.push(limit)
  const rows = getDb().prepare(sql).all(...params) as unknown as RawRecipe[]
  return rows.map((row) => toView(row, viewerId))
}

export function countRecipes(): number {
  const row = getDb().prepare('SELECT COUNT(*) AS n FROM recipes').get() as { n: number }
  return row.n
}

/**
 * 把入参清洗成能安全入库的形状。全量覆盖语义（PUT），
 * 所以每个字段都从头算一遍，不做"没传就保留"的局部合并。
 */
function normalize(input: RecipeInput): {
  title: string
  cat: string
  ings: RecipeIngredient[]
  steps: string[]
  nut: Record<string, string>
  cal: number | null
  weight: number | null
  bulk: boolean
  note: string
} {
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!title) throw new HttpError(400, '先给这道菜起个名字')
  if (title.length > MAX_TITLE) throw new HttpError(400, `菜名最多 ${MAX_TITLE} 字`)

  const cat = (typeof input.cat === 'string' ? input.cat.trim() : '') || '家常'
  if (cat.length > MAX_CAT) throw new HttpError(400, `分类名最多 ${MAX_CAT} 字`)

  const rawIngs = Array.isArray(input.ings) ? input.ings : []
  if (rawIngs.length > MAX_INGS) throw new HttpError(400, `配料最多 ${MAX_INGS} 条`)
  const ings: RecipeIngredient[] = []
  for (const item of rawIngs) {
    const n = typeof item?.n === 'string' ? item.n.trim() : ''
    if (!n) continue
    const src = typeof item?.src === 'string' ? item.src.trim() : ''
    ings.push({ n: n.slice(0, MAX_TITLE), src: src.slice(0, MAX_TITLE) })
  }

  const rawSteps = Array.isArray(input.steps) ? input.steps : []
  if (rawSteps.length > MAX_STEPS) throw new HttpError(400, `步骤最多 ${MAX_STEPS} 步`)
  const steps: string[] = []
  for (const item of rawSteps) {
    const text = typeof item === 'string' ? item.trim() : ''
    if (!text) continue
    steps.push(text.slice(0, MAX_STEP_TEXT))
  }

  const nut: Record<string, string> = {}
  const rawNut = input.nut && typeof input.nut === 'object' ? input.nut : {}
  for (const [key, value] of Object.entries(rawNut)) {
    const k = String(key).trim().slice(0, 20)
    const v = typeof value === 'string' ? value.trim().slice(0, 20) : ''
    if (!k || !v) continue
    nut[k] = v
    if (Object.keys(nut).length >= MAX_NUT_KEYS) break
  }

  const cal = typeof input.cal === 'number' && Number.isFinite(input.cal) && input.cal >= 0 ? input.cal : null
  const weight = typeof input.weight === 'number' && Number.isFinite(input.weight) && input.weight > 0 ? input.weight : null
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, MAX_NOTE) : ''

  return { title, cat, ings, steps, nut, cal, weight, bulk: input.bulk === true, note }
}

export function createRecipe(input: RecipeInput, ownerId: string): RecipeView {
  const data = normalize(input)
  const id = newId('rcp')
  const ts = now()
  getDb()
    .prepare(
      `INSERT INTO recipes (id, title, cat, ings, steps, nut, cal, weight, bulk, note, owner_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      data.title,
      data.cat,
      JSON.stringify(data.ings),
      JSON.stringify(data.steps),
      JSON.stringify(data.nut),
      data.cal,
      data.weight,
      data.bulk ? 1 : 0,
      data.note,
      ownerId,
      ts,
      ts,
    )
  return getRecipe(id, ownerId)
}

export function updateRecipe(id: string, viewerId: string, isAdmin: boolean, input: RecipeInput): RecipeView {
  const current = getRecipe(id, viewerId)
  if (!current.mine && !isAdmin) throw new HttpError(403, '只能改自己加的菜谱')
  const data = normalize(input)
  getDb()
    .prepare(
      `UPDATE recipes SET title = ?, cat = ?, ings = ?, steps = ?, nut = ?, cal = ?, weight = ?, bulk = ?, note = ?, updated_at = ?
        WHERE id = ?`,
    )
    .run(
      data.title,
      data.cat,
      JSON.stringify(data.ings),
      JSON.stringify(data.steps),
      JSON.stringify(data.nut),
      data.cal,
      data.weight,
      data.bulk ? 1 : 0,
      data.note,
      now(),
      id,
    )
  return getRecipe(id, viewerId)
}

export function deleteRecipe(id: string, viewerId: string, isAdmin: boolean): RecipeView {
  const current = getRecipe(id, viewerId)
  if (!current.mine && !isAdmin) throw new HttpError(403, '只能删自己加的菜谱')
  // recipe_favorites 靠 ON DELETE CASCADE 跟着走，不用手删。
  getDb().prepare('DELETE FROM recipes WHERE id = ?').run(id)
  return current
}

export function setFavorite(id: string, userId: string, fav: boolean): RecipeView {
  getRecipe(id, userId)
  if (fav) {
    getDb()
      .prepare('INSERT OR IGNORE INTO recipe_favorites (user_id, recipe_id, created_at) VALUES (?, ?, ?)')
      .run(userId, id, now())
  } else {
    getDb().prepare('DELETE FROM recipe_favorites WHERE user_id = ? AND recipe_id = ?').run(userId, id)
  }
  return getRecipe(id, userId)
}

/**
 * 六条示例配方（来自灶边原型 www/js/data.js，MIT）。
 *
 * 为什么在**第一次有人打开菜谱本时**再灌，而不是像财物分类那样在启动时灌：
 * recipes.owner_id 是 NOT NULL 外键，启动那一刻库里可能一个账号都没有，
 * 硬灌会直接违反外键。用第一个打开菜谱本的人当作者，语义上也说得通：
 * 这是"大家共同的底子"，谁先来谁先拥有，之后可以自己改。
 *
 * 只在一条都没有的时候灌（跟 seedAssetCategories 同一个规矩），
 * 所以有人把示例删光了也不会被塞回来。
 */
export function ensureDemoRecipes(ownerId: string): void {
  if (countRecipes() > 0) return
  transaction(() => {
    for (const demo of DEMO_RECIPES) {
      const ts = now()
      getDb()
        .prepare(
          `INSERT INTO recipes (id, title, cat, ings, steps, nut, cal, weight, bulk, note, owner_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          newId('rcp'),
          demo.title,
          demo.cat,
          JSON.stringify(demo.ings.map((n) => ({ n, src: '' }))),
          JSON.stringify(demo.steps),
          JSON.stringify(demo.nut),
          demo.cal,
          demo.weight,
          demo.bulk ? 1 : 0,
          '示例配方：来自灶边原型，MIT 授权，可随意改。',
          ownerId,
          ts,
          ts,
        )
    }
  })
}

/**
 * 内置菜谱：老乡鸡《菜品溯源报告》（CookLikeHOC 整理），共 180 道。
 *
 * 与 6 条示例配方的区别：
 *  - 示例配方只在**空库**时灌一次；内置菜谱每次打开菜谱本都会补齐缺的 ——
 *    以后内置数据加了新菜，现有库也能自动拿到。
 *  - **只补缺，不删不改**：自定义菜谱（source_key 为 NULL）一条都不碰；
 *    标题+分类已经存在的（包括成员自己加的、以及 6 条示例）直接跳过，
 *    同名时以现有那条为准。
 *
 * owner_id 用第一个打开菜谱本的人 —— 表要求 NOT NULL，而内置菜谱不属于
 * 任何成员。界面靠 builtin 列识别它们，不靠作者。
 */
/**
 * 进程内只扫一次。
 *
 * listRecipes 在搜索框每次输入时都会被调用；不设这个标记的话，每敲一个字
 * 都要把 185 行的标题+分类拉出来比一遍。内置数据只随代码发布变化，而代码
 * 发布了进程必然重启，所以"每个进程扫一次"是准确的。
 */
let builtinsEnsured = false

export function ensureBuiltinRecipes(ownerId: string): void {
  if (builtinsEnsured) return
  const existing = new Set(
    (getDb().prepare('SELECT title, cat FROM recipes').all() as Array<{ title: string; cat: string }>).map(
      (r) => `${r.cat}\u0000${r.title}`,
    ),
  )
  const missing = BUILTIN_RECIPES.filter((r) => !existing.has(`${r.cat}\u0000${r.title}`))
  if (missing.length === 0) {
    builtinsEnsured = true
    return
  }

  transaction(() => {
    const ts = now()
    const insert = getDb().prepare(
      `INSERT OR IGNORE INTO recipes
         (id, title, cat, ings, steps, nut, cal, weight, bulk, note, owner_id, created_at, updated_at, builtin, source_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    )
    for (const r of missing) {
      insert.run(
        newId('rcp'),
        r.title,
        r.cat,
        JSON.stringify(r.ings),
        JSON.stringify(r.steps),
        JSON.stringify(r.nut),
        r.cal,
        r.weight,
        r.bulk ? 1 : 0,
        r.note,
        ownerId,
        ts,
        ts,
        r.sourceKey,
      )
    }
  })
  builtinsEnsured = true
}

interface DemoRecipe {
  title: string
  cat: string
  ings: string[]
  steps: string[]
  nut: Record<string, string>
  cal: number | null
  weight: number | null
  bulk: boolean
}

const DEMO_RECIPES: DemoRecipe[] = [
  {
    title: '番茄炒蛋',
    cat: '炒菜',
    ings: ['番茄', '鸡蛋', '小葱', '盐', '白糖', '食用油'],
    steps: [
      '番茄切块，鸡蛋加少许盐打散，小葱切葱花。',
      '热锅下油，倒入蛋液炒至刚刚凝固，盛出备用。',
      '余油下番茄，加盐和白糖炒出汁，倒回鸡蛋翻匀，撒葱花出锅。',
    ],
    nut: { 热量: '168 Kcal', 蛋白质: '9.2 g', 脂肪: '11.4 g', 碳水化合物: '7.1 g', 钠: '420 mg' },
    cal: 168,
    weight: 650,
    bulk: false,
  },
  {
    title: '清蒸鲈鱼',
    cat: '蒸菜',
    ings: ['鲈鱼', '姜', '小葱', '蒸鱼豉油', '食用油'],
    steps: [
      '鲈鱼处理干净，两面划刀，鱼身铺姜片和葱段。',
      '水开后上锅，大火蒸 8 分钟，关火焖 2 分钟。',
      '倒掉盘里的汁水，拣去旧姜葱，淋上蒸鱼豉油。',
      '铺新鲜葱丝，浇一勺烧热的食用油激香。',
    ],
    nut: {},
    cal: 190,
    weight: 900,
    bulk: false,
  },
  {
    title: '葱油拌面',
    cat: '主食',
    ings: ['面条', '小葱', '生抽', '老抽', '白糖', '食用油'],
    steps: [
      '小葱切段，冷油下锅，小火熬到葱段焦黄，捞出葱油。',
      '生抽、老抽、白糖调成料汁，倒进葱油里小火煮开。',
      '面条煮熟捞出，淋两勺葱油汁，拌匀后撒上葱段。',
    ],
    nut: {},
    cal: null,
    weight: 450,
    bulk: false,
  },
  {
    title: '小米南瓜粥',
    cat: '早餐',
    ings: ['小米', '南瓜', '水'],
    steps: [
      '小米淘洗两遍，南瓜去皮切成小块。',
      '水烧开，下小米和南瓜，转小火煮 25 分钟。',
      '中途搅动两次，煮到南瓜化开、粥体浓稠即可。',
    ],
    nut: {},
    cal: 46,
    weight: 1850,
    bulk: true,
  },
  {
    title: '番茄豆腐汤',
    cat: '汤',
    ings: ['番茄', '嫩豆腐', '水', '盐', '香油'],
    steps: ['番茄切块，嫩豆腐切成小方块。', '少油炒软番茄，加水烧开，下豆腐煮 5 分钟，加盐和香油。'],
    nut: {},
    cal: 52,
    weight: 1100,
    bulk: false,
  },
  {
    title: '柠檬水',
    cat: '饮品',
    ings: ['柠檬', '水', '蜂蜜'],
    steps: [],
    nut: {},
    cal: null,
    weight: 900,
    bulk: false,
  },
]
