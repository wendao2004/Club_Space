/**
 * TypeWords（/typewords/）集成测试：静态 SPA 托管 + 平台账号同步接口。
 *
 * 不依赖 Nuxt/浏览器：验证静态产物可访问、CSP 兼容（无内联可执行脚本/importmap）、
 * 深层路由回退、词库资源完整，以及 /api/typewords/sync 的鉴权、校验与用户隔离。
 */
const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const SUFFIX = String(process.pid).slice(-5)

let passed = 0
let failed = 0
const ok = (name, extra = '') => { passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}` : ''}`) }
const bad = (name, detail) => { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`) }
const assert = (cond, name, detail = '') => (cond ? ok(name, detail) : bad(name, detail || '断言失败'))
const eq = (a, b, name) => assert(JSON.stringify(a) === JSON.stringify(b), name, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`)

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
    try { json = JSON.parse(text) } catch { json = text }
    return { status: res.status, body: json, text, headers: res.headers }
  }
  return request
}

async function get(path, opts = {}) {
  return await fetch(`${BASE}${path}`, opts)
}

console.log('\n【TypeWords · 静态 SPA 与同步接口】')

// ---------------------------------------------------------------- 准备账号
const anon = makeClient()
let res = await anon('/api/typewords/sync')
eq(res.status, 401, '未登录 GET 同步数据返回 401')
res = await anon('/api/typewords/sync', 'PUT', { rows: [] })
eq(res.status, 401, '未登录 PUT 同步数据返回 401')

const alice = makeClient()
res = await alice('/api/auth/register', 'POST', { username: `twa${SUFFIX}`, displayName: 'TypeWords 甲', password: 'tw-pass-2026' })
if (res.status !== 200) res = await alice('/api/auth/login', 'POST', { username: `twa${SUFFIX}`, password: 'tw-pass-2026' })
eq(res.status, 200, '账号就绪：甲')

const bob = makeClient()
{
  const inv = await alice('/api/admin/invites', 'POST', { role: 'member', maxUses: 1, expiresInDays: 1, note: 'tw test' })
  res = await bob('/api/auth/register', 'POST', { username: `twb${SUFFIX}`, displayName: 'TypeWords 乙', password: 'tw-pass-2026', inviteCode: inv.body?.code })
  if (res.status !== 200) res = await bob('/api/auth/login', 'POST', { username: `twb${SUFFIX}`, password: 'tw-pass-2026' })
  eq(res.status, 200, '账号就绪：乙')
}

// ---------------------------------------------------------------- 同步 API
console.log('\n【同步接口】')
{
  res = await alice('/api/typewords/sync')
  eq(res.status, 200, 'GET 同步数据 200')
  eq(res.body.rows, [], '新用户同步数据为空')

  const t1 = '2026-12-27T01:00:00.000Z'
  res = await alice('/api/typewords/sync', 'PUT', {
    rows: [
      { type: 'dict', data: { word: { studyIndex: 1 }, fsrsData: { cancel: { due: '2027-01-01' } } }, data_version: 4, updated_at: t1 },
      { type: 'setting', data: { theme: 'dark', perDayStudyNumber: 20 }, data_version: 23, updated_at: t1 },
      { type: 'practice_word', data: null, data_version: 2, updated_at: t1 },
    ],
  })
  eq(res.status, 200, 'PUT 保存 3 个状态槽位 200')
  assert(res.body.ok === true, 'PUT 返回 ok')

  res = await alice('/api/typewords/sync')
  eq(res.body.rows.length, 3, 'GET 读回 3 行')
  const dictRow = res.body.rows.find((r) => r.type === 'dict')
  eq(dictRow?.data?.word?.studyIndex, 1, 'dict 数据原样读回（JSON 反序列化）')
  eq(dictRow?.data_version, 4, 'dict data_version 正确')
  eq(dictRow?.updated_at, t1, 'dict updated_at 原样保留')
  const pwRow = res.body.rows.find((r) => r.type === 'practice_word')
  eq(pwRow?.data, null, '可保存 null 状态槽位')

  res = await alice('/api/typewords/sync?meta=1')
  eq(res.body.rows.length, 3, 'meta=1 返回 3 行元数据')
  assert(res.body.rows.every((r) => !('data' in r)), 'meta=1 不返回 data 正文')

  // 幂等 upsert
  const t2 = '2026-12-27T02:00:00.000Z'
  res = await alice('/api/typewords/sync', 'PUT', { rows: [{ type: 'dict', data: { word: { studyIndex: 2 } }, data_version: 4, updated_at: t2 }] })
  eq(res.status, 200, '同类型再次 PUT 200')
  res = await alice('/api/typewords/sync')
  eq(res.body.rows.length, 3, 'upsert 不产生重复行')
  eq(res.body.rows.find((r) => r.type === 'dict')?.data?.word?.studyIndex, 2, 'upsert 覆盖为最新值')

  // 校验
  res = await alice('/api/typewords/sync', 'PUT', { rows: 'bad' })
  eq(res.status, 400, 'rows 非数组 400')
  res = await alice('/api/typewords/sync', 'PUT', { rows: [{ type: 'evil', data: {}, data_version: 1, updated_at: t2 }] })
  eq(res.status, 400, '未知类型 400')
  res = await alice('/api/typewords/sync', 'PUT', { rows: [{ type: 'dict', data: {}, data_version: 1, updated_at: 'not-a-date' }] })
  eq(res.status, 400, '非法 updated_at 400')
  res = await alice('/api/typewords/sync', 'PUT', {
    rows: Array.from({ length: 5 }, () => ({ type: 'dict', data: {}, data_version: 1, updated_at: t2 })),
  })
  eq(res.status, 400, '单次超过 4 行 400')

  // 用户隔离
  res = await bob('/api/typewords/sync')
  eq(res.status, 200, '乙 GET 200')
  eq(res.body.rows, [], '乙看不到甲的同步数据')
  res = await bob('/api/typewords/sync', 'PUT', { rows: [{ type: 'dict', data: { word: { studyIndex: 9 } }, data_version: 4, updated_at: t2 }] })
  eq(res.status, 200, '乙写入自己的数据')
  res = await alice('/api/typewords/sync')
  eq(res.body.rows.find((r) => r.type === 'dict')?.data?.word?.studyIndex, 2, '乙写入不影响甲')
  eq(res.body.rows.length, 3, '甲仍有自己的 3 行')
}

// ---------------------------------------------------------------- 静态托管
console.log('\n【静态托管 / CSP / 词库】')
{
  const redirect = await get('/typewords', { redirect: 'manual' })
  assert(redirect.status === 301 || redirect.status === 302, '/typewords 不带斜杠重定向', String(redirect.status))

  for (const path of ['/typewords/', '/typewords/words/', '/typewords/index.html', '/typewords/200.html']) {
    const r = await get(path)
    const html = await r.text()
    assert(r.status === 200, `页面可访问：${path}`, String(r.status))
    assert(html.includes('/typewords/_nuxt/'), `${path} 引用带前缀的构建资源`)
    assert(!/<script(?![^>]*\bsrc=)(?![^>]*type=["']application\/json["'])[^>]*>/i.test(html), `${path} 无内联可执行脚本（CSP 兼容）`)
    assert(!/type=["']importmap["']/i.test(html), `${path} 无内联 importmap（CSP 兼容）`)
    assert(!/<(?:script|link)[^>]+(?:src|href)=["']https?:\/\//i.test(html), `${path} 不引用外网脚本/样式`)
  }

  const wordsRedirect = await get('/typewords/words', { redirect: 'manual' })
  assert([200, 301, 302].includes(wordsRedirect.status), '/typewords/words 可进入（直达或补斜杠）', String(wordsRedirect.status))
  if (wordsRedirect.status === 200) assert((await wordsRedirect.text()).includes('/typewords/_nuxt/'), '/typewords/words 返回应用页面')
  else assert((wordsRedirect.headers.get('location') ?? '').includes('/typewords/words/'), '/typewords/words 重定向到带斜杠地址', wordsRedirect.headers.get('location') ?? '')

  // 深层 SPA 路由回退
  const deep = await get('/typewords/practice-words/1')
  const deepHtml = await deep.text()
  assert(deep.status === 200 && deepHtml.includes('/typewords/_nuxt/'), '深层路由 /typewords/practice-words/1 回落 200.html', String(deep.status))
  const missingAsset = await get('/typewords/_nuxt/definitely-missing.js')
  eq(missingAsset.status, 404, '缺失的 _nuxt 静态资源返回 404（不回落 HTML）')
  const missingExt = await get('/typewords/imgs/no-such.png')
  eq(missingExt.status, 404, '缺失的带扩展名文件返回 404')

  // 构建资源
  const indexHtml = await (await get('/typewords/')).text()
  const entry = /src="(\/typewords\/_nuxt\/[^"]+\.js)"/.exec(indexHtml)?.[1]
  assert(!!entry, '入口模块脚本可解析')
  if (entry) {
    const js = await get(entry)
    assert(js.status === 200, '入口 JS 可访问', String(js.status))
    assert((js.headers.get('content-type') ?? '').includes('javascript'), '入口 JS MIME 正确', js.headers.get('content-type') ?? '')
    const jsText = await js.text()
    assert(!jsText.includes('#entry'), '构建 JS 不再引用未映射的 #entry 说明符')
  }

  // 词库
  const list = await (await get('/typewords/list/word.json')).json()
  const ids = new Set(list.map((d) => d.enName))
  for (const id of ['cet4', 'cet6', 'kaoyan', 'coder', 'mysql']) assert(ids.has(id), `词库列表包含 ${id}`)
  for (const d of list) {
    const r = await get(`/typewords/dicts/en/word/${d.url}`)
    const words = await r.json()
    assert(r.status === 200 && Array.isArray(words), `词库文件可读：${d.url}`, String(r.status))
    eq(words.length, d.length, `词库长度与清单一致：${d.enName}`)
    assert(words.every((w) => typeof w.word === 'string' && w.word && Array.isArray(w.trans)), `词库词条结构完整：${d.enName}`)
  }
  const articleList = await (await get('/typewords/list/article.json')).json()
  assert(articleList.some((a) => a.enName === 'nce1'), '文章清单包含新概念英语 1')
  const nce = await get('/typewords/dicts/en/article/NCE_1.json')
  assert(nce.status === 200 && Array.isArray(await nce.json()), 'NCE1 文章资源可读')

  // 音频/依赖库都在 /typewords/ 前缀下
  for (const path of ['/typewords/sound/beep.wav', '/typewords/libs/Shepherd.14.5.1.mjs.js', '/typewords/favicon.ico']) {
    const r = await get(path)
    assert(r.status === 200, `本地资源可访问：${path}`, String(r.status))
  }
  const removedAnalytics = await get('/typewords/libs/t.js')
  eq(removedAnalytics.status, 404, '统计脚本 t.js 已移除')
  for (const path of ['/typewords/LICENSE', '/typewords/SOURCE.txt']) {
    const r = await get(path)
    assert(r.status === 200, `GPL 许可/对应源码说明可访问：${path}`, String(r.status))
  }
  const lic = await (await get('/typewords/LICENSE')).text()
  assert(lic.includes('GNU GENERAL PUBLIC LICENSE') && lic.includes('Version 3'), 'LICENSE 为 GPL-3.0 原文')
  const srcInfo = await (await get('/typewords/SOURCE.txt')).text()
  assert(srcInfo.includes('apps/typewords/upstream') && srcInfo.includes('2365041420a50c4dc1c598a46b9527fbc5ee84e7'), 'SOURCE.txt 指向对应源码与上游 commit')
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
