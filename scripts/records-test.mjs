/**
 * 数据表（records）存储层 HTTP 测试。
 *
 * 移植来的应用本体不在这里测 —— 那是上游自己的 vitest 用例（apps/records/tests）。
 * 这个脚本测的是**新写的那一层**：`/api/records/*` 有没有把「一个人的数据只属于
 * 这个人」这件事做对。所以用例的权重几乎全在边界上：
 *
 *  - 未登录一律 401，不能靠"内网就是可信的"放行；
 *  - 路径穿越（`../`、编码过的 `%2e%2e`、反斜杠）必须在解析前就拒掉；
 *  - A 的文件 B 读不到 —— 两个人的目录树是分开的，不是靠文件名前缀区分。
 *
 * 用法：先启动后端，然后  node scripts/records-test.mjs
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
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: payload,
      redirect: options.redirect ?? 'follow',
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
    return { status: res.status, body: json, text, headers: res.headers }
  }
  request.currentCookie = () => cookie
  return request
}

/** 把字符串当作二进制文件提交，模拟前端的 `write(path, blob)`。 */
const bytes = (text) => new TextEncoder().encode(text)

// ---------------------------------------------------------------- 准备

const admin = makeClient()
{
  let res = await admin('/api/auth/register', 'POST', {
    username: `recadmin${SUFFIX}`,
    displayName: '数据表管理员',
    password: 'records-pass-2026',
  })
  if (res.status !== 200) {
    res = await admin('/api/auth/login', 'POST', {
      username: `recadmin${SUFFIX}`,
      password: 'records-pass-2026',
    })
  }
  if (res.status !== 200) throw new Error(`管理员账号准备失败：${res.status}`)
}

async function makeMember(username, displayName) {
  const client = makeClient()
  const inv = await admin('/api/admin/invites', 'POST', {
    role: 'member',
    maxUses: 1,
    expiresInDays: 1,
    note: 'records 测试',
  })
  let res = await client('/api/auth/register', 'POST', {
    username,
    displayName,
    password: 'records-pass-2026',
    inviteCode: inv.body?.code,
  })
  if (res.status !== 200) {
    res = await client('/api/auth/login', 'POST', { username, password: 'records-pass-2026' })
  }
  if (res.status !== 200) throw new Error(`账号 ${username} 准备失败：${res.status}`)
  return client
}

const alice = await makeMember(`reca${SUFFIX}`, '甲')
const bob = await makeMember(`recb${SUFFIX}`, '乙')
console.log(`\n\x1b[1m数据表存储\x1b[0m  账号 recadmin${SUFFIX} / reca${SUFFIX} / recb${SUFFIX}\n`)

// ---------------------------------------------------------------- 用例

console.log('\n【鉴权】')
{
  const anon = makeClient()
  const read = await anon('/api/records/blob/index.json', 'GET')
  assert(read.status === 401, '未登录不能读（401）', String(read.status))

  const write = await anon('/api/records/blob/index.json', 'PUT', bytes('{}'))
  assert(write.status === 401, '未登录不能写（401）', String(write.status))

  const space = await anon('/api/records/space', 'GET')
  assert(space.status === 401, '未登录不能查占用（401）', String(space.status))
}

console.log('\n【读写】')
const INDEX = { bases: [{ id: 'b1', name: '项目跟踪', color: '#6b4fbb', starred: false, trash: false }] }
{
  const missing = await alice('/api/records/blob/index.json', 'GET')
  assert(missing.status === 404, '没有的文件是 404（客户端据此返回 null）', String(missing.status))

  const put = await alice('/api/records/blob/index.json', 'PUT', bytes(JSON.stringify(INDEX)))
  assert(put.status === 200, '写 index.json 成功', String(put.status))
  assert(typeof put.body?.size === 'number' && put.body.size > 0, '写入返回 size', String(put.body?.size))
  assert(typeof put.body?.modified === 'number' && put.body.modified > 1e12, '写入返回毫秒时间戳')

  const got = await alice('/api/records/blob/index.json', 'GET')
  eq(JSON.parse(got.text), INDEX, '读回来的内容和写进去的一致')
  assert(got.headers.get('x-size') !== null, 'GET 带 x-size 头（供 stat 复用）')

  const head = await alice('/api/records/blob/index.json', 'HEAD')
  assert(head.status === 200, 'HEAD 可用（自动继承 GET 路由）', String(head.status))
  assert(Number(head.headers.get('x-size')) === put.body.size, 'HEAD 的 x-size 与写入一致')

  // 上游会写 `bases/<id>/t/<table>/<n>.json` 这种多级路径，父目录必须自动建
  const nested = await alice('/api/records/blob/bases/b1/t/t1/0.json', 'PUT', bytes('[{"id":"r1"}]'))
  assert(nested.status === 200, '多级路径自动建父目录', String(nested.status))
  const nestedGet = await alice('/api/records/blob/bases/b1/t/t1/0.json', 'GET')
  eq(JSON.parse(nestedGet.text), [{ id: 'r1' }], '多级路径可读回')

  // 中文附件名：客户端逐段 encodeURIComponent，服务端 decode 后落盘
  const cnName = 'files/att1/会议记录.txt'
  const cn = await alice(`/api/records/blob/${cnName.split('/').map(encodeURIComponent).join('/')}`, 'PUT', bytes('纪要'))
  assert(cn.status === 200, '中文文件名可写入', String(cn.status))
  const cnGet = await alice(`/api/records/blob/${cnName.split('/').map(encodeURIComponent).join('/')}`, 'GET')
  assert(cnGet.text === '纪要', '中文文件名可读回')
}

console.log('\n【路径穿越】')
{
  /**
   * 注意：这里**只能用编码过的写法**。
   *
   * 裸的 `../` 在 `fetch()` 里就被 URL 解析器规范化掉了（`/api/records/blob/../x`
   * 变成 `/api/records/x`），请求根本没到服务端 —— 那样测的是浏览器/undici 的
   * 行为，不是我们的校验。编码成 `%2e%2e%2f` 才原样送到，正好也是真实攻击者
   * 会用的形态（客户端拦不住的部分才是服务端必须挡的部分）。
   */
  const cases = [
    ['%2e%2e%2frecb%2findex.json', '编码过的 ../'],
    ['bases/%2e%2e/%2e%2e/etc%2fpasswd', '中间夹 ../'],
    ['%2fetc%2fpasswd', '绝对路径'],
    ['bases%5c..%5c..%5cindex.json', '反斜杠'],
    ['index.json%00.png', '空字节'],
    ['%2e%2e', '只有 ../'],
  ]
  for (const [path, label] of cases) {
    const res = await alice(`/api/records/blob/${path}`, 'GET')
    // 400 = 我们自己的校验挡下；404 = 连路由都没匹配上（find-my-way 先把它
    // 规范化掉了）。两种都安全，但**绝不能是 200**。
    assert(res.status === 400 || res.status === 404, `拒绝${label}（400/404）`, String(res.status))
  }
}

console.log('\n【隔离】')
{
  const bobRead = await bob('/api/records/blob/index.json', 'GET')
  assert(bobRead.status === 404, '乙读不到甲的文件（404）', String(bobRead.status))

  const bobWrite = await bob('/api/records/blob/index.json', 'PUT', bytes('{"bases":[]}'))
  assert(bobWrite.status === 200, '乙可以写自己同名文件', String(bobWrite.status))

  const aliceAgain = await alice('/api/records/blob/index.json', 'GET')
  eq(JSON.parse(aliceAgain.text), INDEX, '乙写入不影响甲的内容')
}

console.log('\n【复制与删除】')
{
  const copy = await alice('/api/records/copy', 'POST', { from: 'index.json', to: 'backup/index.json' })
  assert(copy.status === 204, '复制文件成功（204）', String(copy.status))
  const copied = await alice('/api/records/blob/backup/index.json', 'GET')
  eq(JSON.parse(copied.text), INDEX, '复制出来的内容一致')

  const copyMissing = await alice('/api/records/copy', 'POST', { from: 'nope.json', to: 'x.json' })
  assert(copyMissing.status === 404, '复制不存在的源是 404', String(copyMissing.status))

  const delDir = await alice('/api/records/blob/bases', 'DELETE')
  assert(delDir.status === 204, '删除整个目录（204）', String(delDir.status))
  const gone = await alice('/api/records/blob/bases/b1/t/t1/0.json', 'GET')
  assert(gone.status === 404, '目录下的文件一并消失', String(gone.status))

  const delAgain = await alice('/api/records/blob/bases', 'DELETE')
  assert(delAgain.status === 204, '删不存在的路径也算成功（幂等）', String(delAgain.status))
}

console.log('\n【容量与小设置】')
{
  const space = await alice('/api/records/space', 'GET')
  assert(space.status === 200 && space.body.used > 0, '占用统计有数值', `used=${space.body?.used}`)

  const noKv = await alice('/api/records/kv/prefs', 'GET')
  assert(noKv.status === 404, '没写过的设置是 404', String(noKv.status))

  const setKv = await alice('/api/records/kv/prefs', 'PUT', { value: { theme: 'dark' } })
  assert(setKv.status === 200, '写设置成功', String(setKv.status))
  const getKv = await alice('/api/records/kv/prefs', 'GET')
  eq(getKv.body?.value, { theme: 'dark' }, '设置读回来一致')

  const badKey = await alice('/api/records/kv/..%2f..%2fescape', 'GET')
  assert(badKey.status === 400 || badKey.status === 404, '非法设置项名被拒', String(badKey.status))

  const bobKv = await bob('/api/records/kv/prefs', 'GET')
  assert(bobKv.status === 404, '乙读不到甲的设置（404）', String(bobKv.status))
}

console.log('\n【静态产物】')
{
  const redirect = await fetch(`${BASE}/records`, { redirect: 'manual' })
  assert(redirect.status === 302 || redirect.status === 301, '/records 重定向到带斜杠的地址', String(redirect.status))

  const page = await fetch(`${BASE}/records/`)
  assert(page.status === 200, '/records/ 返回页面', String(page.status))
  const html = await page.text()
  assert(html.includes('id="app"'), '页面里是数据表的挂载点')
  assert(!/js\.puter\.com/.test(html), '产物不再引用外网 Puter SDK')
}

// ---------------------------------------------------------------- 汇总

console.log(
  `\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`,
)
process.exit(failed === 0 ? 0 : 1)
