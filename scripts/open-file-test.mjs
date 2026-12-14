/**
 * 文件 → 内置应用 的打开链路（真实浏览器）。
 *
 * 这条链路在 2026-12-14 出过真实的用户体验事故：代码看起来全对
 * （双击 → 窗口 → iframe → `?file=` → 应用），但用户拿到的是"打开了却用不了"
 * 的窗口 —— 复杂 docx 被上游**故意**只读打开。静态检查与 HTTP 测试都验不出
 * 这种"最后一步"的问题，只有真浏览器能把整条链跑完。
 *
 * 这里验四件事，全部走真实交互（dispatchEvent 而不是直调 store）：
 *   1. 双击 .docx / .pptx → 打开的是对应移植应用的 iframe，地址带 `@node` 直通路径；
 *   2. 右键菜单的默认项与「打开方式」对话框（兼容的应用可选、不兼容的置灰）；
 *   3. 把文件**拖进**一个已打开的应用窗口 → 就地换成那个文件；
 *   4. 拖一个应用打不开的文件过去 → 明确提示，而不是静默装作没看见。
 *
 * 用法：先启动后端（或经 run-all-tests），然后 node scripts/open-file-test.mjs
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { crc32 } from 'node:zlib'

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

// ---------------------------------------------------------------- 夹具

/**
 * 手写一份 store（不压缩）的 ZIP。
 *
 * 服务端的嗅探靠在字节里找条目名（`word/`、`xl/`、`ppt/`），store 方式的
 * ZIP 条目名是明文，最省事也完全合法。文档那一份的 XML 按 OOXML 的最小
 * 合法形状来写 —— 文档应用对缺 `[Content_Types].xml` 或关系表不完整的包
 * 会直接拒绝，那里必须是真的。
 */
function storeZip(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    const crc = crc32(e.data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(e.data.length, 18)
    local.writeUInt32LE(e.data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, nameBuf, e.data)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0, 8)
    cd.writeUInt16LE(0, 10)
    cd.writeUInt16LE(0, 12)
    cd.writeUInt16LE(0x21, 14)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(e.data.length, 20)
    cd.writeUInt32LE(e.data.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(0, 38)
    cd.writeUInt32LE(offset, 42)
    central.push(cd, nameBuf)
    offset += 30 + nameBuf.length + e.data.length
  }
  const cdBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cdBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, cdBuf, end])
}

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

function buildDocx(text) {
  return storeZip([
    {
      name: '[Content_Types].xml',
      data: Buffer.from(
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '</Types>',
        'utf8',
      ),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          '</Relationships>',
        'utf8',
      ),
    },
    {
      name: 'word/document.xml',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<w:document ${W_NS}><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`,
        'utf8',
      ),
    },
  ])
}

/** 表格 / 演示的夹具只需让嗅探认出容器类型；解析是应用自己的事。 */
const buildXlsx = () =>
  storeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>', 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>', 'utf8') },
  ])

const buildPptx = () =>
  storeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>', 'utf8') },
    { name: 'ppt/presentation.xml', data: Buffer.from('<?xml version="1.0"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>', 'utf8') },
  ])

// ---------------------------------------------------------------- CDP

class Cdp {
  constructor(url) {
    this.url = url
    this.id = 0
    this.pending = new Map()
    this.consoleErrors = []
    this.pageErrors = []
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url)
      this.ws.addEventListener('open', () => resolve())
      this.ws.addEventListener('error', (e) => reject(new Error(`WebSocket 连接失败: ${e.message ?? e}`)))
      this.ws.addEventListener('message', (event) => {
        const msg = JSON.parse(event.data)
        if (msg.id !== undefined) {
          const waiter = this.pending.get(msg.id)
          if (waiter) {
            this.pending.delete(msg.id)
            if (msg.error) waiter.reject(new Error(msg.error.message))
            else waiter.resolve(msg.result)
          }
          return
        }
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
          this.consoleErrors.push((msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300))
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          const d = msg.params.exceptionDetails
          this.pageErrors.push((d.exception?.description ?? d.text ?? '?').slice(0, 300))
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
          reject(new Error(`CDP 命令超时: ${method}`))
        }
      }, 30_000)
    })
  }

  close() {
    try {
      this.ws?.close()
    } catch {
      /* 忽略 */
    }
  }
}

function killProcessTree(pid) {
  if (!pid) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* 已经退出了 */
    }
  }
}

// ---------------------------------------------------------------- 主流程

async function main() {
  console.log(`\n\x1b[1m文件打开链路测试\x1b[0m  目标 ${BASE}\n`)

  // ---- 准备会话与夹具文件 ----
  const username = `openfile${SUFFIX}`
  const password = 'open-file-test-2026'
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, displayName: '打开链路测试员', password }),
  })
  const cookie = (reg.headers.get('set-cookie') ?? '').split(';')[0]
  assert(cookie.length > 0, '注册测试账号并拿到会话 cookie', cookie ? '' : `注册失败 ${reg.status}`)

  const api = async (path, init = {}) =>
    fetch(`${BASE}${path}`, {
      ...init,
      headers: { cookie, 'content-type': 'application/json', ...(init.headers ?? {}) },
    })

  async function upload(name, bytes) {
    const init = await (await api('/api/uploads', {
      method: 'POST',
      body: JSON.stringify({ parentId: null, name, size: bytes.length, space: 'shared' }),
    })).json()
    if (init.instant) return init.nodeId
    await api(`/api/uploads/${init.uploadId}/chunk?offset=0`, {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes,
    })
    const done = await (await api(`/api/uploads/${init.uploadId}/complete`, { method: 'POST', body: '{}' })).json()
    return done.nodeId
  }

  const docxId = await upload(`接线文档-${SUFFIX}.docx`, buildDocx('打开链路测试'))
  const xlsxId = await upload(`接线表格-${SUFFIX}.xlsx`, buildXlsx())
  const pptxId = await upload(`接线演示-${SUFFIX}.pptx`, buildPptx())
  assert(!!docxId && !!xlsxId && !!pptxId, '三份夹具文件已上传到共享空间')

  const listing = await (await api('/api/files?space=shared')).json()
  const byId = new Map((listing.entries ?? []).map((e) => [e.id, e]))
  assert(
    byId.get(docxId)?.mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '服务端把 docx 夹具嗅探成 Word 文档',
    byId.get(docxId)?.mime ?? '',
  )
  assert(
    byId.get(pptxId)?.mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '服务端把 pptx 夹具嗅探成演示文稿',
    byId.get(pptxId)?.mime ?? '',
  )

  const docxName = `接线文档-${SUFFIX}.docx`
  const xlsxName = `接线表格-${SUFFIX}.xlsx`
  const pptxName = `接线演示-${SUFFIX}.pptx`

  // ---- 启动浏览器 ----
  const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p))
  if (!chromePath) {
    console.log('  \x1b[33m未找到 Chrome/Edge，跳过浏览器测试\x1b[0m')
    process.exit(0)
  }

  const profileDir = join(tmpdir(), `wl-openfile-${SUFFIX}`)
  rmSync(profileDir, { recursive: true, force: true })

  const debugPort = await new Promise((resolve, reject) => {
    const srv = createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })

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
    { stdio: 'ignore', detached: false },
  )
  const killChild = () => killProcessTree(child.pid)
  process.once('exit', killChild)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, () => {
      killChild()
      process.exit(1)
    })
  }

  let cdp
  try {
    let version
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/version`)
        if (res.ok) {
          version = await res.json()
          break
        }
      } catch {
        /* 还没起来 */
      }
      await sleep(300)
    }
    assert(!!version, '浏览器已启动')
    if (!version) process.exit(1)

    cdp = new Cdp(version.webSocketDebuggerUrl)
    await cdp.connect()
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    await cdp.send('Network.enable', {}, sessionId)
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      sessionId,
    )

    const [cookieName, cookieValue] = cookie.split('=')
    await cdp.send(
      'Network.setCookie',
      { name: cookieName, value: cookieValue, domain: new URL(BASE).hostname, path: '/', httpOnly: true, sameSite: 'Lax' },
      sessionId,
    )

    const evaluate = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
      return r.result?.value
    }
    const json = async (expression) => JSON.parse(await evaluate(`JSON.stringify(${expression})`))

    await cdp.send('Page.navigate', { url: `${BASE}/` }, sessionId)
    await sleep(4000)
    await evaluate(`localStorage.removeItem('wl.desktop.layout')`)
    await cdp.send('Page.navigate', { url: `${BASE}/` }, sessionId)
    await sleep(3500)

    /** 轮询直到条件成立或超时。移植应用启动要好几秒，固定 sleep 只会两头猜。 */
    const waitUntil = async (fn, timeoutMs = 20000, step = 400) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (await fn()) return true
        await sleep(step)
      }
      return false
    }

    // ---- 打开文件管理器 ----
    console.log('\n【打开文件管理器】')
    const openedFm = await evaluate(`
      (() => {
        const icons = [...document.querySelectorAll('.desktop-icons .icon')]
        const target = icons.find((i) => i.textContent.includes('文件'))
        if (!target) return 'no-icon'
        target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
        return 'ok'
      })()
    `)
    assert(openedFm === 'ok', '桌面上有「文件」图标并能双击打开')
    assert(
      await waitUntil(() => evaluate(`!!document.querySelector('.fm')`)),
      '文件管理器窗口渲染出来了',
    )
    const fmRoot = '.fm'

    /** 找到文件管理器里名字含 name 的条目（网格或列表两种视图都试）。 */
    const findTileExpr = (name) => `
      (() => {
        const tiles = [...document.querySelectorAll('${fmRoot} .tile, ${fmRoot} .row')]
        return !!tiles.find((t) => t.textContent.includes(${JSON.stringify(name)}))
      })()
    `
    assert(
      await waitUntil(() => evaluate(findTileExpr(docxName))),
      '夹具文件出现在列表里',
    )

    const dblclickFile = async (name) =>
      await evaluate(`
        (() => {
          const tiles = [...document.querySelectorAll('${fmRoot} .tile, ${fmRoot} .row')]
          const target = tiles.find((t) => t.textContent.includes(${JSON.stringify(name)}))
          if (!target) return 'no-tile'
          target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
          return 'ok'
        })()
      `)

    /** 读一个标题为 title 的窗口的 iframe 地址与应用内路由。 */
    const frameWinInfo = async (title) =>
      json(`(() => {
        const win = [...document.querySelectorAll('.window')].find(
          (w) => w.querySelector('.window__title')?.textContent.trim() === ${JSON.stringify(title)},
        )
        if (!win) return { found: false }
        const frame = win.querySelector('iframe')
        let hash = ''
        let unhandled = false
        let readonly = false
        try {
          hash = frame?.contentWindow?.location?.hash ?? ''
          unhandled = !!win.querySelector('.ported__notice--unhandled')
          readonly = !!win.querySelector('.ported__notice--readonly')
        } catch (e) {
          hash = 'err:' + e.message
        }
        return { found: true, src: frame?.getAttribute('src') ?? '', hash, unhandled, readonly }
      })()`)

    // ---- 双击 docx → 文档应用 ----
    console.log('\n【双击 docx → 文档】')
    assert((await dblclickFile(docxName)) === 'ok', '双击 docx')
    await waitUntil(async () => (await frameWinInfo(docxName)).inEditorRoute ?? false)

    const docWin = await frameWinInfo(docxName)
    assert(docWin.found === true, '打开了文档窗口', docWin.found ? '' : '窗口没出现')
    assert(docWin.src.startsWith('/documents/?'), 'iframe 加载的是移植文档应用', docWin.src)
    assert(docWin.src.includes(encodeURIComponent(`@node/${docxId}/`)), '地址带 @node 直通路径（编辑的是文件区那份）', docWin.src)
    assert(docWin.hash.startsWith('#/edit/'), '应用进入编辑路由（文件真的被打开了）', docWin.hash)
    assert(docWin.unhandled === false, '没有「应用没接收文件」的横幅')

    // ---- 双击 pptx → 演示应用 ----
    console.log('\n【双击 pptx → 演示】')
    assert((await dblclickFile(pptxName)) === 'ok', '双击 pptx')
    await waitUntil(async () => (await frameWinInfo(pptxName)).src.startsWith('/presentation/?'))

    const pptWin = await frameWinInfo(pptxName)
    assert(pptWin.found === true, '打开了演示窗口')
    assert(pptWin.src.startsWith('/presentation/?'), 'iframe 加载的是移植演示应用', pptWin.src)
    assert(pptWin.src.includes(encodeURIComponent(`@node/${pptxId}/`)), '地址带 @node 直通路径', pptWin.src)
    assert(pptWin.unhandled === false, '演示应用接收了这份文件')

    // ---- 右键：默认项与「打开方式」 ----
    console.log('\n【右键菜单与打开方式】')
    const ctxOnDocx = await evaluate(`
      (() => {
        const tiles = [...document.querySelectorAll('${fmRoot} .tile, ${fmRoot} .row')]
        const target = tiles.find((t) => t.textContent.includes(${JSON.stringify(docxName)}))
        if (!target) return 'no-tile'
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
        return 'ok'
      })()
    `)
    assert(ctxOnDocx === 'ok', '右键 docx 弹出菜单')
    await sleep(400)

    const menu = await json(`({
      labels: [...document.querySelectorAll('.ctx .ctx__label')].map((e) => e.textContent.trim()),
    })`)
    assert(
      menu.labels.includes('打开方式…'),
      '右键菜单里有「打开方式…」',
      menu.labels.join(' / '),
    )
    assert(
      menu.labels.includes(`用「文档」打开`),
      '默认应用直接写成了「用「文档」打开」',
      menu.labels.find((l) => l.startsWith('用「')) ?? '',
    )

    // 关掉这个菜单，换「打开方式」入口
    await evaluate(`document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))`)
    await sleep(300)

    const openWithOpened = await evaluate(`
      (() => {
        const tiles = [...document.querySelectorAll('${fmRoot} .tile, ${fmRoot} .row')]
        const target = tiles.find((t) => t.textContent.includes(${JSON.stringify(docxName)}))
        if (!target) return 'no-tile'
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
        return 'ok'
      })()
    `)
    await sleep(300)
    const clicked = await evaluate(`
      (() => {
        const item = [...document.querySelectorAll('.ctx .ctx__item')]
          .find((b) => b.textContent.includes('打开方式'))
        if (!item) return 'no-item'
        item.click()
        return 'ok'
      })()
    `)
    assert(openWithOpened === 'ok' && clicked === 'ok', '点了「打开方式…」')
    await sleep(400)

    const rows = await json(`[...document.querySelectorAll('.openwith-row')].map((b) => ({
      name: b.querySelector('.openwith-row__name')?.textContent.trim() ?? '',
      disabled: b.disabled,
    }))`)
    assert(rows.length === 5, '对话框列出全部 5 个内置应用', `${rows.length} 行`)
    const enabledRows = rows.filter((r) => !r.disabled)
    assert(
      enabledRows.length === 1 && enabledRows[0]?.name.startsWith('文档'),
      '.docx 只有文档应用可选，其余置灰',
      JSON.stringify(rows),
    )
    assert(
      rows.some((r) => r.name.includes('默认')),
      '默认应用带了「默认」标记',
    )

    await evaluate(`(() => {
      const btn = [...document.querySelectorAll('.fm__dialog--openwith button')]
        .find((b) => b.textContent.trim() === '取消')
      btn?.click()
      return true
    })()`)
    await sleep(300)
    assert(
      !(await evaluate(`!!document.querySelector('.openwith-row')`)),
      '「取消」能关掉打开方式对话框',
    )

    // ---- 拖文件进应用窗口 ----
    console.log('\n【拖文件进应用窗口】')
    const openSpreadsheet = await evaluate(`
      (() => {
        const icons = [...document.querySelectorAll('.desktop-icons .icon')]
        const target = icons.find((i) => i.textContent.includes('表格（工作簿）'))
        if (!target) return 'no-icon'
        target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
        return 'ok'
      })()
    `)
    assert(openSpreadsheet === 'ok', '从桌面打开「表格（工作簿）」')
    await waitUntil(async () => {
      const win = await json(`(() => {
        const w = [...document.querySelectorAll('.window')].find(
          (x) => x.querySelector('iframe')?.getAttribute('src')?.startsWith('/spreadsheet/'),
        )
        return !!w
      })()`)
      return win === true
    })

    /** 模拟"拖起 name 这个文件 → 悬停 → 松手在 .window__drop 上"。 */
    const dragFileOntoSpreadsheet = async (name) =>
      await evaluate(`
        (async () => {
          const tiles = [...document.querySelectorAll('${fmRoot} .tile, ${fmRoot} .row')]
          const tile = tiles.find((t) => t.textContent.includes(${JSON.stringify(name)}))
          if (!tile) return 'no-tile'
          const dt = new DataTransfer()
          tile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }))
          await new Promise((r) => setTimeout(r, 150))
          const win = [...document.querySelectorAll('.window')].find((w) =>
            w.querySelector('iframe')?.getAttribute('src')?.startsWith('/spreadsheet/'),
          )
          const zone = win?.querySelector('.window__drop')
          if (!zone) return 'no-dropzone'
          zone.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
          zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
          return 'ok'
        })()
      `)

    // 先来一发"打不开的"：docx 拖给表格应用必须被明确拒绝
    const dragBad = await dragFileOntoSpreadsheet(docxName)
    assert(dragBad === 'ok', '拖拽事件送达投放区', String(dragBad))
    await sleep(500)
    const toastAfterBad = await json(`(() => {
      const toasts = [...document.querySelectorAll('.toast')].map((t) => t.textContent.replace(/\\s+/g, ' ').trim())
      return toasts.find((t) => t.includes('打不开')) ?? ''
    })()`)
    assert(
      toastAfterBad.includes('表格（工作簿）'),
      '拖错应用会明确提示，而不是静默装没看见',
      toastAfterBad || '(没有任何提示)',
    )

    // 再来"对的"：xlsx 拖给表格应用，就地打开
    const dragGood = await dragFileOntoSpreadsheet(xlsxName)
    assert(dragGood === 'ok', '拖起 xlsx 并放到表格窗口上')
    await waitUntil(async () =>
      ((await frameWinInfo(xlsxName)).src ?? '').includes(encodeURIComponent(`@node/${xlsxId}/`)),
    )
    const sheetWin = await frameWinInfo(xlsxName)
    assert(sheetWin.found === true, '表格窗口就地换成了拖进去的文件', sheetWin.src)
    assert(
      sheetWin.src.includes(encodeURIComponent(`@node/${xlsxId}/`)),
      'iframe 地址指向被拖的那份文件（@node 直通路径）',
      sheetWin.src,
    )
    // 关掉这个窗口，别让它影响后面别的测试（本套件是最后一个交互步骤）
    await evaluate(`(() => {
      const win = [...document.querySelectorAll('.window')].find(
        (w) => w.querySelector('.window__title')?.textContent.trim() === ${JSON.stringify(xlsxName)},
      )
      win?.querySelector('.window__ctl--close')?.click()
      return true
    })()`)

    // ---- 控制台错误 ----
    console.log('\n【运行时错误检查】')
    const realConsole = cdp.consoleErrors.filter((e) => !/favicon|DevTools|Download the Vue/i.test(e))
    const realPage = cdp.pageErrors.filter((e) => !/favicon/i.test(e))
    assert(realPage.length === 0, '没有未捕获的 JS 异常', realPage.slice(0, 3).join(' | ') || '无')
    assert(realConsole.length === 0, '没有控制台 error 级别输出', realConsole.slice(0, 3).join(' | ') || '无')
  } finally {
    try {
      cdp?.close()
    } catch {
      /* 忽略 */
    }
    killChild()
    // Windows 释放 Chrome 的 profile 文件句柄有延迟，一次删不掉是常态：
    // 带退避重试，删不干净也只是留个临时目录，绝不能让它把整个测试进程
    // 炸掉（那会让运行器判成"崩溃"，比失败更难排查）。
    for (let i = 0; i < 6; i++) {
      try {
        rmSync(profileDir, { recursive: true, force: true })
        break
      } catch {
        await sleep(300 * (i + 1))
      }
    }
  }

  console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[${failed === 0 ? '32' : '31'}m${failed}\x1b[0m\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().then(
  () => {},
  (err) => {
    console.error('\n测试进程异常退出:', err)
    process.exit(1)
  },
)
