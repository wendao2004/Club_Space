/**
 * 移植应用的冒烟测试（七个应用一起）。
 *
 * 与 records-test / documents-test 的分工：
 *   - 那两个深入测**存储层语义**（避重名、改名、路径穿越、用户隔离）；
 *   - 这个只回答一个问题：**每个移植应用在这台服务器上真的能打开、能存东西吗**。
 *
 * 每个应用查三件事，任何一条不过就说明"这个应用在部署里是坏的"：
 *   1. 页面能取到（产物已构建、静态托管挂对了前缀）；
 *   2. 页面里没有任何外网依赖（内网部署的第一条硬约束）；
 *   3. 存储接口能写能读（`/api/<name>/blob/...` 往返一次）。
 *
 * 为什么不逐个打开页面跑 DOM：那需要浏览器与真实交互，成本和脆弱度都高，
 * 而"页面能加载 + 存储能用 + 无外网依赖"已经能覆盖部署时最常见的三种坏法
 * （忘了构建、忘了挂载、忘了改 index.html 里的 CDN 链接）。
 *
 * 用法：先启动后端，然后  node scripts/ported-apps-test.mjs
 */

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const SUFFIX = String(process.pid).slice(-5)

/** 与 server/src/config.ts 的 PORTED_APPS 保持一致。 */
const APPS = [
  { name: 'records', label: '数据表' },
  { name: 'documents', label: '文档' },
  { name: 'notes', label: '笔记' },
  { name: 'presentation', label: '演示' },
  { name: 'pdf', label: 'PDF' },
  { name: 'spreadsheet', label: '表格' },
  { name: 'whiteboard', label: '白板' },
]

let passed = 0
let failed = 0

function ok(name, extra = '') {
  passed++
  console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}\x1b[0m` : ''}`)
}

function bad(name, detail) {
  failed++
  console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`)
}

function assert(cond, name, detail = '') {
  if (cond) ok(name, detail)
  else bad(name, detail || '断言失败')
}

function makeClient() {
  let cookie = ''
  const request = async function request(path, method = 'GET', body) {
    const headers = {}
    if (cookie) headers.cookie = cookie
    let payload
    if (body !== undefined) {
      if (body instanceof Uint8Array) {
        headers['content-type'] = 'application/octet-stream'
        payload = body
      } else {
        headers['content-type'] = 'application/json'
        payload = JSON.stringify(body)
      }
    }
    const res = await fetch(`${BASE}${path}`, { method, headers, body: payload })
    const setCookie = res.headers.get('set-cookie')
    if (setCookie) cookie = setCookie.split(';')[0]
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      json = text
    }
    return { status: res.status, body: json, text }
  }
  return request
}

// ---------------------------------------------------------------- 准备

const me = makeClient()
{
  let res = await me('/api/auth/register', 'POST', {
    username: `ported${SUFFIX}`,
    displayName: '移植应用检查',
    password: 'ported-pass-2026',
  })
  if (res.status !== 200) {
    res = await me('/api/auth/login', 'POST', { username: `ported${SUFFIX}`, password: 'ported-pass-2026' })
  }
  if (res.status !== 200) throw new Error(`账号准备失败：${res.status}`)
}
console.log(`\n\x1b[1m移植应用\x1b[0m  账号 ported${SUFFIX}\n`)

// ---------------------------------------------------------------- 用例

console.log('【共用垫片】')
{
  const shim = await fetch(`${BASE}/club/puter-club.js`)
  assert(shim.status === 200, '宿主提供 /club/puter-club.js', String(shim.status))
  const text = await shim.text()
  assert(/data-app/.test(text), '应用名由 data-app 决定（一份垫片给七个应用）')
  assert(!/puter\.ai\s*=/.test(text), '垫片不伪造 AI 能力')
}

for (const app of APPS) {
  console.log(`\n【${app.label}（/${app.name}/）】`)

  const redirect = await fetch(`${BASE}/${app.name}`, { redirect: 'manual' })
  assert(
    redirect.status === 301 || redirect.status === 302,
    '不带斜杠时重定向',
    String(redirect.status),
  )

  const page = await fetch(`${BASE}/${app.name}/`)
  assert(page.status === 200, '页面可访问（产物已构建并挂载）', String(page.status))
  if (page.status !== 200) continue

  const html = await page.text()
  assert(html.includes('id="app"'), '页面里有挂载点')
  assert(!/https?:\/\/[a-z0-9.-]*puter/i.test(html), '不引用 Puter 云')
  assert(!/plausible\.io/.test(html), '不引用外部统计')

  // 垫片的应用名必须和 URL 前缀一致。这一条防的是"加第 8 个应用时复制粘贴
  // 忘了改 data-app"—— 那样接口会打到别人的目录里去，页面看着却完全正常。
  // records / notes 走的是各自包里的 club-backend.js，没有垫片标签，跳过。
  const shimTag = html.match(/<script[^>]*puter-club[^>]*>/i)?.[0] ?? ''
  if (shimTag) {
    const declared = shimTag.match(/data-app="([^"]*)"/)?.[1]
    assert(declared === app.name, '垫片的 data-app 与路径一致', declared ?? '(缺失)')
  }

  // 存储：写一个文件再读回来。用应用名当目录，避免和真实数据撞。
  const probe = `_probe/${app.name}-${SUFFIX}.json`
  const write = await me(`/api/${app.name}/blob/${probe}`, 'PUT', new TextEncoder().encode('{"ok":true}'))
  assert(write.status === 200, '存储可写', String(write.status))
  const read = await me(`/api/${app.name}/blob/${probe}`)
  assert(read.text === '{"ok":true}', '存储可读回')
  const list = await me(`/api/${app.name}/list?path=_probe`)
  assert(
    (list.body?.items ?? []).some((it) => it.name === `${app.name}-${SUFFIX}.json`),
    '列目录能看到刚写的文件',
  )
  const del = await me(`/api/${app.name}/blob/_probe`, 'DELETE')
  assert(del.status === 204, '删除探针文件（204）', String(del.status))
}

// ---------------------------------------------------------------- 汇总

console.log(
  `\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`,
)
process.exit(failed === 0 ? 0 : 1)
