/**
 * 灶边（社团菜谱本）路由。模式同 poll.ts / whiteboard.ts：
 * 鉴权、参数清洗、审计、广播都在路由层，领域逻辑在 recipe.ts。
 *
 * 广播只带"哪条菜谱发生了什么变化"，客户端收到后重拉列表 ——
 * 不推整条菜谱，省得处理"别人改到一半的内容要不要覆盖我"这种合并问题。
 */
import type { FastifyInstance } from 'fastify'
import {
  createRecipe,
  deleteRecipe,
  getRecipe,
  listRecipeCategories,
  listRecipes,
  setFavorite,
  updateRecipe,
  type RecipeIngredient,
  type RecipeInput,
} from '../recipe.ts'
import { audit } from '../audit.ts'
import { broadcast } from '../realtime.ts'
import { roleAtLeast } from '../auth.ts'
import { actorIp, enforceRateLimit, requireUser } from './auth-guard.ts'

/** 把前端传上来的 body 洗成 RecipeInput：认不出来的字段一律当没传。 */
function toInput(body: Record<string, unknown>): RecipeInput {
  const ings: RecipeIngredient[] = []
  if (Array.isArray(body.ings)) {
    for (const item of body.ings) {
      if (!item || typeof item !== 'object') continue
      const row = item as { n?: unknown; src?: unknown }
      if (typeof row.n !== 'string' || !row.n.trim()) continue
      ings.push({ n: row.n, src: typeof row.src === 'string' ? row.src : '' })
    }
  }
  const steps: string[] = []
  if (Array.isArray(body.steps)) {
    for (const item of body.steps) {
      if (typeof item === 'string' && item.trim()) steps.push(item)
    }
  }
  const nut: Record<string, string> = {}
  if (body.nut && typeof body.nut === 'object') {
    for (const [key, value] of Object.entries(body.nut as Record<string, unknown>)) {
      if (typeof value === 'string') nut[key] = value
    }
  }
  return {
    title: typeof body.title === 'string' ? body.title : '',
    cat: typeof body.cat === 'string' ? body.cat : '',
    ings,
    steps,
    nut,
    cal: typeof body.cal === 'number' ? body.cal : null,
    weight: typeof body.weight === 'number' ? body.weight : null,
    bulk: body.bulk === true,
    note: typeof body.note === 'string' ? body.note : '',
  }
}

export function registerRecipeRoutes(app: FastifyInstance): void {
  app.get('/api/recipes', async (req) => {
    const user = requireUser(req)
    const q = req.query as { q?: string; cat?: string; fav?: string; limit?: string }
    const recipes = listRecipes(user.id, {
      q: typeof q.q === 'string' ? q.q : '',
      cat: typeof q.cat === 'string' ? q.cat : '',
      favOnly: q.fav === '1',
      // 默认 500：内置 180 道 + 成员自己加的菜，200 已经快装不下了。
      limit: Number.parseInt(q.limit ?? '500', 10) || 500,
    })
    return { recipes, categories: listRecipeCategories() }
  })

  app.get('/api/recipes/:id', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    return { recipe: getRecipe(id, user.id) }
  })

  app.post('/api/recipes', async (req) => {
    const user = requireUser(req)
    // 按账号而不是 IP：办公室整层在同一个 NAT 后面，按 IP 会互相误伤。
    enforceRateLimit(req, 'recipeWrite', `:${user.id}`, true)
    const recipe = createRecipe(toInput(req.body as Record<string, unknown>), user.id)
    audit({
      actorId: user.id,
      actorIp: actorIp(req),
      category: 'system',
      action: 'recipe-create',
      target: recipe.id,
      payload: { title: recipe.title, cat: recipe.cat, ings: recipe.ings.length, steps: recipe.steps.length },
    })
    broadcast({ type: 'recipe', data: { reason: 'created', recipeId: recipe.id, actorId: user.id } })
    return { recipe }
  })

  app.put('/api/recipes/:id', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    enforceRateLimit(req, 'recipeWrite', `:${user.id}`, true)
    const recipe = updateRecipe(id, user.id, roleAtLeast(user.role, 'admin'), toInput(req.body as Record<string, unknown>))
    audit({
      actorId: user.id,
      actorIp: actorIp(req),
      category: 'system',
      action: 'recipe-update',
      target: id,
      payload: { title: recipe.title, cat: recipe.cat, byAdmin: !recipe.mine },
    })
    broadcast({ type: 'recipe', data: { reason: 'updated', recipeId: id, actorId: user.id } })
    return { recipe }
  })

  app.delete('/api/recipes/:id', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    // 先读一遍：删完就查不到了，而审计里要留下"删的是谁的、叫什么"。
    const before = deleteRecipe(id, user.id, roleAtLeast(user.role, 'admin'))
    audit({
      actorId: user.id,
      actorIp: actorIp(req),
      category: 'system',
      action: 'recipe-delete',
      target: id,
      payload: { title: before.title, ownerId: before.ownerId, favCount: before.favCount, byAdmin: !before.mine },
    })
    broadcast({ type: 'recipe', data: { reason: 'deleted', recipeId: id, actorId: user.id } })
    return { ok: true }
  })

  // 收藏是"我的"状态，改完只广播给所有人重拉计数，不区分是谁改的。
  app.post('/api/recipes/:id/favorite', async (req) => {
    const user = requireUser(req)
    const { id } = req.params as { id: string }
    const body = req.body as { fav?: unknown }
    const recipe = setFavorite(id, user.id, body.fav !== false)
    broadcast({ type: 'recipe', data: { reason: 'favorite', recipeId: id, actorId: user.id } })
    return { recipe }
  })
}
