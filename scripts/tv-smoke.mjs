import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = 9333
const BASE = 'http://127.0.0.1:3100'
const OUT = process.argv[2] || path.join(process.env.TEMP, 'wl-tv-shots')
fs.mkdirSync(OUT, { recursive: true })
const profile = path.join(process.env.TEMP, 'wl-tv-chrome-profile-' + Date.now())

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

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === 'page')
      if (page) return page
    } catch {}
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
  if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 400))
  return r.result.value
}

async function press(key, code, vk) {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
  await sleep(180)
}

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' })
  const file = path.join(OUT, name)
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'))
  console.log('shot:', file)
}

async function active() {
  return await evalJs(`(() => { const a = document.activeElement; if (!a) return 'null'; return (a.getAttribute('data-testid') || a.getAttribute('data-tab') || a.tagName) + ' :: ' + (a.textContent || '').trim().slice(0, 30) })()`)
}

function check(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg)
  if (!cond) process.exitCode = 1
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
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push('console.' + m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
    }
    if (m.method === 'Runtime.exceptionThrown') {
      logs.push('EXCEPTION: ' + JSON.stringify(m.params.exceptionDetails).slice(0, 500))
    }
  })
  await send('Page.enable')
  await send('Runtime.enable')

  // ---- 1. 打开 /tv/（首次运行 → 创建管理员）
  await send('Page.navigate', { url: `${BASE}/tv/` })
  await sleep(2500)
  let text = await evalJs('document.body.innerText')
  check(text.includes('创建管理员'), '/tv/ 首次运行显示创建管理员')
  check(text.includes('电视端 · 听歌房'), '/tv/ 显示 TV 品牌头')
  const f0 = await active()
  console.log('初始焦点:', f0)
  check(f0.includes('username'), '初始焦点在用户名输入框')
  await shot('01-login-firstrun.png')

  // ---- 2. 方向键在输入框间移动
  await press('ArrowDown', 'ArrowDown', 40)
  const f1 = await active()
  console.log('ArrowDown 后焦点:', f1)
  check(f1.includes('displayName'), 'ArrowDown 移到显示名称输入框')

  // ---- 3. 填表并提交（创建管理员）
  await evalJs(`(() => {
    const set = (sel, val) => {
      const el = document.querySelector(sel)
      el.value = val
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    set('[data-testid=username]', 'tvadmin')
    set('[data-testid=displayName]', '电视管理员')
    set('[data-testid=password]', 'tvtest-pass-123')
    set('[data-testid=password2]', 'tvtest-pass-123')
    return true
  })()`)
  await sleep(300)
  console.log('表单值:', await evalJs(`JSON.stringify(['username','displayName','password','password2'].map(k => document.querySelector('[data-testid='+k+']').value))`))
  await evalJs(`document.querySelector('[data-testid=submit]').click(); true`)
  await sleep(2500)
  text = await evalJs('document.body.innerText')
  check(text.includes('加入听歌房') || text.includes('现在没有人在放歌') || text.includes('正在连接听歌房'), '提交后进入 TV 听歌房界面')
  console.log('--- 页面文本片段 ---')
  console.log(text.slice(0, 400).replace(/\n+/g, ' | '))
  await shot('02-music-home.png')
  const f2 = await active()
  console.log('进入后焦点:', f2)

  // ---- 4. 加入听歌房（如果还没加入）
  if (text.includes('加入听歌房') && !text.includes('还没加入')) {
    console.log('已在厅里')
  } else if (text.includes('还没加入听歌房')) {
    const focused = await active()
    console.log('当前焦点（应为加入按钮）:', focused)
    await press('Enter', 'Enter', 13)
    await sleep(1200)
    text = await evalJs('document.body.innerText')
    check(text.includes('现在没有人在放歌'), '按 OK 加入听歌房后显示空厅')
    await shot('03-joined-empty.png')
  }

  // ---- 5. Tab 导航：从当前焦点按返回键回到页签，再用方向键切到在线曲库
  await press('Escape', 'Escape', 27)
  await sleep(400)
  const afterBack = await active()
  console.log('按返回后焦点:', afterBack)
  check(afterBack.includes('tab-now'), '返回键把焦点送回「正在播放」页签')
  await press('ArrowRight', 'ArrowRight', 39)
  await press('ArrowRight', 'ArrowRight', 39)
  await press('ArrowRight', 'ArrowRight', 39)
  const tabFocus = await active()
  console.log('右移 3 次后焦点:', tabFocus)
  check(tabFocus.includes('tab-online'), '方向键移到「在线曲库」页签')
  await press('Enter', 'Enter', 13)
  await sleep(600)
  const afterTab = await active()
  console.log('激活页签后焦点:', afterTab)
  check(afterTab.includes('tv-search-input'), '激活在线曲库后焦点落在搜索框')
  await shot('04-online-tab.png')

  // ---- 6. 在线曲库搜索（真实上游可能不通，但界面不能崩）
  await evalJs(`(() => {
    const el = document.querySelector('[data-testid=tv-search-input]')
    el.value = '周杰伦'
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await sleep(200)
  await evalJs(`document.querySelector('[data-testid=tv-search-submit]').click(); true`)
  await sleep(5000)
  const onlineState = await evalJs(`(() => ({
    rows: document.querySelectorAll('[data-testid=tv-online-item]').length,
    text: document.body.innerText.slice(0, 500),
  }))()`)
  console.log('在线搜索结果行数:', onlineState.rows)
  console.log('在线页文本:', onlineState.text.replace(/\n+/g, ' | ').slice(0, 300))
  await shot('05-online-search.png')
  if (onlineState.rows > 0) {
    const focusRow = await active()
    console.log('搜索后焦点:', focusRow)
    check(focusRow.includes('tv-online-item'), '搜索完成后焦点落到第一条结果')
  }

  // ---- 7. 返回键逐级退回
  await press('Escape', 'Escape', 27)
  await sleep(500)
  const backHome = await active()
  console.log('返回后焦点:', backHome)
  check(backHome.includes('tab-now'), '返回键从在线曲库退回正在播放')

  // ---- 8. 检查控制台错误
  const errs = logs.filter((l) => l.startsWith('EXCEPTION') || l.includes('console.error'))
  console.log('--- 控制台日志（异常/错误）---')
  console.log(errs.length ? errs.join('\n') : '(无)')
  check(errs.length === 0, '无未捕获异常 / console.error')

  console.log('DONE')
} catch (e) {
  console.error('TEST ERROR', e)
  process.exitCode = 1
} finally {
  try {
    ws?.close()
  } catch {}
  try {
    chrome.kill()
  } catch {}
  await sleep(400)
  try {
    fs.rmSync(profile, { recursive: true, force: true })
  } catch {}
  process.exit(process.exitCode || 0)
}
