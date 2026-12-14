/**
 * 文字处理器（documents）存储层 HTTP 测试。
 *
 * 测的是新写的 `/api/documents/*`（实现在 routes/app-storage.ts，records 也在用
 * 同一套），不是上游应用本身 —— 上游有自己的测试套件，那些跑不到这里。
 *
 * 与 records 那套的区别，正是文档应用多要的三件事：
 *
 *  - **列目录**：首屏的文档列表来自 `readdir('Documents')`，目录不存在要能和
 *    "空目录"区分开（前者 404，上游据此静默跳过）；
 *  - **避重名**：新建文档时撞名必须换一个名字，不能覆盖旧稿；
 *  - **改名**：改名不能覆盖已有的同名文件（会丢一份稿子）。
 *
 * 用法：先启动后端，然后  node scripts/documents-test.mjs
 */

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const SUFFIX = String(process.pid).slice(-5)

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

function eq(actual, expected, name) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) ok(name)
  else bad(name, `期望 ${b}，实际 ${a}`)
}

function makeClient() {
  let cookie = ''
  const request = async function request(path, method = 'GET', body, options = {}) {
    const headers = { ...(options.headers ?? {}) }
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
    const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, redirect: options.redirect ?? 'follow' })
    const setCookie = res.headers.get('set-cookie')
    if (setCookie) cookie = setCookie.split(';')[0]
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      json = text
    }
    return { status: res.status, body: json, text, headers: res.headers }
  }
  request.currentCookie = () => cookie
  return request
}

/** 文档应用里存的是二进制 .docx；测试用一小段带中文的字节流代表它。 */
const bytes = (text) => new TextEncoder().encode(text)
const DOC = 'PK\u0003\u0004 假的 docx 字节：测试只关心原样往返，不解析 zip。'

// ---------------------------------------------------------------- 准备

const admin = makeClient()
{
  let res = await admin('/api/auth/register', 'POST', {
    username: `docadmin${SUFFIX}`,
    displayName: '文档管理员',
    password: 'documents-pass-2026',
  })
  if (res.status !== 200) {
    res = await admin('/api/auth/login', 'POST', { username: `docadmin${SUFFIX}`, password: 'documents-pass-2026' })
  }
  if (res.status !== 200) throw new Error(`管理员账号准备失败：${res.status}`)
}

async function makeMember(username, displayName) {
  const client = makeClient()
  const inv = await admin('/api/admin/invites', 'POST', { role: 'member', maxUses: 1, expiresInDays: 1, note: 'documents 测试' })
  let res = await client('/api/auth/register', 'POST', {
    username,
    displayName,
    password: 'documents-pass-2026',
    inviteCode: inv.body?.code,
  })
  if (res.status !== 200) {
    res = await client('/api/auth/login', 'POST', { username, password: 'documents-pass-2026' })
  }
  if (res.status !== 200) throw new Error(`账号 ${username} 准备失败：${res.status}`)
  return client
}

const alice = await makeMember(`doca${SUFFIX}`, '甲')
const bob = await makeMember(`docb${SUFFIX}`, '乙')
console.log(`\n\x1b[1m文档存储\x1b[0m  账号 docadmin${SUFFIX} / doca${SUFFIX} / docb${SUFFIX}\n`)

// ---------------------------------------------------------------- 用例

console.log('\n【鉴权】')
{
  const anon = makeClient()
  assert((await anon('/api/documents/list?path=Documents')).status === 401, '未登录不能列目录（401）')
  assert((await anon('/api/documents/blob/Documents/a.docx')).status === 401, '未登录不能读文件（401）')
  assert((await anon('/api/documents/blob/Documents/a.docx', 'PUT', bytes(DOC))).status === 401, '未登录不能写文件（401）')
}

console.log('\n【首屏：目录还不存在】')
{
  const list = await alice('/api/documents/list?path=Documents')
  assert(list.status === 404, '还没有 Documents 目录时是 404（上游据此静默当成空列表）', String(list.status))

  const stat = await alice('/api/documents/stat?path=Documents/%E6%8A%A5%E5%91%8A.docx')
  assert(stat.status === 404, '不存在的文件 stat 是 404', String(stat.status))
}

console.log('\n【新建与避重名】')
{
  const first = await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx?dedupe=1', 'PUT', bytes(DOC))
  assert(first.status === 200, '新建 报告.docx 成功', String(first.status))
  eq(first.body?.path, 'Documents/报告.docx', '返回实际路径（中文文件名原样）')
  assert(first.body?.name === '报告.docx' && first.body?.isDir === false, '返回 name / isDir')

  // 第二次同名新建：服务端必须换名，而不是覆盖掉刚写的稿子
  const second = await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx?dedupe=1', 'PUT', bytes('第二份'))
  eq(second.body?.path, 'Documents/报告 (1).docx', '撞名时自动换成 "报告 (1).docx"')

  const third = await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx?dedupe=1', 'PUT', bytes('第三份'))
  eq(third.body?.path, 'Documents/报告 (2).docx', '再撞名继续递增')

  const kept = await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx')
  assert(kept.text === DOC, '原来那份没有被覆盖', kept.text.slice(0, 12))

  // overwrite=0 是"撞名就报错"的那条路（上游给 createFile 用）
  const conflict = await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx?overwrite=0', 'PUT', bytes('不该写进去'))
  assert(conflict.status === 409, 'overwrite=0 且已存在时是 409', String(conflict.status))

  // 默认（不带参数）就是覆盖：自动保存走这条
  const overwrite = await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx', 'PUT', bytes('保存后的正文'))
  assert(overwrite.status === 200, '默认覆盖写入成功', String(overwrite.status))
  const after = await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx')
  assert(after.text === '保存后的正文', '覆盖后内容已更新')
}

console.log('\n【列目录】')
{
  const list = await alice('/api/documents/list?path=Documents')
  assert(list.status === 200, '列 Documents 成功', String(list.status))
  const items = list.body?.items ?? []
  eq(items.map((i) => i.name), ['报告 (1).docx', '报告 (2).docx', '报告.docx'], '三个文件都在，顺序稳定')
  assert(items.every((i) => i.path.startsWith('Documents/') && typeof i.size === 'number'), '条目带相对路径与大小')
  assert(items.every((i) => i.modified > 1e12), 'modified 是毫秒时间戳')

  // 子目录要能列出来（上游的"文件夹"视图靠 isDir）
  await alice('/api/documents/blob/Documents/%E5%AD%90%E7%9B%AE%E5%BD%95/x.docx', 'PUT', bytes(DOC))
  const withDir = await alice('/api/documents/list?path=Documents')
  const dir = (withDir.body?.items ?? []).find((i) => i.name === '子目录')
  assert(!!dir && dir.isDir === true, '子目录以 isDir=true 出现')

  const inner = await alice('/api/documents/list?path=Documents/%E5%AD%90%E7%9B%AE%E5%BD%95')
  eq((inner.body?.items ?? []).map((i) => i.name), ['x.docx'], '能列出子目录里的文件')
}

console.log('\n【改名】')
{
  const renamed = await alice('/api/documents/rename', 'POST', { from: 'Documents/报告 (2).docx', name: '定稿.docx' })
  assert(renamed.status === 200, '改名成功', String(renamed.status))
  eq(renamed.body?.path, 'Documents/定稿.docx', '返回新路径')
  assert((await alice('/api/documents/blob/Documents/%E5%AE%9A%E7%A8%BF.docx')).status === 200, '新名字能读到')
  assert((await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A%20(2).docx')).status === 404, '旧名字已不存在')

  const clash = await alice('/api/documents/rename', 'POST', { from: 'Documents/定稿.docx', name: '报告.docx' })
  assert(clash.status === 409, '改成已存在的名字是 409（不覆盖）', String(clash.status))

  const missing = await alice('/api/documents/rename', 'POST', { from: 'Documents/没有这个.docx', name: 'x.docx' })
  assert(missing.status === 404, '改不存在的文件是 404', String(missing.status))

  const escape = await alice('/api/documents/rename', 'POST', { from: 'Documents/定稿.docx', name: '../跑出去.docx' })
  assert(escape.status === 400, '文件名里带 ../ 被拒（400）', String(escape.status))
}

console.log('\n【路径穿越与隔离】')
{
  for (const path of ['%2e%2e%2frecb%2findex.json', 'Documents%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd', '%2fetc%2fpasswd']) {
    const res = await alice(`/api/documents/blob/${path}`)
    assert(res.status === 400 || res.status === 404, `拒绝穿越 ${path}`, String(res.status))
  }

  assert((await bob('/api/documents/list?path=Documents')).status === 404, '乙看不到甲的目录（404）')
  assert((await bob('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx')).status === 404, '乙读不到甲的文件（404）')
  const bobWrite = await bob('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx', 'PUT', bytes('乙的稿子'))
  assert(bobWrite.status === 200, '乙可以在自己的树下写同名文件')
  assert((await alice('/api/documents/blob/Documents/%E6%8A%A5%E5%91%8A.docx')).text === '保存后的正文', '乙写入不影响甲的内容')
}

console.log('\n【删除】')
{
  assert((await alice('/api/documents/blob/Documents/%E5%AD%90%E7%9B%AE%E5%BD%95', 'DELETE')).status === 204, '删整个目录（204）')
  assert((await alice('/api/documents/list?path=Documents/%E5%AD%90%E7%9B%AE%E5%BD%95')).status === 404, '目录下的内容一并消失')
  assert((await alice('/api/documents/blob/Documents/%E5%AD%90%E7%9B%AE%E5%BD%95', 'DELETE')).status === 204, '重复删除仍然成功（幂等）')
}

console.log('\n【静态产物】')
{
  const redirect = await fetch(`${BASE}/documents`, { redirect: 'manual' })
  assert(redirect.status === 302 || redirect.status === 301, '/documents 重定向到带斜杠的地址', String(redirect.status))

  const page = await fetch(`${BASE}/documents/`)
  assert(page.status === 200, '/documents/ 返回页面', String(page.status))
  const html = await page.text()
  assert(html.includes('id="app"'), '页面里是文档应用的挂载点')
  assert(!/https?:\/\/[a-z0-9.-]*puter/i.test(html), '产物不引用 Puter 云')
  assert(!/plausible\.io/.test(html), '产物不引用外部统计脚本')
  assert(html.includes('/club/puter-club.js'), '页面加载了宿主提供的 puter 垫片')

  // 垫片只有一份，由宿主（web/public/club）发布，所有移植应用共用。
  const shim = await fetch(`${BASE}/club/puter-club.js`)
  assert(shim.status === 200, '垫片随前端产物一起发布', String(shim.status))
  const shimText = await shim.text()
  assert(shimText.includes('/api/${APP}'), '垫片按 data-app 拼出 /api/<app>')
  assert(shimText.includes('dataset?.app'), '应用名来自 script 标签的 data-app')
}

// ---------------------------------------------------------------- 汇总

console.log(
  `\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`,
)
process.exit(failed === 0 ? 0 : 1)
