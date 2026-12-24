/**
 * ESP32 模拟器（/esp32sim/）静态应用冒烟测试。
 *
 * 它没有自己的服务端 API：验证服务端正确托管静态快照、WASM/ROM/演示清单齐全、
 * 页面不依赖外网 CDN，并且没有意外注册 /api/esp32sim/* 存储路由。
 * 真正的模拟器启动由浏览器测试（真实 Chrome + WebAssembly）覆盖。
 */
import { createHash } from 'node:crypto'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'

let passed = 0
let failed = 0
const ok = (name, extra = '') => { passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}` : ''}`) }
const bad = (name, detail) => { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`) }
const assert = (cond, name, detail = '') => (cond ? ok(name, detail) : bad(name, detail || '断言失败'))

async function get(path) {
  return fetch(`${BASE}${path}`)
}

console.log('\n【ESP32 模拟器静态应用】')

{
  const redirect = await fetch(`${BASE}/esp32sim`, { redirect: 'manual' })
  assert(redirect.status === 301 || redirect.status === 302, '不带斜杠时重定向', String(redirect.status))

  for (const [path, needle] of [
    ['/esp32sim/', 'esp32sim'],
    ['/esp32sim/run.html', 'workbench.js'],
    ['/esp32sim/index.html', 'esp32sim'],
  ]) {
    const res = await get(path)
    const html = await res.text()
    assert(res.status === 200 && html.includes(needle), `页面可访问：${path}`, String(res.status))
    assert(!/<(?:script|link|img)[^>]+(?:src|href)=["']https?:\/\//i.test(html), `${path} 不引用外网脚本/样式/图片`)
  }

  const run = await (await get('/esp32sim/run.html')).text()
  for (const asset of ['emu.js', 'workbench.js', 'vendor/xterm/xterm.js', 'workbench.css']) {
    assert(run.includes(asset), `run.html 引用了 ${asset}`)
  }
  const emu = await (await get('/esp32sim/emu.js')).text()
  assert(emu.includes("new Worker('wasm/worker.js'") && emu.includes("fetch('wasm/esp32sim.wasmfw')"), 'emu.js 引用同源 worker 与 WASM')

  for (const page of ['/esp32sim/run.html', '/esp32sim/index.html', '/esp32sim/webble/index.html']) {
    const html = await (await get(page)).text()
    assert(!/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i.test(html), `${page} 无内联脚本（可通过生产 CSP）`)
    assert(!/\son[a-z]+\s*=\s*["']/i.test(html), `${page} 无内联事件属性（可通过生产 CSP）`)
  }
  const catalog = await (await get('/esp32sim/wasm/fw/catalog.json')).json()
  assert(Array.isArray(catalog.rom) && catalog.rom.length === 7, '内置 ROM 下拉目录完整（7 个芯片版本）', String(catalog.rom?.length))
  assert(Array.isArray(catalog.app) && catalog.app.length >= 15, '内置应用镜像下拉目录完整', String(catalog.app?.length))
  const emuText = await (await get('/esp32sim/emu.js')).text()
  assert(!/type="file"/.test(emuText) && emuText.includes('loadSpaceFiles') && emuText.includes('catalog.json'), '固件选择改为平台文件系统 + 内置固件的下拉框（无本机文件选择器）')

  const wasmRes = await get('/esp32sim/wasm/esp32sim.wasmfw')
  const wasm = Buffer.from(await wasmRes.arrayBuffer())
  assert(wasmRes.status === 200, 'WASM 模块可下载', String(wasmRes.status))
  const ct = wasmRes.headers.get('content-type') ?? ''
  assert(/wasm|octet-stream/i.test(ct), 'WASM 二进制可下载（非 HTML 错误页）', ct)
  assert(wasm.length > 5_000_000, 'WASM 模块体积完整（约 5.5MB）', String(wasm.length))
  assert(wasm.subarray(0, 4).equals(Buffer.from([0x00, 0x61, 0x73, 0x6d])), 'WASM 魔数正确（\\0asm）')
  const sha = createHash('sha256').update(wasm).digest('hex')
  assert(sha === '9208c18b6894d89b96407e455d6201790e6211a0b12feec2905b9613dc2fc145', 'WASM 哈希与 UPSTREAM 记录一致', sha)

  for (const [path, size] of [
    ['/esp32sim/vendor/xterm/xterm.js', 289441],
    ['/esp32sim/vendor/xterm/xterm.css', 5559],
    ['/esp32sim/wasm/worker.js', 100],
  ]) {
    const res = await get(path)
    const bytes = Buffer.from(await res.arrayBuffer())
    assert(res.status === 200 && bytes.length >= size, `运行时资源可访问：${path}`, `${res.status} ${bytes.length}`)
  }

  const demosRes = await get('/esp32sim/wasm/fw/demos.json')
  const demos = await demosRes.json()
  assert(demosRes.status === 200 && Array.isArray(demos), '演示清单可读取')
  assert(demos.length === 23, '演示清单为 23 个资源完整的演示', String(demos.length))
  assert(demos.some((d) => d.fw === 'hello') && demos.some((d) => d.fw === 'panel') && demos.some((d) => d.fw === 'atech'), '核心演示（hello/panel/atech）在列')
  assert(['linux', 'pocket-tank', 'p4-c6-hosted', 'p4-lcd35-synth', 'tdisplay-prices'].every((fw) => demos.some((d) => d.fw === fw)), '完整固件的 Linux / Pocket Tank / P4 / MicroPython 演示均在列')

  const referenced = new Set()
  const collect = (files) => {
    for (const value of Object.values(files || {})) for (const u of [].concat(value)) referenced.add(u)
  }
  for (const d of demos) {
    const mRes = await get(`/esp32sim/wasm/fw/${d.fw}.json`)
    assert(mRes.status === 200, `演示清单存在：${d.fw}.json`, String(mRes.status))
    if (mRes.status !== 200) continue
    const m = await mRes.json()
    collect(m.files)
    collect(m.coproc?.files)
    for (const n of m.nodes ?? []) collect(n.files)
    if (m.ble) referenced.add(m.ble)
    for (const u of Object.values(m.flash_at || {})) referenced.add(u)
    for (const u of Object.values(m.coproc?.flash_at || {})) referenced.add(u)
  }
  assert(referenced.size > 20, '收集到演示引用的固件文件', String(referenced.size))

  let missing = []
  for (const u of referenced) {
    const path = `/esp32sim/wasm/fw/${u}`
    const res = await fetch(`${BASE}${path}`, { method: 'HEAD' })
    if (res.status !== 200) missing.push(`${u}:${res.status}`)
  }
  assert(missing.length === 0, '所有演示引用的 ROM/固件文件均可访问', missing.slice(0, 5).join(', ') || `共 ${referenced.size} 个`)

  const roms = ['esp32_rev300', 'esp32s3_rev0', 'esp32c3_rev3', 'esp32c5_rev100', 'esp32c6_rev0', 'esp32p4_rev0', 'esp32p4_rev300', 'esp32s31_rev0'].map((n) => `wasm/fw/${n}_rom.elf`)
  const missingRoms = []
  for (const r of roms) {
    const res = await fetch(`${BASE}/esp32sim/${r}`, { method: 'HEAD' })
    if (res.status !== 200) missingRoms.push(`${r}:${res.status}`)
  }
  assert(missingRoms.length === 0, '8 个芯片 mask ROM 均已补齐', missingRoms.join(', ') || String(roms.length))

  const api = await get('/api/esp32sim/space')
  assert(api.status === 404, '不注册多余的 /api/esp32sim/* 存储接口', String(api.status))
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
