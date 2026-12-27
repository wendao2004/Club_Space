/**
 * TypeWords 真实浏览器测试（CDP + 系统 Chrome/Edge，无第三方依赖）。
 *
 * 覆盖：
 *  1. 登录态加载 /typewords/words/，中文界面与 5 套词库可见，无外网请求/无异常；
 *  2. 平台账号存储隔离：IndexedDB 使用按用户命名的数据库；
 *  3. 选择 CET-4 → 开始学习 → 进入 /practice-words/1，dict 状态同步到 /api/typewords/sync；
 *  4. 清空浏览器本地存储后重新打开（模拟新设备）：从服务端拉回进度，不再显示“当前无正在学习的词典”。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const SUFFIX = String(process.pid).slice(-5)
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
]

let passed = 0
let failed = 0
const ok = (name, extra = '') => { passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}\x1b[0m` : ''}`) }
const bad = (name, detail) => { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`) }
const assert = (cond, name, detail = '') => (cond ? ok(name, detail) : bad(name, detail || '断言失败'))

class Cdp {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); this.pageErrors = [] }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url)
      this.ws.addEventListener('open', () => resolve())
      this.ws.addEventListener('error', (e) => reject(new Error(`WS 连接失败: ${e.message ?? e}`)))
      this.ws.addEventListener('message', (event) => {
        const msg = JSON.parse(event.data)
        if (msg.id !== undefined) {
          const waiter = this.pending.get(msg.id)
          if (!waiter) return
          this.pending.delete(msg.id)
          if (msg.error) waiter.reject(new Error(msg.error.message))
          else waiter.resolve(msg.result)
          return
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          const d = msg.params.exceptionDetails
          this.pageErrors.push(d.exception?.description ?? d.text ?? '未知异常')
        }
      })
    })
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP 超时: ${method}`))
      }, 20_000)
    })
  }
  close() { try { this.ws?.close() } catch { /* ignore */ } }
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const srv = createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

async function waitFor(fn, ms, label) {
  const deadline = Date.now() + ms
  let last
  while (Date.now() < deadline) {
    try {
      last = await fn()
      if (last) return last
    } catch (e) { last = e.message }
    await sleep(300)
  }
  throw new Error(`等待超时（${label}）：${last ?? ''}`)
}

console.log('\n【TypeWords · 真实浏览器】')
const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p))
if (!chromePath) {
  console.log('  \x1b[33m未找到 Chrome/Edge，跳过浏览器测试\x1b[0m')
  process.exit(0)
}

// 准备账号
const username = `twui${SUFFIX}`
const password = 'tw-browser-pass-2026'
const reg = await fetch(`${BASE}/api/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username, displayName: 'TypeWords 测试', password }),
})
let session = reg.headers.get('set-cookie')?.split(';')[0] ?? ''
if (reg.status !== 200) {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  session = login.headers.get('set-cookie')?.split(';')[0] ?? ''
}
assert(session.includes('='), '准备登录会话 cookie', String(reg.status))
const cookieName = session.split('=')[0]
const cookieValue = session.split('=').slice(1).join('=')

const profileDir = join(tmpdir(), `wl-tw-browser-${SUFFIX}`)
rmSync(profileDir, { recursive: true, force: true })
const debugPort = await freePort()
const child = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`, 'about:blank',
], { stdio: 'ignore' })
const kill = () => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else try { child.kill('SIGKILL') } catch { /* ignore */ }
}
process.once('exit', kill)

const externalUrls = new Set()
let cdp
try {
  await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`)
    return r.ok
  }, 15_000, 'DevTools 就绪')
  const list = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
    const data = await r.json()
    return data.find((p) => p.type === 'page')?.webSocketDebuggerUrl ? data : null
  }, 10_000, '页面 target')
  cdp = new Cdp(list.find((p) => p.type === 'page').webSocketDebuggerUrl)
  await cdp.connect()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  cdp.ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data)
    if (msg.method !== 'Network.responseReceived') return
    const url = String(msg.params?.response?.url ?? '')
    if (url && !url.startsWith(BASE) && !url.startsWith('data:') && !url.startsWith('blob:')) externalUrls.add(url)
  })
  await cdp.send('Network.setCookie', { name: cookieName, value: cookieValue, url: BASE })

  const ev = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'evaluate 异常')
    return r.result?.value
  }

  // 1) 首次加载（中文界面 + 词库列表）
  await cdp.send('Page.navigate', { url: `${BASE}/typewords/words/` })
  const first = await waitFor(async () => {
    const text = await ev(`document.body?.innerText ?? ''`)
    if (!text.includes('选择词典') || !text.includes('CET-4')) return null
    return { text, path: await ev(`location.pathname`) }
  }, 25_000, 'TypeWords 首页加载')
  assert(first.path === '/typewords/words/', '根路径加载到单词学习主页（/words）', first.path)
  assert(first.text.includes('CET-6') && first.text.includes('考研英语'), '中文界面与内置词库可见（CET-4 / CET-6 / 考研）')
  assert(externalUrls.size === 0, '启动过程无外网请求', [...externalUrls].slice(0, 3).join(', '))
  assert(cdp.pageErrors.length === 0, '启动过程无未捕获页面异常', cdp.pageErrors.slice(0, 2).join(' | '))

  const dbs = JSON.parse(await ev(`(async () => JSON.stringify((await indexedDB.databases()).map((d) => d.name)))()`))
  assert(dbs.some((n) => String(n).startsWith('typewords-keyval-u-')), 'IndexedDB 按平台用户命名隔离', dbs.join(', '))

  // 2) 选择 CET-4 → 开始学习 → 进入练习
  await ev(`localStorage.setItem('tour-guide', '1')`)
  await cdp.send('Page.navigate', { url: `${BASE}/typewords/dict-list` })
  await waitFor(async () => (await ev(`document.body?.innerText ?? ''`)).includes('CET-4'), 20_000, '词典列表')
  const clickedCet = await ev(`(() => {
    const el = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === 'CET-4')
    el?.click()
    return !!el
  })()`)
  assert(clickedCet === true, '在词典列表点击 CET-4')
  await waitFor(async () => (await ev(`location.pathname`)) === '/typewords/dict', 15_000, '进入词典详情')
  await waitFor(async () => await ev(`(() => { const b = document.querySelector('#study'); return !!b && !b.classList.contains('disabled') && (document.body.innerText || '').includes('2607条') && (document.body.innerText || '').includes('cancel') })()`), 20_000, '词典详情与词条加载')
  await ev(`document.querySelector('#study').click()`)
  await waitFor(async () => await ev(`!!document.querySelector('#dialog-ok')`), 15_000, '学习设置弹窗')
  await ev(`document.querySelector('#dialog-ok').click()`)
  const practice = await waitFor(async () => {
    const path = await ev(`location.pathname`)
    if (!path.startsWith('/typewords/practice-words/')) return null
    const text = await ev(`document.body?.innerText ?? ''`)
    if (!text.includes('输入完成后按空格键继续') && !text.includes('cancel')) return null
    return { path, text }
  }, 25_000, '进入单词练习')
  assert(practice.path === '/typewords/practice-words/1', '开始学习进入 /practice-words/1', practice.path)
  assert(practice.text.includes('输入完成后按空格键继续'), '练习页渲染当前单词与输入提示')

  // 3) dict 状态同步到服务端
  const synced = await waitFor(async () => {
    const r = await fetch(`${BASE}/api/typewords/sync`, { headers: { cookie: session } })
    const data = await r.json()
    const row = (data.rows ?? []).find((x) => x.type === 'dict')
    return row ? row : null
  }, 20_000, 'dict 同步到服务端')
  const syncedBooks = synced.data?.word?.bookList ?? []
  assert(syncedBooks.some((b) => b.enName === 'cet4' && b.length === 2607), '服务端已收到 CET-4 词典状态', String(syncedBooks.length))

  // 4) 清空浏览器存储后重新加载：从服务端恢复
  await cdp.send('Storage.clearDataForOrigin', { origin: BASE, storageTypes: 'indexeddb,local_storage,cache_storage' })
  await cdp.send('Page.navigate', { url: `${BASE}/typewords/words/` })
  const restored = await waitFor(async () => {
    const text = await ev(`document.body?.innerText ?? ''`)
    if (!text.includes('CET-4')) return null
    return { text, loading: text.includes('当前无正在学习的词典') }
  }, 25_000, '清空本地后从服务端恢复')
  assert(restored.loading === false, '清空本地存储后从服务端恢复学习词典（不再显示“当前无正在学习的词典”）')
  assert(externalUrls.size === 0, '全流程仍无外网请求', [...externalUrls].slice(0, 3).join(', '))
  assert(cdp.pageErrors.length === 0, '全流程无未捕获页面异常', cdp.pageErrors.slice(0, 2).join(' | '))
} catch (e) {
  bad('浏览器流程异常', e.message)
} finally {
  cdp?.close()
  kill()
  await sleep(1200)
  for (let i = 0; i < 5; i++) {
    try { rmSync(profileDir, { recursive: true, force: true }); break } catch { await sleep(400) }
  }
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
process.exit(failed > 0 ? 1 : 0)
