/**
 * 电子电路学堂（Ohmwork）真实浏览器测试（CDP + 系统 Chrome/Edge，无第三方依赖）。
 *
 * 覆盖托管在 /ohmwork/ 下最容易坏的四件事：
 *  1. 首页渲染：标题、课程目录、站内链接全部带 /ohmwork/ 前缀，无未捕获异常、无外网请求；
 *  2. SPA 内跳转：点章节 → 点课程，地址栏与页面标题跟着 react-router 的 basename 走；
 *  3. 深层链接与英文版：直接刷新 /ohmwork/learn/basics/ohms-law 能出课，未知课程出 404 页；
 *  4. 外置主题脚本（theme-init.js）：localStorage appearance=dark 刷新后首屏即挂上 dark 类
 *     —— 对应「内联脚本外置以通过严格 CSP」那处改动。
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
    await sleep(250)
  }
  throw new Error(`等待超时（${label}）：${last ?? ''}`)
}

console.log('\n【电子电路学堂 · 真实浏览器】')
const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p))
if (!chromePath) {
  console.log('  \x1b[33m未找到 Chrome/Edge，跳过浏览器测试\x1b[0m')
  process.exit(0)
}

const profileDir = join(tmpdir(), `wl-ohmwork-browser-${SUFFIX}`)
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

  const ev = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'evaluate 异常')
    return r.result?.value
  }

  // 1) 首页：标题、目录、站内链接前缀
  await cdp.send('Page.navigate', { url: `${BASE}/ohmwork/` })
  const home = await waitFor(async () => {
    const text = await ev(`document.body?.innerText ?? ''`)
    if (!text.includes('开始第一课') || !text.includes('目录')) return null
    return { text, path: await ev(`location.pathname`), title: await ev(`document.title`) }
  }, 30_000, 'Ohmwork 首页加载')
  assert(home.path === '/ohmwork/', '首页地址是 /ohmwork/', home.path)
  assert(home.title === 'Ohmwork · 交互式电子电路学堂', '首页标题正确', home.title)
  assert(home.text.includes('电的基础') && home.text.includes('电路与 PCB 设计'), '课程目录（14 章）渲染出来')
  const hrefs = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')))`))
  const internal = hrefs.filter((h) => h && h.startsWith('/'))
  assert(internal.length >= 10 && internal.every((h) => h.startsWith('/ohmwork/')), '所有站内链接都带 /ohmwork/ 前缀', `${internal.length} 条，示例 ${internal[0] ?? ''}`)
  assert(externalUrls.size === 0, '首页无外网请求', [...externalUrls].slice(0, 3).join(', '))
  assert(cdp.pageErrors.length === 0, '首页无未捕获页面异常', cdp.pageErrors.slice(0, 2).join(' | '))

  // 2) SPA 内跳转：点章节 → 点第一课
  const clickedChapter = await ev(`(() => {
    const a = [...document.querySelectorAll('a[href="/ohmwork/learn/basics"]')][0]
    if (!a) return false
    a.click()
    return true
  })()`)
  assert(clickedChapter === true, '首页点进「电的基础」章节')
  const chapter = await waitFor(async () => {
    if ((await ev(`location.pathname`)) !== '/ohmwork/learn/basics') return null
    const text = await ev(`document.body?.innerText ?? ''`)
    const title = await ev(`document.title`)
    const h1 = await ev(`document.querySelector('h1')?.textContent ?? ''`)
    return title === '电的基础 · Ohmwork' && h1.includes('电的基础') && text.includes('欧姆定律') && text.includes('已学') ? { text, title } : null
  }, 20_000, '章节页渲染')
  assert(chapter.title === '电的基础 · Ohmwork', '章节页标题正确', chapter.title)

  const clickedLesson = await ev(`(() => {
    const a = [...document.querySelectorAll('a[href^="/ohmwork/learn/basics/"]')][0]
    if (!a) return null
    a.click()
    return a.getAttribute('href')
  })()`)
  assert(typeof clickedLesson === 'string', '章节页点进第一课', String(clickedLesson))
  const lesson = await waitFor(async () => {
    const path = await ev(`location.pathname`)
    if (!/^\/ohmwork\/learn\/basics\/[a-z0-9-]+$/.test(path)) return null
    const text = await ev(`document.body?.innerText ?? ''`)
    return text.includes('本页内容') && text.includes('播放动画讲解') ? { path, text } : null
  }, 25_000, '课程页渲染')
  assert(lesson.path === clickedLesson, '点课后地址栏进入对应课程', `${lesson.path}`)
  assert(/第\s*\d+\s*课/.test(lesson.text), '课程页显示课次与正文')

  // 3) 深层链接直接打开（刷新场景）
  await cdp.send('Page.navigate', { url: `${BASE}/ohmwork/learn/basics/ohms-law` })
  const deep = await waitFor(async () => {
    const title = await ev(`document.title`)
    const text = await ev(`document.body?.innerText ?? ''`)
    return title === '欧姆定律 · Ohmwork' && text.includes('完成本课') ? { title, text, path: await ev(`location.pathname`) } : null
  }, 30_000, '欧姆定律深层链接')
  assert(deep.path === '/ohmwork/learn/basics/ohms-law', '深层链接不丢前缀也不被重定向走', deep.path)

  // 英文版在 /ohmwork/en/ 下
  await cdp.send('Page.navigate', { url: `${BASE}/ohmwork/en/learn/basics/ohms-law` })
  const en = await waitFor(async () => {
    const text = await ev(`document.body?.innerText ?? ''`)
    const lang = await ev(`document.documentElement.lang`)
    return lang === 'en' && /Ohm|ohm/.test(text) && text.length > 200 ? { text, lang, title: await ev(`document.title`) } : null
  }, 30_000, '英文版课程页')
  assert(en.lang === 'en', '英文版页面 lang=en', en.title)

  // 未知课程：前端 404 页，而不是白屏
  await cdp.send('Page.navigate', { url: `${BASE}/ohmwork/learn/not-a-real-lesson` })
  const missing = await waitFor(async () => {
    const text = await ev(`document.body?.innerText ?? ''`)
    return text.includes('没有这一章') || text.includes('没有这个页面') ? { text, title: await ev(`document.title`) } : null
  }, 20_000, '未知课程 404 页')
  assert(missing.title.includes('没有这个页面'), '未知课程显示 404 页', missing.title)

  // 4) 外置主题脚本：appearance=dark 刷新后首屏挂上 dark 类
  await ev(`localStorage.setItem('appearance', 'dark')`)
  await cdp.send('Page.navigate', { url: `${BASE}/ohmwork/` })
  const dark = await waitFor(async () => await ev(`document.documentElement.classList.contains('dark') && (document.body?.innerText ?? '').includes('开始第一课')`), 20_000, '深色主题生效')
  assert(dark === true, '外置 theme-init.js 生效：appearance=dark 时 html.dark 在首屏挂上')

  assert(externalUrls.size === 0, '全流程无外网请求', [...externalUrls].slice(0, 3).join(', '))
  assert(cdp.pageErrors.length === 0, '全流程无未捕获页面异常', cdp.pageErrors.slice(0, 2).join(' | '))
} catch (e) {
  bad('浏览器流程异常', e.message)
} finally {
  cdp?.close()
  kill()
  try { rmSync(profileDir, { recursive: true, force: true }) } catch { /* ignore */ }
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
