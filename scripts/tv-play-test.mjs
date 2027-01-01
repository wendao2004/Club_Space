import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9400 + Math.floor(Math.random() * 300)
const BASE = 'http://127.0.0.1:3100'
const OUT = path.join(process.env.TEMP, 'wl-tv-shots')
fs.mkdirSync(OUT, { recursive: true })
const profile = path.join(process.env.TEMP, 'wl-tv-play-profile-' + Date.now())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=1280,720',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

let ws
let seq = 0
const pending = new Map()
const logs = []
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, (m) => (m.error ? reject(new Error(method + ': ' + JSON.stringify(m.error))) : resolve(m.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 400))
  return r.result.value
}
async function press(key, code, vk) {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
  await sleep(220)
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'))
  console.log('shot:', name)
}
const active = () =>
  evalJs(`(() => { const a = document.activeElement; if (!a) return 'null'; return (a.getAttribute('data-testid') || a.getAttribute('data-tab') || a.tagName) + ' :: ' + (a.textContent || '').trim().slice(0, 30) })()`)
function check(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg)
  if (!cond) process.exitCode = 1
}
const audioSnapshot = () =>
  evalJs(`(() => ({
    list: [...document.querySelectorAll('audio')].map(x => ({ src: (x.getAttribute('src')||'').slice(0, 56), paused: x.paused, muted: x.muted, preload: x.preload, t: +x.currentTime.toFixed(2), dur: +(x.duration||0).toFixed(1), rs: x.readyState, err: x.error && x.error.code })),
    bar: (document.querySelector('.tv-bar') || {}).innerText?.replace(/\\n+/g, ' | ') || '',
    hero: document.querySelector('[data-testid=tv-now-title]')?.textContent || '',
  }))()`)

async function goOnlineTab() {
  await press('Escape', 'Escape', 27) // 回到 now 页签
  await press('ArrowRight', 'ArrowRight', 39)
  await press('ArrowRight', 'ArrowRight', 39)
  await press('ArrowRight', 'ArrowRight', 39)
  await press('Enter', 'Enter', 13)
  await sleep(600)
}

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === 'page')
      if (page) return page
    } catch {}
    await sleep(250)
  }
  throw new Error('devtools not reachable')
}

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
    if (m.method === 'Runtime.consoleAPICalled') logs.push('console.' + m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
    if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + JSON.stringify(m.params.exceptionDetails).slice(0, 500))
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: `${BASE}/tv/` })
  // 等登录页真正渲染出来（最多 10 秒）
  let text = ''
  for (let i = 0; i < 40; i++) {
    await sleep(300)
    text = await evalJs('document.body.innerText')
    if (text.includes('登录') && (await evalJs(`!!document.querySelector('[data-testid=username]')`))) break
  }
  check(text.includes('登录'), '普通登录页')
  await evalJs(`(() => {
    const set = (sel, val) => { const el = document.querySelector(sel); el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })) }
    set('[data-testid=username]', 'tvadmin')
    set('[data-testid=password]', 'tvtest-pass-123')
    return true
  })()`)
  await evalJs(`document.querySelector('[data-testid=submit]').click(); true`)
  await sleep(2600)
  text = await evalJs('document.body.innerText')
  check(text.includes('实时连接'), '登录后进入听歌房且 SSE 实时连接正常')
  check(text.includes('现在没有人在放歌') || text.includes('点了这首'), '进入厅内界面（空厅或正在播放）')

  // ---- 在线曲库搜索
  await goOnlineTab()
  check((await active()).includes('tv-search-input'), '进入在线曲库，焦点在搜索框')
  await evalJs(`(() => { const el = document.querySelector('[data-testid=tv-search-input]'); el.value = '周杰伦'; el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
  await evalJs(`document.querySelector('[data-testid=tv-search-submit]').click(); true`)
  await sleep(5000)
  const rows = await evalJs(`document.querySelectorAll('[data-testid=tv-online-item]').length`)
  check(rows > 2, `在线搜索有结果（${rows} 条）`)
  check((await active()).includes('tv-online-item'), '搜索后焦点在第一行')

  // ---- OK 排进队列（第一首）
  await press('Enter', 'Enter', 13)
  await sleep(1800)
  const tag1 = await evalJs(`document.querySelector('[data-testid=tv-online-item] .tv-item__tag')?.textContent || ''`)
  check(/已排进队列/.test(tag1), `第一首显示已排进队列（${tag1}）`)

  // ---- 等自动开播，切回「正在播放」页签看英雄区
  await sleep(5500)
  await press('Escape', 'Escape', 27)
  await sleep(800)
  let snap = await audioSnapshot()
  console.log('音频:', JSON.stringify(snap.list))
  console.log('底栏:', snap.bar)
  check(snap.hero !== '', `正在播放英雄区出现（${snap.hero.slice(0, 30)}）`)
  check(/播放中/.test(snap.bar), '底栏显示播放中')
  const playing = snap.list.find((x) => x.paused === false)
  check(!!playing && playing.t > 0.5, '主音频正在播放且进度在前进')
  await shot('10-now-playing.png')

  // ---- 再排两首（第二、三首）→ 预加载下一首
  await goOnlineTab()
  await press('ArrowDown', 'ArrowDown', 40) // 从搜索框到第一行
  await press('ArrowDown', 'ArrowDown', 40) // 到第二行
  await press('Enter', 'Enter', 13) // 第二首入队
  await sleep(1200)
  await press('ArrowDown', 'ArrowDown', 40) // 到第三行
  await press('Enter', 'Enter', 13) // 第三首入队
  await sleep(1800)
  snap = await audioSnapshot()
  console.log('入队后音频元素:', JSON.stringify(snap.list))
  const pre = snap.list.find((x) => x.muted === true && x.src)
  check(!!pre, `下一首预加载元素已设置 src（${pre ? pre.src.slice(0, 40) : '无'}）`)
  const qBadge = await evalJs(`document.querySelector('[data-testid=tab-queue]')?.textContent || ''`)
  check(/\d/.test(qBadge), `队列角标显示（${qBadge.trim()}）`)

  // ---- 媒体键 next：切到下一首
  const firstHero = snap.hero
  await evalJs(`window.__wlTvKey('next'); true`)
  await sleep(4000)
  await press('Escape', 'Escape', 27)
  await sleep(800)
  snap = await audioSnapshot()
  console.log('切歌后英雄区:', snap.hero)
  console.log('切歌后音频:', JSON.stringify(snap.list))
  check(snap.hero !== '' && snap.hero !== firstHero, `媒体键 next 切到了下一首（${snap.hero.slice(0, 30)}）`)
  const playing2 = snap.list.find((x) => x.paused === false)
  check(!!playing2 && playing2.t > 0.3, '切歌后新曲目在播放')

  // ---- 媒体键 playpause 暂停 / 恢复
  await evalJs(`window.__wlTvKey('playpause'); true`)
  await sleep(1600)
  let t = await evalJs('document.body.innerText')
  check(t.includes('已暂停'), '媒体键 playpause 暂停了全厅')
  await shot('11-paused.png')
  await evalJs(`window.__wlTvKey('playpause'); true`)
  await sleep(1600)
  t = await evalJs('document.body.innerText')
  check(!t.includes('已暂停'), '再按一次恢复播放')

  // ---- 队列页（应还有 1 首等待）
  await press('Escape', 'Escape', 27)
  await sleep(300)
  await press('ArrowRight', 'ArrowRight', 39)
  await press('Enter', 'Enter', 13)
  await sleep(900)
  const queueInfo = await evalJs(`({ n: document.querySelectorAll('[data-testid=tv-queue-item]').length, text: document.body.innerText.slice(0, 200).replace(/\\n+/g, ' | ') })`)
  console.log('队列页:', JSON.stringify(queueInfo))
  check(queueInfo.n >= 1, '队列页列出待播曲目')
  await shot('12-queue.png')

  // ---- 队列页：两次 OK 撤下（防误触）
  const beforeQ = queueInfo.n
  await press('ArrowDown', 'ArrowDown', 40) // 焦点进入队列第一行
  await press('Enter', 'Enter', 13) // 第一次：进入待确认
  await sleep(400)
  const tagPending = await evalJs(`document.querySelector('[data-testid=tv-queue-item] .tv-item__tag--warn')?.textContent || ''`)
  check(/再按一次/.test(tagPending), `第一次 OK 进入撤下确认（${tagPending.trim()}）`)
  await press('Enter', 'Enter', 13) // 第二次：真的撤下
  await sleep(1000)
  const afterQ = await evalJs(`document.querySelectorAll('[data-testid=tv-queue-item]').length`)
  check(afterQ === beforeQ - 1, `第二次 OK 撤下成功（${beforeQ} → ${afterQ}）`)

  // ---- 歌单页（从队列页按返回 → 回到 now 页签，再右移两次到歌单）
  await press('Escape', 'Escape', 27)
  await sleep(400)
  await press('ArrowRight', 'ArrowRight', 39)
  await press('ArrowRight', 'ArrowRight', 39)
  const plFocus = await active()
  check(plFocus.includes('tab-playlists'), `方向键移到歌单页签（${plFocus.split(' :: ')[0]}）`)
  await press('Enter', 'Enter', 13)
  await sleep(900)
  const plText = await evalJs('document.body.innerText.slice(0, 260).replace(/\\n+/g, " | ")')
  console.log('歌单页:', plText)
  check(plText.includes('还没有歌单') || plText.includes('个 · 全站可见'), '歌单页内容正确渲染')
  await shot('13-playlists.png')

  const errs = logs.filter((l) => l.startsWith('EXCEPTION') || l.includes('console.error'))
  console.log('--- 控制台异常 ---')
  console.log(errs.length ? errs.join('\n') : '(无)')
  check(errs.length === 0, '无未捕获异常 / console.error')
  console.log('DONE')
} catch (e) {
  console.error('TEST ERROR', e)
  process.exitCode = 1
} finally {
  try { ws?.close() } catch {}
  try {
    const { spawnSync } = await import('node:child_process')
    spawnSync('taskkill', ['/pid', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {}
  await sleep(400)
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch {}
  process.exit(process.exitCode || 0)
}
