/**
 * ESP32 模拟器真实浏览器测试（CDP + 系统 Chrome，无第三方依赖）。
 *
 * 两条链路：
 *   1. 桌面壳：登录后双击「ESP32 模拟器」图标 → 窗口内同源 iframe 打开
 *      /esp32sim/run.html?wasm → iframe 里的工作台与固件面板就绪；
 *   2. WASM 模拟：直接打开 run.html?wasm&fw=hello，真实启动 ESP32-S3 固件，
 *      #console 出现 "Hello world!"，且没有未捕获的页面异常。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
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
      }, 30_000)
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

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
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

console.log('\n【ESP32 模拟器 · 真实浏览器】')
const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p))
if (!chromePath) {
  console.log('  \x1b[33m未找到 Chrome/Edge，跳过浏览器测试\x1b[0m')
  process.exit(0)
}

// 先在 API 侧准备一个已登录账号（拿 cookie 给浏览器）
const username = `sim${SUFFIX}`
const password = 'sim-browser-pass-2026'
const reg = await fetch(`${BASE}/api/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username, displayName: '模拟器测试', password }),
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

// 在平台共享文件系统里放一个测试文件，验证下拉框确实从 /api/files 读取
const testFileName = `esp32-测试固件-${SUFFIX}.bin`
const testBytes = Buffer.from(`fake-fixture-${SUFFIX}`)
const testSha = createHash('sha256').update(testBytes).digest('hex')
let testNodeId = ''
{
  const headers = { cookie: session, 'content-type': 'application/json' }
  const init = await (await fetch(`${BASE}/api/uploads`, { method: 'POST', headers, body: JSON.stringify({ parentId: null, name: testFileName, size: testBytes.length, sha256: testSha, space: 'shared' }) })).json()
  await fetch(`${BASE}/api/uploads/${init.uploadId}/chunk?offset=0`, { method: 'PUT', headers: { cookie: session, 'content-type': 'application/octet-stream' }, body: testBytes })
  const done = await (await fetch(`${BASE}/api/uploads/${init.uploadId}/complete`, { method: 'POST', headers, body: '{}' })).json()
  testNodeId = done.nodeId ?? ''
}
assert(!!testNodeId, '在平台共享文件区创建测试固件文件', testNodeId || '失败')

const profileDir = join(tmpdir(), `wl-esp32sim-${SUFFIX}`)
rmSync(profileDir, { recursive: true, force: true })
const debugPort = await freePort()
const child = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`,
  'about:blank',
], { stdio: 'ignore' })
const kill = () => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else try { child.kill('SIGKILL') } catch { /* ignore */ }
}
process.once('exit', kill)

let cdp
try {
  const version = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`)
    return r.ok ? await r.json() : null
  }, 15000, 'DevTools 就绪')
  assert(!!version.webSocketDebuggerUrl, '无头浏览器已启动', version.Browser ?? '')

  const pages = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
    const list = await r.json()
    const page = list.find((p) => p.type === 'page')
    return page?.webSocketDebuggerUrl ? list : null
  }, 10000, '页面 target')
  cdp = new Cdp(pages.find((p) => p.type === 'page').webSocketDebuggerUrl)
  await cdp.connect()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 860, deviceScaleFactor: 1, mobile: false })
  const [cookieName, ...rest] = session.split('=')
  await cdp.send('Network.setCookie', { name: cookieName, value: rest.join('='), url: BASE, path: '/' })

  const ev = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'evaluate 异常')
    return r.result?.value
  }

  // ---- 1. 桌面壳里的应用入口 ----
  await cdp.send('Page.navigate', { url: `${BASE}/` })
  const hasIcon = await waitFor(() => ev(`(() => {
    const el = [...document.querySelectorAll('.desktop-icons .icon')].find((b) => b.textContent.includes('ESP32 模拟器'))
    if (!el) return false
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    return true
  })()`), 20000, '桌面图标出现并可打开')
  assert(hasIcon === true, '桌面出现「ESP32 模拟器」图标并双击打开')

  const frameInfo = await waitFor(() => ev(`(() => {
    const f = document.querySelector('.window iframe')
    if (!f || !f.src.includes('/esp32sim/run.html?wasm')) return null
    const d = f.contentDocument
    if (!d || !d.querySelector('#fwpanel') || d.querySelectorAll('#fw_demos a').length !== 23) return null
    return { src: f.getAttribute('src'), demos: d.querySelectorAll('#fw_demos a').length, text: d.body.innerText.slice(0, 120) }
  })()`), 30000, '应用 iframe 就绪')
  assert(frameInfo.src === '/esp32sim/run.html?wasm', '窗口 iframe 指向 ESP32 模拟器工作台', frameInfo.src)
  assert(frameInfo.demos === 23, 'iframe 内列出 23 个演示', String(frameInfo.demos))
  assert(!(await ev(`document.body.innerText.includes('还没构建')`)), '没有出现「尚未构建」提示')

  // ---- 2. WASM 模拟器真正启动固件 ----
  await cdp.send('Page.navigate', { url: `${BASE}/esp32sim/run.html?wasm&fw=hello` })
  const boot = await waitFor(() => ev(`(() => {
    const c = document.querySelector('#console')
    const t = c ? c.textContent : ''
    if (!t.includes('Hello world!')) return null
    return {
      hasHello: t.includes('Hello world!'),
      console: t.replace(/\\s+/g, ' ').trim().slice(0, 600),
      status: document.querySelector('#fw_status')?.textContent ?? '',
      emu: typeof window.EmuLink === 'object',
    }
  })()`), 45000, 'hello 固件打印 Hello world!')
  assert(boot.emu === true, 'WASM 模式已启用（window.EmuLink）')
  assert(boot.hasHello === true, 'ESP32-S3 真实固件启动并输出 Hello world!', boot.console.slice(0, 80))
  assert(/WebAssembly 运行中/.test(boot.status) || /WebAssembly/.test(boot.status), '模拟器状态为 WebAssembly 运行中', boot.status)
  assert(!/失败|无法|错误|failed|error/i.test(boot.status), '模拟器状态没有报错', boot.status)
  assert(cdp.pageErrors.length === 0, '页面没有未捕获异常', cdp.pageErrors.slice(0, 2).join(' | ') || '0')

  // ---- 3. 手动下拉框：从平台文件系统 + 内置固件选择，并真正启动 ----
  await cdp.send('Page.navigate', { url: `${BASE}/esp32sim/run.html?wasm` })
  const opts = await waitFor(() => ev(`(() => {
    const rom = document.querySelector('#fw_rom'); const app = document.querySelector('#fw_app');
    if (!rom || !app || app.options.length < 10) return null
    const texts = [...app.options].map((o) => o.textContent)
    if (!texts.some((t) => t.includes(${JSON.stringify(testFileName)}))) return null
    return {
      rom: rom.options.length,
      app: app.options.length,
      hasFs: texts.some((t) => t.includes(${JSON.stringify(testFileName)})) && [...app.options].some((o) => o.value.startsWith('fs:shared:') && o.textContent.includes(${JSON.stringify(testFileName)})),
      hasBuiltin: [...app.options].some((o) => o.value.startsWith('builtin:')),
      note: document.querySelector('#fw_fsnote')?.textContent ?? '',
      hasFileInput: !!document.querySelector('#fwpanel input[type=file]'),
    }
  })()`), 20000, '下拉框加载平台文件与内置固件')
  assert(opts.hasFs === true, '下拉框包含平台共享文件系统里的文件', opts.note)
  assert(opts.hasBuiltin === true, '下拉框包含内置固件选项', `${opts.app} 个 app 选项`)
  assert(opts.hasFileInput === false, '固件表单没有本机文件选择器（input[type=file]）')

  const booted = await ev(`(() => {
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); return el.value === v }
    const ok = [
      set('fw_board', 'none'), set('fw_flash', '8'), set('fw_psram', '2'),
      set('fw_rom', 'builtin:esp32s3_rev0_rom.elf'),
      set('fw_bootloader', 'builtin:public/hello-bootloader.fwb'),
      set('fw_ptable', 'builtin:public/hello-ptable.fwb'),
      set('fw_app', 'builtin:public/hello_world.fwb'),
    ]
    document.getElementById('fw_go').click()
    return ok.every(Boolean)
  })()`)
  assert(booted === true, '手动选择内置 hello 固件并点击启动')
  const manualBoot = await waitFor(() => ev(`(() => {
    const t = document.querySelector('#console')?.textContent ?? ''
    const st = document.querySelector('#status')?.textContent ?? ''
    if (!t.includes('Hello world!') || !/WebAssembly 运行中/.test(st)) return null
    return { status: st, len: t.length }
  })()`), 45000, '手动下拉框启动 hello 固件')
  assert(manualBoot.status.includes('WebAssembly 运行中'), '手动选择下拉框固件也能启动并输出 Hello world!', manualBoot.status)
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
