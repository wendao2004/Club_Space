/**
 * 灶边（菜谱本）状态。
 *
 * 跟 board.ts / poll.ts 一个模式：一份列表 + 几个筛选，服务端广播就重拉。
 * 故意**不缓存详情**：菜谱详情页要读"我收藏了没有""是不是我加的"，这些
 * 都是随人而变的字段，从列表里取同一条就够了，多存一份只会两处不同步。
 */
import { defineStore } from 'pinia'
import { api, ApiError, type Recipe, type RecipeCategory, type RecipeInput } from '@/api'
import { useRealtime, type RealtimeEventName } from '@/stores/realtime'

const RECIPE = 'recipe' satisfies RealtimeEventName

let offRealtime: Array<() => void> = []

interface State {
  recipes: Recipe[]
  categories: RecipeCategory[]
  loading: boolean
  submitting: boolean
  error: string | null
  /** 搜索词（菜名 / 分类 / 配料 / 步骤里找）。 */
  query: string
  /** 选中分类；'全部' 表示不筛。 */
  cat: string
  /** 只看我收藏的。 */
  favOnly: boolean
  connected: boolean
}

export const useRecipe = defineStore('recipe', {
  state: (): State => ({
    recipes: [],
    categories: [],
    loading: false,
    submitting: false,
    error: null,
    query: '',
    cat: '全部',
    favOnly: false,
    connected: false,
  }),

  getters: {
    /** 我收藏了几道（"我的"页要显示）。 */
    favCount: (state): number => state.recipes.filter((r) => r.fav).length,
    /** 多少人添过菜（按 ownerId 去重，不是按条数）。 */
    contributors: (state): number => new Set(state.recipes.map((r) => r.ownerId)).size,
    /** 首页推荐位：优先有营养的，其次步骤多的，各取一条，最多 3 条。 */
    picks: (state): Recipe[] => {
      const pool = state.recipes.filter((r) => r.hasSteps)
      const sorted = [...pool].sort((a, b) => {
        if (a.hasNut !== b.hasNut) return a.hasNut ? -1 : 1
        return b.steps.length - a.steps.length
      })
      return sorted.slice(0, 3)
    },
  },

  actions: {
    connectRealtime() {
      for (const off of offRealtime) off()
      offRealtime = []
      const rt = useRealtime()
      rt.connect()
      this.connected = rt.connected
      offRealtime = [
        rt.onStatus((connected) => {
          this.connected = connected
        }),
        rt.on(RECIPE, () => {
          void this.load()
        }),
        rt.onResync(() => {
          void this.load()
        }),
      ]
    },

    async load() {
      this.loading = true
      try {
        const { recipes, categories } = await api.recipes.list({
          q: this.query,
          cat: this.cat === '全部' ? '' : this.cat,
          favOnly: this.favOnly,
        })
        this.recipes = recipes
        this.categories = categories
        this.error = null
      } catch (err) {
        this.error = messageOf(err, '加载菜谱失败')
      } finally {
        this.loading = false
      }
    },

    /** 建一道新菜。成功返回新建的那条（外面要直接跳到它的详情页）。 */
    async create(input: RecipeInput): Promise<Recipe | null> {
      if (this.submitting) return null
      this.submitting = true
      try {
        const { recipe } = await api.recipes.create(input)
        this.error = null
        return recipe
      } catch (err) {
        this.error = messageOf(err, '保存菜谱失败')
        return null
      } finally {
        this.submitting = false
      }
    },

    async update(id: string, input: RecipeInput): Promise<boolean> {
      if (this.submitting) return false
      this.submitting = true
      try {
        const { recipe } = await api.recipes.update(id, input)
        this.recipes = this.recipes.map((r) => (r.id === id ? recipe : r))
        this.error = null
        return true
      } catch (err) {
        this.error = messageOf(err, '保存菜谱失败')
        return false
      } finally {
        this.submitting = false
      }
    },

    async remove(id: string): Promise<boolean> {
      try {
        await api.recipes.remove(id)
        this.recipes = this.recipes.filter((r) => r.id !== id)
        this.error = null
        return true
      } catch (err) {
        this.error = messageOf(err, '删除菜谱失败')
        return false
      }
    },

    /** 收藏/取消。乐观更新：先动手，失败再回滚并报错。 */
    async toggleFavorite(id: string) {
      const target = this.recipes.find((r) => r.id === id)
      if (!target) return
      const next = !target.fav
      const patch = (fav: boolean) => {
        this.recipes = this.recipes.map((r) =>
          r.id === id ? { ...r, fav, favCount: Math.max(0, r.favCount + (fav ? 1 : -1)) } : r,
        )
      }
      patch(next)
      try {
        const { recipe } = await api.recipes.setFavorite(id, next)
        this.recipes = this.recipes.map((r) => (r.id === id ? recipe : r))
        this.error = null
      } catch (err) {
        patch(!next)
        this.error = messageOf(err, '收藏没保存上')
      }
    },

    setQuery(query: string) {
      this.query = query
    },

    setCat(cat: string) {
      this.cat = cat
    },

    setFavOnly(favOnly: boolean) {
      this.favOnly = favOnly
    },
  },
})

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return fallback
}
