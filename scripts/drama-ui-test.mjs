/**
 * 短剧应用（web/src/apps/DramaApp.vue）的浏览器冒烟测试 + 截图。
 *
 * 用无头 Chrome + CDP：登录 → 桌面 → 双击「短剧」图标 → 推荐流 → 搜索「老板」→
 * 打开剧详情 → 点第一集进播放器，全程截图并检查控制台异常。
 *
 * 前置：本地已有服务端在跑（默认 http://127.0.0.1:3111，可用 WL_DRAMA_UI_BASE 覆盖），
 * 且测试账号 dramaui / drama-pass-2026 已注册（脚本会自动尝试注册/登录）。
 *
 * 用法：node scripts/drama-ui-test.mjs [截图输出目录]
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9500 + Math.floor(Math.random() * 300)
const BASE = (process.env.WL_DRAMA_UI_BASE || 'http://127.0.0.1:3111').replace(/\/$/, '')
const OUT = process.argv[2] || path.join(process.env.TEMP || '.', 'wl-drama-shots')
fs.mkdirSync(OUT, { recursive: true })
const profile = path.join(process.env.TEMP || '.', 'wl-drama-chrome-' + Date.now())
const USER = 'dramaui'
const PASS = 'drama-pass-2026'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=1440,900',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-features=Translate,MediaRouter',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

async function getTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === 'page')
      if (page) return page
    } catch {
      /* retry */
    }
    await sleep(250)
  }
  throw new Error('chrome devtools not reachable')
}

let ws
let seq = 0
const pending = new Map()
const logs = []

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, (m) => (m.error ? reject(new Error(method + ': ' + JSON.stringify(m.error))) : resolve(m.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })
}

async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 500))
  return r.result.value
}

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' })
  const file = path.join(OUT, name)
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'))
  console.log('shot:', file)
}

let failCount = 0
function check(cond, msg, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg + (extra ? '  [' + extra + ']' : ''))
  if (!cond) failCount += 1
}

/** 轮询直到 JS 表达式返回真值或超时。 */
async function waitFor(expr, ms, step = 400) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await evalJs(expr)) return true
    } catch {
      /* 页面可能还在导航 */
    }
    await sleep(step)
  }
  return false
}

const bodyText = () => evalJs('document.body.innerText.replace(/\\n{2,}/g, "\\n").slice(0, 800)')

try {
  const target = await getTarget()
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', rej)
  })
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
      return
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push('console.' + m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
    }
    if (m.method === 'Runtime.exceptionThrown') {
      logs.push('EXCEPTION: ' + JSON.stringify(m.params.exceptionDetails).slice(0, 500))
    }
  })
  await send('Page.enable')
  await send('Runtime.enable')

  // ---- 1. 打开站点并通过同源 fetch 建立会话（登录 / 首次运行自动注册）
  await send('Page.navigate', { url: `${BASE}/` })
  await sleep(1800)
  const auth = await evalJs(`(async () => {
    const login = await fetch('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '${USER}', password: '${PASS}' }),
    })
    if (login.ok) return 'login:' + login.status
    const reg = await fetch('/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '${USER}', displayName: '短剧验收', password: '${PASS}' }),
    })
    return 'register:' + reg.status
  })()`)
  console.log('认证:', auth)
  check(/:(200|201)$/.test(auth), '测试账号登录/注册成功', auth)
  await send('Page.navigate', { url: `${BASE}/` })

  // ---- 2. 桌面 + 短剧图标
  const desktopOk = await waitFor(`document.querySelectorAll('.desktop-icons .icon').length > 0`, 12000)
  await sleep(1200)
  check(desktopOk, '登录后进入桌面')
  await shot('01-desktop.png')
  const labels = await evalJs(`JSON.stringify([...document.querySelectorAll('.desktop-icons .icon')].map(e => (e.querySelector('.icon__label')?.textContent || '').trim()))`)
  console.log('桌面应用:', labels)

  const dbl = await evalJs(`(() => {
    const btn = [...document.querySelectorAll('.desktop-icons .icon')].find(e => (e.querySelector('.icon__label')?.textContent || '').trim() === '短剧')
    if (!btn) return 'no-icon'
    btn.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }))
    return 'dblclick'
  })()`)
  check(dbl === 'dblclick', '桌面有「短剧」图标并可双击打开', dbl)
  const appOpen = await waitFor(`!!document.querySelector('.drama-app')`, 8000)
  check(appOpen, '短剧应用窗口打开')
  await sleep(600)
  await shot('02-drama-open.png')

  // ---- 3. 推荐流（上游可能慢/受限，最多等 25 秒）
  // 推荐流要等接口真的返回：.card 出现，或出现降级/空状态（不是「正在加载…」的 spinner）
  const listReady = await waitFor(
    `document.querySelectorAll('.drama-app .card').length > 0 || !!document.querySelector('.drama-app .notice--error') || [...document.querySelectorAll('.drama-app .state')].some(e => !e.querySelector('.dot-spinner'))`,
    40000,
  )
  const cards = await evalJs(`document.querySelectorAll('.drama-app .card').length`)
  const degraded = await evalJs(`!!document.querySelector('.drama-app .notice--error')`)
  console.log('推荐流卡片数:', cards, '降级:', degraded)
  check(listReady, '推荐流加载结束（有内容或给出状态提示）')
  if (!degraded) check(cards > 0, '推荐流有卡片', 'cards=' + cards)
  const browseText = await bodyText()
  console.log('推荐页文本:', browseText.replace(/\n/g, ' | ').slice(0, 300))
  await shot('03-drama-discover.png')

  // ---- 4. 搜索「老板」
  const searched = await evalJs(`(() => {
    const form = document.querySelector('.drama-app form.searchbox')
    const input = form?.querySelector('input.search-input')
    if (!form || !input) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, '老板')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  check(searched, '找到搜索输入框并填入「老板」')
  await sleep(300)
  await evalJs(`document.querySelector('.drama-app form.searchbox .search-btn').click(); true`)
  await waitFor(
    `[...document.querySelectorAll('.drama-app .section-head h3, .drama-app .state')].some(e => (e.textContent || '').includes('搜索结果') || (e.textContent || '').includes('没有搜到')) && !document.querySelector('.drama-app .state .dot-spinner')`,
    25000,
  )
  await sleep(800)
  const searchText = await bodyText()
  console.log('搜索页文本:', searchText.replace(/\n/g, ' | ').slice(0, 300))
  const searchCards = await evalJs(`document.querySelectorAll('.drama-app .card').length`)
  console.log('搜索结果卡片数:', searchCards)
  const searchHeading = await evalJs(`document.querySelector('.drama-app .section-head h3')?.textContent || ''`)
  check(searchHeading.includes('搜索结果') || searchText.includes('没有搜到'), '搜索后进入搜索结果视图', searchHeading)
  await shot('04-drama-search.png')

  // ---- 5. 打开第一部剧的详情
  if (searchCards > 0) {
    await evalJs(`document.querySelector('.drama-app .card').click(); true`)
    const detailOpen = await waitFor(`!!document.querySelector('.drama-app .detail') && !document.querySelector('.drama-app .detail .dot-spinner')`, 20000)
    await sleep(900)
    const detailText = await bodyText()
    console.log('详情页文本:', detailText.replace(/\n/g, ' | ').slice(0, 320))
    const eps = await evalJs(`document.querySelectorAll('.drama-app .ep-btn').length`)
    check(detailOpen, '打开剧详情页', '选集按钮 ' + eps + ' 个')
    await shot('05-drama-detail.png')

    // ---- 6. 点第一集进播放器（本机无 ffmpeg 时预期得到诚实降级；只要求界面进入播放器并展示状态）
    const clickable = await evalJs(`(() => {
      const btn = document.querySelector('.drama-app .ep-btn:not([disabled])')
      if (!btn) return false
      btn.click()
      return true
    })()`)
    if (clickable) {
      const playerOpen = await waitFor(`!!document.querySelector('.drama-app .panel.player')`, 10000)
      check(playerOpen, '点击集数进入播放器界面')
      await sleep(2500)
      const playerText = await bodyText()
      console.log('播放器文本:', playerText.replace(/\n/g, ' | ').slice(0, 320))
      await shot('06-drama-player.png')
    } else {
      console.log('本剧没有可点的集（全部不可播），跳过播放器检查')
    }
  } else {
    console.log('搜索结果为空，跳过详情/播放器检查')
  }

  // ---- 7. 控制台异常汇总
  const errors = logs.filter((l) => /EXCEPTION|console\.error/i.test(l))
  if (logs.length > 0) console.log('控制台日志:', logs.slice(0, 8).join(' || ').slice(0, 600))
  check(errors.length === 0, '页面无未捕获异常 / console.error', errors.length + ' 条')
} catch (e) {
  console.error('ERROR', e && e.stack ? e.stack : e)
  failCount += 1
} finally {
  try {
    ws?.close()
  } catch {
    /* ignore */
  }
  await sleep(300)
  try {
    spawnSync('taskkill', ['/pid', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    /* ignore */
  }
  console.log(failCount === 0 ? 'ALL PASS' : `FAILED (${failCount})`)
  process.exitCode = failCount === 0 ? 0 : 1
}
