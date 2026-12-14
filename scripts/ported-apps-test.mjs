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

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 仓库根：字典文件是否构建进前端产物，要看 web/dist/club/。 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const SUFFIX = String(process.pid).slice(-5)

/** 与 server/src/config.ts 的 PORTED_APPS 保持一致。 */
// 这些应用用宿主的运行期汉化层（表格用上游自带的官方简中，不在其中）。
const ZH_APPS = new Set([
  'notes', 'calendar', 'contacts', 'wiki', 'tasks', 'meetings', 'survey',
  'signatures', 'pdf', 'presentation', 'documents', 'whiteboard',
])

const APPS = [
  { name: 'records', label: '数据表' },
  { name: 'documents', label: '文档' },
  { name: 'notes', label: '笔记' },
  { name: 'presentation', label: '演示' },
  { name: 'pdf', label: 'PDF' },
  { name: 'spreadsheet', label: '表格' },
  { name: 'whiteboard', label: '白板' },
  { name: 'calendar', label: '日历' },
  { name: 'contacts', label: '通讯录' },
  { name: 'wiki', label: '维基' },
  { name: 'tasks', label: '任务清单' },
  { name: 'meetings', label: '会议' },
  { name: 'survey', label: '问卷' },
  { name: 'signatures', label: '签名' },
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

  // 汉化层：十二个用汉化层的应用（除表格用官方简中之外的全部）都要
  // 挂上自己的字典文件，且字典文件真的存在于前端产物里 ——
  // 少了字典标签页面就是英文，少了文件则是 404 + 控制台报错。
  if (ZH_APPS.has(app.name)) {
    assert(html.includes(`/club/zh-cn-${app.name}.js`), '入口挂了应用自己的汉化字典')
    assert(existsSync(join(ROOT, 'web', 'dist', 'club', `zh-cn-${app.name}.js`)), '字典文件已构建进前端产物')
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

// ---------------------------------------------------------------- kv 列表与删除

/**
 * 垫片的 `kv.list(pattern, returnValues)` 靠服务端的"全量列出"端点。
 *
 * contacts / calendar 的键长这样：`contact:<uuid>`、`cal:mail:inv:<id>` ——
 * 键里有**冒号**，服务端的键名白名单必须放行它，又不能放行 `/` 和 `..`
 * （键会拼进文件名）。值写 null 的残留条目不许出现在列表里。
 */
console.log('\n【kv 列表与删除（contacts 应用上验）】')
{
  const app = 'contacts'
  const put = (key, value) => me(`/api/${app}/kv/${encodeURIComponent(key)}`, 'PUT', { value })
  await put(`contact:${SUFFIX}`, { name: '张三', phone: '13800000000' })
  await put(`cal:pref:${SUFFIX}`, { theme: 'dark' })

  const single = await me(`/api/${app}/kv/${encodeURIComponent(`contact:${SUFFIX}`)}`)
  assert(single.body?.value?.name === '张三', '冒号键可写可读', JSON.stringify(single.body))

  const listed = await me(`/api/${app}/kv`)
  const keys = (listed.body?.items ?? []).map((it) => it.key)
  assert(keys.includes(`contact:${SUFFIX}`), '全量列表包含冒号键')
  assert(keys.includes(`cal:pref:${SUFFIX}`), '全量列表包含第二个键')

  // 值为 null 的条目是旧版 del 的残留形状，不许出现
  await put(`legacy:${SUFFIX}`, null)
  const afterNull = await me(`/api/${app}/kv`)
  assert(
    !(afterNull.body?.items ?? []).some((it) => it.key === `legacy:${SUFFIX}`),
    '值为 null 的条目不进列表',
  )

  const del = await me(`/api/${app}/kv/${encodeURIComponent(`cal:pref:${SUFFIX}`)}`, 'DELETE')
  assert(del.status === 200, '删除一条（200）', String(del.status))
  const afterDel = await me(`/api/${app}/kv`)
  assert(
    !(afterDel.body?.items ?? []).some((it) => it.key === `cal:pref:${SUFFIX}`),
    '删除后列表里没有它',
  )
  const gone = await me(`/api/${app}/kv/${encodeURIComponent(`cal:pref:${SUFFIX}`)}`)
  // 服务端删了就 404；垫片把 404 翻译成 null —— 两种形状都对
  assert(
    gone.status === 404 || gone.body?.value === null,
    '读已删除的键得到空（404 或 null）',
    `${gone.status} ${JSON.stringify(gone.body)}`,
  )

  // 键拼进文件名，穿越与分隔符必须在门口就被拒
  for (const bad of ['..%2Fevil', 'a..b', 'x%2Fy', 'x%5Cy']) {
    const res = await me(`/api/${app}/kv/${bad}`, 'DELETE')
    assert(res.status === 400, `非法键被拒（400）：${decodeURIComponent(bad)}`, String(res.status))
  }

  // 清理探针
  await me(`/api/${app}/kv/${encodeURIComponent(`contact:${SUFFIX}`)}`, 'DELETE')
}

// ---------------------------------------------------------------- @node 直通

/**
 * 文件管理器双击文件 → 移植应用直接读写**文件区里那一份**。
 *
 * 通道是 `@node/<文件id>/<名字>`（见 routes/app-storage.ts）。这一段专测它，
 * 因为它是本轮唯一"应用能碰到用户真实文件"的入口，出错的后果不是界面难看，
 * 而是**改错别人的文件**或**改坏了却显示保存成功**。
 */
console.log('\n【@node 直通（文件区里的真实文件）】')
{
  const { createHash } = await import('node:crypto')
  const bytes = Buffer.from(`NODE-BRIDGE-${SUFFIX}-original`)
  const sha = createHash('sha256').update(bytes).digest('hex')

  // 1. 在自己空间的根目录放一份文件
  const init = await me('/api/uploads', 'POST', {
    parentId: null,
    name: `桥接-${SUFFIX}.txt`,
    size: bytes.byteLength,
    sha256: sha,
    space: 'private',
  })
  assert(init.status === 200, '开启上传会话', String(init.status))
  const uploadId = init.body?.uploadId
  if (!uploadId) throw new Error(`上传会话没拿到：${JSON.stringify(init.body)}`)
  await me(`/api/uploads/${uploadId}/chunk?offset=0`, 'PUT', bytes)
  const done = await me(`/api/uploads/${uploadId}/complete`, 'POST', {})
  const nodeId = done.body?.nodeId
  assert(!!nodeId, '文件落盘并拿到 node id', nodeId ?? JSON.stringify(done.body))
  if (!nodeId) throw new Error('没有 node id，后面的断言都无从谈起')

  const nodeName = `桥接-${SUFFIX}.txt`
  const rel = `@node/${nodeId}/${nodeName}`

  // 2. 未登录一律拒绝：这是"能碰到用户文件"的入口，不能有匿名读
  {
    const anon = await fetch(`${BASE}/api/documents/blob/${rel}`)
    assert(anon.status === 401, '未登录读 @node 返回 401', String(anon.status))
  }

  // 3. 读回来必须**逐字节一致**（走的是内容寻址那份 blob）
  {
    const read = await me(`/api/documents/blob/${rel}`)
    assert(read.status === 200, '应用能读到文件区里的文件', String(read.status))
    assert(read.text.includes(`NODE-BRIDGE-${SUFFIX}-original`), '读到的内容正确')
  }

  // 4. stat 认得它（应用打开文件前会先 stat）
  {
    const st = await me(`/api/documents/stat?path=${encodeURIComponent(rel)}`)
    assert(st.body?.name === nodeName, 'stat 返回文件名', st.body?.name ?? '(无)')
    assert(st.body?.size === bytes.byteLength, 'stat 返回正确大小', String(st.body?.size))
    assert(st.body?.isDir === false, 'stat 标记为文件')
  }

  // 5. 从应用里保存 → 原地改写同一个 node（id 不变、名字不变）
  {
    const next = Buffer.from(`NODE-BRIDGE-${SUFFIX}-edited`)
    const put = await me(`/api/documents/blob/${rel}`, 'PUT', next)
    assert(put.status === 200, '应用保存写回文件区', String(put.status))
    assert(put.body?.path === rel, '返回的仍是同一个节点的路径', String(put.body?.path))

    const again = await me(`/api/documents/blob/${rel}`)
    assert(again.text.includes('edited'), '保存后读到的是新内容')

    // 关键：**文件区里那一份也变了**，而不是复制出去改
    const viaFiles = await me(`/api/files/${nodeId}/download`)
    assert(viaFiles.text.includes('edited'), '文件管理器里看到的就是新内容')
  }

  // 6. 别人读不到（个人空间）
  {
    // 第二个账号要邀请码（第一个注册的人是 owner，之后一律持码，见 auth/register）。
    // 用当前这个 owner 发一张一次性邀请，注册一个"旁人"。
    const invite = await me('/api/admin/invites', 'POST', { role: 'member', maxUses: 1 })
    const code = invite.body?.code
    assert(!!code, '管理员能发邀请码', code ?? JSON.stringify(invite.body))

    const bob = makeClient()
    const reg = await bob('/api/auth/register', 'POST', {
      username: `portedbob${SUFFIX}`,
      displayName: '旁人',
      password: 'ported-bob-2026',
      inviteCode: code,
    })
    assert(reg.status === 200, '第二个账号注册成功', `${reg.status} ${JSON.stringify(reg.body)}`)
    const peek = await bob(`/api/documents/blob/${rel}`)
    assert(
      peek.status === 403 || peek.status === 404,
      '别人的个人文件读不到（403/404）',
      String(peek.status),
    )
    const sneak = await bob(`/api/documents/blob/${rel}`, 'PUT', Buffer.from('hacked'))
    assert(
      sneak.status === 403 || sneak.status === 404,
      '别人的个人文件改不了（403/404）',
      String(sneak.status),
    )
  }

  // 7. 路径穿越：`@node` 不是"免检通道"，`..` 一律拒。
  //
  // 用 `?path=` 而不是路径段：WHATWG URL 解析会**先把 `..`（含 `%2e%2e`）
  // 规范化掉**，所以从路径段根本送不到服务端 —— 但查询串的值不会被规范化，
  // 那才是真正能到达 safeRel 的形状，也是唯一值得测的形状。
  {
    const cases = [
      ['@node/../x.txt', '裸的 ../'],
      ['@node/%2e%2e/x.txt', '编码过的 ../'],
      ['/etc/passwd', '绝对路径'],
    ]
    for (const [path, label] of cases) {
      const res = await me(`/api/documents/stat?path=${encodeURIComponent(path)}`)
      assert(res.status === 400, `拒绝${label}（400）`, String(res.status))
    }
    const empty = await me('/api/documents/blob/@node//x.txt')
    assert(empty.status === 400, '拒绝空段（400）', String(empty.status))
  }

  // 8. 应用里删掉 = 文件区里那份也没了
  {
    const del = await me(`/api/documents/blob/${rel}`, 'DELETE')
    assert(del.status === 204, '应用删除返回 204', String(del.status))
    const gone = await me(`/api/files/${nodeId}/download`)
    assert(gone.status === 404, '文件区里那份确实没了', String(gone.status))
  }
}

// ---------------------------------------------------------------- 汇总

console.log(
  `\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`,
)
process.exit(failed === 0 ? 0 : 1)
