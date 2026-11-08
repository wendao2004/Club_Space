/**
 * 灶边（社团菜谱本）HTTP 层测试。
 *
 * 命脉有三条，测的就是这三条：
 *   1. 谁能改谁 —— 自己的菜能改能删、别人的只能看（管理员兜底）。
 *      成员共建最容易烂的地方就是这里：一个 PUT 忘了判 mine，
 *      第二天大家的配方就互相覆盖了。
 *   2. 收藏跟账号走 —— 收藏存服务端而不是浏览器本地。A 收藏之后
 *      重新登录还得是收藏着，B 看同一条只有收藏数变、自己的 fav 不变。
 *   3. 缺数据不等于 0 —— 没录营养的菜 cal 必须是 null、hasNut 必须 false，
 *      接口层绝不能顺手补个 0。补零在界面上就是这道菜 0 千卡。
 *
 * 用法：先启动后端（干净库），然后  node scripts/recipe-test.mjs
 */

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const SUFFIX = String(process.pid).slice(-5)

let passed = 0
let failed = 0

function ok(name, extra = '') {
  passed++
  console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}` : ''}`)
}

function bad(name, detail) {
  failed++
  console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`)
}

function assert(cond, name, detail = '') {
  if (cond) ok(name, detail)
  else bad(name, detail || '断言失败')
}

function eq(actual, expected, name) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) ok(name)
  else bad(name, `期望 ${b}，实际 ${a}`)
}

function makeClient() {
  let cookie = ''
  const request = async function request(path, method = 'GET', body) {
    const headers = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (cookie) headers.cookie = cookie
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const setCookie = res.headers.get('set-cookie')
    if (setCookie) cookie = setCookie.split(';')[0]
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      json = text
    }
    return { status: res.status, body: json }
  }
  return request
}

// ---------------------------------------------------------------- 准备

console.log('【准备】')

/** 首个注册的用户就是创建者（admin）；后续成员要走邀请码。 */
const creator = makeClient()
{
  let res = await creator('/api/auth/register', 'POST', {
    username: `recipec${SUFFIX}`,
    displayName: '厨房管理员',
    password: 'recipe-pass-2026',
  })
  if (res.status !== 200) {
    res = await creator('/api/auth/login', 'POST', {
      username: `recipec${SUFFIX}`,
      password: 'recipe-pass-2026',
    })
  }
  assert(res.status === 200, '账号就绪：厨房管理员', `status=${res.status}`)
}

async function makeMember(username, display) {
  const client = makeClient()
  const inv = await creator('/api/admin/invites', 'POST', {
    role: 'member',
    maxUses: 1,
    expiresInDays: 1,
    note: 'recipe 测试',
  })
  let res = await client('/api/auth/register', 'POST', {
    username,
    displayName: display,
    password: 'recipe-pass-2026',
    inviteCode: inv.body?.code,
  })
  if (res.status !== 200) {
    res = await client('/api/auth/login', 'POST', { username, password: 'recipe-pass-2026' })
  }
  assert(res.status === 200, `账号就绪：${display}`, `status=${res.status}`)
  return client
}

const alice = await makeMember(`recipealice${SUFFIX}`, '小爱')
const bob = await makeMember(`recipebob${SUFFIX}`, '小波')

// ---------------------------------------------------------------- 未登录

console.log('\n【未登录】')

{
  const anon = makeClient()
  let res = await anon('/api/recipes')
  assert(res.status === 401, '游客读列表被拒', `status=${res.status}`)
  res = await anon('/api/recipes', 'POST', { title: '偷偷加的菜' })
  assert(res.status === 401, '游客建菜谱被拒', `status=${res.status}`)
}

// ---------------------------------------------------------------- 示例数据

console.log('\n【示例数据】')

const list = (await alice('/api/recipes')).body
assert(Array.isArray(list?.recipes), '列表接口直接可用')
const demoTitles = (list?.recipes ?? []).map((r) => r.title)
assert(demoTitles.includes('番茄炒蛋'), '空库首次打开就灌进示例配方（番茄炒蛋）')
assert(demoTitles.includes('柠檬水'), '示例配方之一：柠檬水')
// 6 条示例 + 内置菜谱（180 条里「小米南瓜粥」与示例同名，按标题跳过）
assert((list?.recipes ?? []).length >= 180, '内置菜谱已全部接入', `${list?.recipes?.length ?? 0} 道`)
assert((list?.categories ?? []).length >= 5, '分类条有内容', `${list?.categories?.length ?? 0} 个分类`)
assert(demoTitles.includes('宫保鸡丁'), '内置菜谱之一：宫保鸡丁')
assert(demoTitles.includes('梅菜扣肉'), '内置菜谱之一：梅菜扣肉')
const builtinSample = (list?.recipes ?? []).find((r) => r.title === '宫保鸡丁')
eq(builtinSample?.builtin, true, '内置菜谱 marked builtin=true')
assert((builtinSample?.note ?? '').includes('老乡鸡'), '内置菜谱带来源说明')
assert(
  (list?.recipes ?? []).filter((r) => r.builtin).length >= 170,
  '内置菜谱数量正确',
  `${(list?.recipes ?? []).filter((r) => r.builtin).length} 道`,
)

const again = (await bob('/api/recipes')).body
eq(
  (again?.recipes ?? []).length,
  (list?.recipes ?? []).length,
  '第二个人打开不会重复灌内置/示例菜谱',
)

// ---------------------------------------------------------------- 缺数据不等于 0

console.log('\n【缺数据不等于 0】')

const lemon = (list?.recipes ?? []).find((r) => r.title === '柠檬水')
assert(!!lemon, '找到柠檬水')
eq(lemon?.cal, null, '没录热量时 cal 是 null，不是 0')
eq(lemon?.hasNut, false, '没录营养时 hasNut 为 false')
eq(lemon?.nut, {}, '没录营养时 nut 是空对象')
eq(lemon?.hasSteps, false, '柠檬水在原型里就没有步骤')
const egg = (list?.recipes ?? []).find((r) => r.title === '番茄炒蛋')
eq(egg?.hasNut, true, '番茄炒蛋有营养')
eq(egg?.cal, 168, '番茄炒蛋每 100g 热量 168 Kcal')
eq(egg?.steps?.length, 3, '番茄炒蛋三步')
eq(egg?.ingredients, undefined, '配料字段名沿用原型的 ings（不留 ingredients 别名）')
eq(Array.isArray(egg?.ings), true, '配料是 {n, src} 结构')
eq(egg?.ings?.[0]?.n, '番茄', '第一条配料是番茄')

// ---------------------------------------------------------------- 创建与校验

console.log('\n【创建与校验】')

let res = await alice('/api/recipes', 'POST', { title: '   ' })
assert(res.status === 400, '空菜名被拒', `status=${res.status}`)

res = await alice('/api/recipes', 'POST', { title: 'x'.repeat(41) })
assert(res.status === 400, '菜名超过 40 字被拒', `status=${res.status}`)

res = await alice('/api/recipes', 'POST', {
  title: '测试菜',
  cat: '测试分类',
  ings: [{ n: '番茄', src: '菜市场' }, { n: '   ' }, 'not-an-object', { n: '鸡蛋' }],
  steps: ['番茄 250 g 切块，大火炒 3 分钟。', '   ', 42, '加鸡蛋'],
  nut: { 蛋白质: '9.2 g', 空值: '', 数字: 42 },
  cal: null,
  weight: -5,
  bulk: false,
  note: '测试用',
})
const draft = res.body?.recipe
assert(res.status === 200 && !!draft?.id, '成员建了一道菜', draft?.id ?? `status=${res.status}`)
eq(draft?.ings?.map((i) => i.n), ['番茄', '鸡蛋'], '空白/非对象的配料被过滤')
eq(draft?.ings?.[0]?.src, '菜市场', '配料来源保留')
eq(draft?.steps?.length, 2, '空白/非字符串的步骤被过滤')
eq(draft?.nut, { 蛋白质: '9.2 g' }, '营养只留非空字符串值')
eq(draft?.cal, null, 'cal 传 null 就存 null')
eq(draft?.weight, null, '负数重量当没传')
eq(draft?.mine, true, '自己加的菜 mine 为 true')
eq(draft?.ownerName, '小爱', '作者名取自账号资料')
eq(draft?.cat, '测试分类', '分类原样保存')
eq(draft?.builtin, false, '自定义菜谱不会被标成内置')

res = await alice('/api/recipes', 'POST', { title: '没分类的菜' })
eq(res.body?.recipe?.cat, '家常', '没填分类时落到「家常」')

// 再列一次（会跑一遍"补齐内置菜谱"）—— 自定义菜谱必须原样还在，
// 不能被内置数据覆盖或删掉。
const afterCustom = (await alice('/api/recipes')).body
assert(
  (afterCustom?.recipes ?? []).some((r) => r.id === draft.id),
  '补齐内置菜谱不会删除/覆盖自定义菜谱',
)
eq(
  (afterCustom?.recipes ?? []).find((r) => r.id === draft.id)?.builtin,
  false,
  '自定义菜谱仍然不是内置',
)

// ---------------------------------------------------------------- 权限边界

console.log('\n【权限边界】')

res = await bob(`/api/recipes/${draft.id}`)
eq(res.status, 200, '别人能看这道菜')
eq(res.body?.recipe?.mine, false, '别人看的时候 mine 为 false')

res = await bob(`/api/recipes/${draft.id}`, 'PUT', { title: '被改掉的名字' })
assert(res.status === 403, '★ 改别人的菜被拒（403）', `status=${res.status}`)

res = await bob(`/api/recipes/${draft.id}`, 'DELETE')
assert(res.status === 403, '★ 删别人的菜被拒（403）', `status=${res.status}`)

res = await alice(`/api/recipes/${draft.id}`)
eq(res.body?.recipe?.title, '测试菜', '★ 越权请求没有留下任何痕迹')

res = await alice(`/api/recipes/${draft.id}`, 'PUT', { title: '改名后的菜', cat: '测试分类', steps: ['改过的步骤'] })
eq(res.status, 200, '作者能改自己的菜')
eq(res.body?.recipe?.title, '改名后的菜', '改动生效')
eq(res.body?.recipe?.steps, ['改过的步骤'], 'PUT 是全量覆盖：没传的步骤被清掉')

res = await creator(`/api/recipes/${draft.id}`, 'PUT', { title: '管理员修正过的菜', cat: '测试分类' })
eq(res.status, 200, '管理员能改别人的菜')
eq(res.body?.recipe?.mine, false, '管理员改别人的菜时 mine 仍是 false（不是变成自己的）')

res = await alice('/api/recipes/rcp_not_exists', 'PUT', { title: 'x' })
assert(res.status === 404, '改不存在的菜 404', `status=${res.status}`)

// ---------------------------------------------------------------- 收藏跟账号走

console.log('\n【收藏跟账号走】')

res = await alice(`/api/recipes/${draft.id}/favorite`, 'POST', { fav: true })
eq(res.status, 200, '收藏成功')
eq(res.body?.recipe?.fav, true, '收藏后 fav 为 true')
eq(res.body?.recipe?.favCount, 1, '收藏数变 1')

res = await bob(`/api/recipes/${draft.id}`)
eq(res.body?.recipe?.favCount, 1, '别人看到收藏数是 1')
eq(res.body?.recipe?.fav, false, '★ 别人的收藏不会算成我的收藏')

res = await alice(`/api/recipes/${draft.id}/favorite`, 'POST', { fav: true })
eq(res.body?.recipe?.favCount, 1, '★ 重复收藏不会重复计数')

{
  const relogin = makeClient()
  let r2 = await relogin('/api/auth/login', 'POST', {
    username: `recipealice${SUFFIX}`,
    password: 'recipe-pass-2026',
  })
  assert(r2.status === 200, '小爱重新登录', `status=${r2.status}`)
  r2 = await relogin(`/api/recipes/${draft.id}`)
  eq(r2.body?.recipe?.fav, true, '★ 换一次登录收藏还在（收藏跟账号走）')
}

res = await alice('/api/recipes?fav=1')
eq(res.body?.recipes?.map((r) => r.id), [draft.id], '只看收藏时只有这一条')
res = await bob('/api/recipes?fav=1')
eq(res.body?.recipes, [], '别人的收藏列表是空的（收藏按人隔离）')

res = await alice(`/api/recipes/${draft.id}/favorite`, 'POST', { fav: false })
eq(res.body?.recipe?.fav, false, '取消收藏')
eq(res.body?.recipe?.favCount, 0, '取消后计数归零')

res = await alice(`/api/recipes/${draft.id}/favorite`, 'POST', {})
eq(res.body?.recipe?.fav, true, 'body 不传 fav 时按收藏处理')

res = await alice('/api/recipes/rcp_not_exists/favorite', 'POST', { fav: true })
assert(res.status === 404, '收藏不存在的菜 404', `status=${res.status}`)

// ---------------------------------------------------------------- 搜索与筛选

console.log('\n【搜索与筛选】')

res = await alice('/api/recipes?q=番茄')
const hits = (res.body?.recipes ?? []).map((r) => r.title)
assert(hits.includes('番茄炒蛋') && hits.includes('番茄豆腐汤'), '按菜名搜到两条番茄', hits.join('/'))
assert(!hits.includes('柠檬水'), '不相干的菜没被搜出来')

res = await alice('/api/recipes?q=鸡蛋')
assert((res.body?.recipes ?? []).some((r) => r.title === '番茄炒蛋'), '★ 按配料搜也能搜到（搜的是 ings）')

res = await alice('/api/recipes?cat=汤')
const soups = res.body?.recipes ?? []
assert(soups.some((r) => r.title === '番茄豆腐汤'), '按分类筛选包含番茄豆腐汤', soups.map((r) => r.title).join('/'))
assert(soups.every((r) => r.cat === '汤'), '分类筛选结果都属于「汤」', soups.map((r) => r.cat).join('/'))

res = await alice('/api/recipes?cat=全部')
assert((res.body?.recipes ?? []).length >= 6, '分类「全部」等于不筛')

// ---------------------------------------------------------------- 删除

console.log('\n【删除】')

res = await creator(`/api/recipes/${draft.id}`, 'DELETE')
eq(res.status, 200, '管理员删除别人的菜')
res = await alice(`/api/recipes/${draft.id}`)
assert(res.status === 404, '删完之后详情 404', `status=${res.status}`)
res = await alice('/api/recipes?fav=1')
eq(res.body?.recipes, [], '★ 删菜谱时收藏记录跟着级联删掉（不留悬挂行）')

res = await alice('/api/recipes/rcp_not_exists', 'DELETE')
assert(res.status === 404, '删不存在的菜 404', `status=${res.status}`)

// ---------------------------------------------------------------- 汇总

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
process.exitCode = failed === 0 ? 0 : 1
