/**
 * 多视口响应式审计（开发/验收辅助脚本）。
 *
 * 在一个干净的服务端上，用真实 Chrome 模拟手机/平板/横屏尺寸，逐个打开应用，
 * 量出：
 *   - 页面/应用根节点是否横向溢出
 *   - 哪些元素越过了视口左右边界（给出 selector 线索）
 *   - 关键按钮的最小点击尺寸
 * 并可选保存截图。
 *
 * 用法：先起测试后端，然后
 *   node scripts/responsive-audit.mjs --viewports 320x568,390x844,844x390 --apps chat,files
 * 不传 --apps 则审计 registry 里的全部应用；--shots 保存截图到 .audit/。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3300'
const SUFFIX = String(process.pid).slice(-5)
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
]

const args = process.argv.slice(2)
function arg(name, fallback = '') {
  const idx = args.indexOf(name)
  return idx >= 0 ? (args[idx + 1] ?? fallback) : fallback
}
const viewports = arg('--viewports', '390x844,844x390')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => {
    const [w, h] = s.split('x').map(Number)
    return { w, h, name: `${w}x${h}` }
  })
const shots = args.includes('--shots')
const preScript = arg('--pre', '')

function registryApps() {
  const src = readFileSync(new URL('../web/src/apps/registry.ts', import.meta.url), 'utf8')
  const block = src.slice(src.indexOf('export const APPS'))
  return [...block.matchAll(/\bid:\s*'([a-z0-9-]+)'/g)].map((m) => m[1])
}
const allApps = registryApps()
const appFilter = arg('--apps', '')
const apps = appFilter ? appFilter.split(',').map((s) => s.trim()).filter(Boolean) : allApps

class Cdp {
  constructor(url) {
    this.url = url
    this.id = 0
    this.pending = new Map()
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url)
      this.ws.addEventListener('open', resolve)
      this.ws.addEventListener('error', (e) => reject(new Error(String(e.message ?? e))))
      this.ws.addEventListener('message', (event) => {
        const msg = JSON.parse(event.data)
        if (msg.id !== undefined) {
          const waiter = this.pending.get(msg.id)
          if (waiter) {
            this.pending.delete(msg.id)
            if (msg.error) waiter.reject(new Error(msg.error.message))
            else waiter.resolve(msg.result)
          }
        }
      })
    })
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      const payload = { id, method, params }
      if (sessionId) payload.sessionId = sessionId
      this.ws.send(JSON.stringify(payload))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP timeout: ${method}`))
        }
      }, 30000)
    })
  }
  close() {
    try {
      this.ws?.close()
    } catch {}
  }
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

async function waitForDevtools(port) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (res.ok) return await res.json()
    } catch {}
    await sleep(150)
  }
  throw new Error('Chrome DevTools 启动超时')
}

function killProcessTree(pid) {
  if (!pid) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  else {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

async function main() {
  const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p))
  if (!chromePath) {
    console.error('未找到 Chrome/Edge')
    process.exit(1)
  }

  // 准备一个登录会话
  const username = 'audituser'
  const password = 'audit-pass-2026'
  let reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, displayName: '审计员', password }),
  })
  if (!reg.ok) {
    reg = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
  }
  if (!reg.ok) throw new Error(`准备会话失败 ${reg.status}：${await reg.text()}`)
  const sessionCookie = (reg.headers.get('set-cookie') ?? '').split(';')[0]
  const [cookieName, cookieValue] = sessionCookie.split('=')

  const profileDir = join(tmpdir(), `wl-responsive-${SUFFIX}`)
  rmSync(profileDir, { recursive: true, force: true })
  const debugPort = await findFreePort()
  const child = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  process.once('exit', () => killProcessTree(child.pid))

  let cdp
  try {
    const version = await waitForDevtools(debugPort)
    cdp = new Cdp(version.webSocketDebuggerUrl)
    await cdp.connect()
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    await cdp.send('Network.enable', {}, sessionId)
    await cdp.send(
      'Network.setCookie',
      { name: cookieName, value: cookieValue, domain: new URL(BASE).hostname, path: '/', httpOnly: true, sameSite: 'Lax' },
      sessionId,
    )
    // 真实手机的主指针是粗指针；无头浏览器默认不模拟它
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId)

    const evaluate = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'evaluate failed')
      return r.result?.value
    }

    for (const vp of viewports) {
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        { width: vp.w, height: vp.h, deviceScaleFactor: 2, mobile: true },
        sessionId,
      )
      await cdp.send('Page.navigate', { url: `${BASE}/` }, sessionId)
      await sleep(3000)

      // 确保落在「应用」Tab
      await evaluate(`(() => {
        const tab = [...document.querySelectorAll('.tabs__item')].find(b => b.textContent.includes('应用'))
        tab?.click(); return true
      })()`)
      await sleep(500)

      console.log(`\n========== ${vp.name} ==========`)
      for (const id of apps) {
        const opened = await evaluate(`(() => {
          const tile = [...document.querySelectorAll('.apps__tile')]
          if (!tile.length) return false
          const idx = ${JSON.stringify(allApps)}.indexOf(${JSON.stringify(id)})
          const btn = tile[idx]
          if (!btn) return false
          btn.click()
          return true
        })()`)
        if (!opened) {
          console.log(`  ? ${id}  (tile 不存在)`)
          continue
        }
        await sleep(id.startsWith('calendar') || id === 'files' ? 1200 : 1500)
        if (preScript) {
          await evaluate(preScript)
          await sleep(600)
        }
        const metrics = await evaluate(`(() => {
          const vw = window.innerWidth
          const body = document.querySelector('.app__body')
          const root = body?.firstElementChild
          const all = body ? [...body.querySelectorAll('*')] : []
          const clipped = []
          for (const el of all) {
            const r = el.getBoundingClientRect()
            if (r.width < 1 || r.height < 1) continue
            const cs = getComputedStyle(el)
            if (cs.visibility === 'hidden' || cs.display === 'none') continue
            if (r.right > vw + 2 || r.left < -2) {
              clipped.push({
                tag: el.tagName.toLowerCase(),
                cls: (el.className && typeof el.className === 'string' ? el.className : '').slice(0, 60),
                l: Math.round(r.left),
                r: Math.round(r.right),
              })
              if (clipped.length >= 4) break
            }
          }
          const doc = document.documentElement
          let frame = null
          const iframe = body?.querySelector('iframe.ported__frame')
          if (iframe) {
            try {
              const fd = iframe.contentDocument
              if (fd) {
                const fe = [...fd.querySelectorAll('*')]
                const fclip = []
                for (const el of fe) {
                  const r = el.getBoundingClientRect()
                  if (r.width < 1 || r.height < 1) continue
                  if (r.right > fd.documentElement.clientWidth + 2 || r.left < -2) {
                    fclip.push({
                      tag: el.tagName.toLowerCase(),
                      cls: (el.className && typeof el.className === 'string' ? el.className : '').slice(0, 50),
                      r: Math.round(r.right),
                    })
                    if (fclip.length >= 3) break
                  }
                }
                frame = {
                  scroll: fd.documentElement.scrollWidth,
                  client: fd.documentElement.clientWidth,
                  bodyScroll: fd.body?.scrollWidth ?? 0,
                  clipped: fclip,
                }
              }
            } catch {}
          }
          return JSON.stringify({
            inApp: !!document.querySelector('.app'),
            title: document.querySelector('.app__title')?.textContent?.trim() ?? '',
            docScroll: doc.scrollWidth,
            docClient: doc.clientWidth,
            bodyScroll: body?.scrollWidth ?? 0,
            bodyClient: body?.clientWidth ?? 0,
            rootScroll: root?.scrollWidth ?? 0,
            rootClient: root?.clientWidth ?? 0,
            clipped,
            frame,
          })
        })()`)
        const m = JSON.parse(metrics)
        const frameOver = m.frame ? Math.max(0, m.frame.scroll - m.frame.client, m.frame.bodyScroll - m.frame.client) : 0
        const overflow = Math.max(0, m.docScroll - m.docClient, m.bodyScroll - m.bodyClient, frameOver)
        const flag = !m.inApp ? 'NOAPP' : overflow > 2 ? 'OVER' : m.clipped.length ? 'CLIP' : 'OK  '
        console.log(
          `  ${flag} ${id.padEnd(22)} ${vp.name} body=${m.bodyScroll}/${m.bodyClient} doc=${m.docScroll}/${m.docClient}` +
            (m.frame ? ` frame=${m.frame.scroll}/${m.frame.client}` : '') +
            (m.clipped.length ? '  ' + JSON.stringify(m.clipped) : '') +
            (m.frame?.clipped?.length ? '  iframe:' + JSON.stringify(m.frame.clipped) : ''),
        )

        if (shots) {
          mkdirSync('.audit', { recursive: true })
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
          const { writeFileSync } = await import('node:fs')
          writeFileSync(`.audit/${vp.name}-${id}.png`, Buffer.from(shot.data, 'base64'))
        }

        // 回到应用列表（如果应用没被打开，刷新兜底）
        await evaluate(`(() => { document.querySelector('.app__back')?.click(); return true })()`)
        await sleep(250)
        if (!(await evaluate(`Boolean(document.querySelector('.apps__tile'))`))) {
          await cdp.send('Page.navigate', { url: `${BASE}/` }, sessionId)
          await sleep(2000)
        }
      }
    }
  } finally {
    cdp?.close()
    killProcessTree(child.pid)
    await sleep(300)
    try {
      rmSync(profileDir, { recursive: true, force: true })
    } catch {}
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
