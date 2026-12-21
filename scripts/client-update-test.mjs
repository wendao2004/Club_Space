/**
 * 桌面客户端热更新源（/api/client/update）测试。
 *
 * 不依赖 Tauri 客户端：只验证 NAS 这一端的清单接口、下载接口、缓存与路径安全。
 * 客户端签名校验由 Tauri updater 在真实安装流程里完成。
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const DATA_DIR =
  process.env.WL_TEST_DATA_DIR ?? join(process.cwd(), `.test-data-${new URL(BASE).port || '3000'}`)
const UPDATE_DIR = join(DATA_DIR, 'updates')

let passed = 0
let failed = 0
const ok = (name, extra = '') => { passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}` : ''}`) }
const bad = (name, detail) => { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`) }
const assert = (cond, name, detail = '') => (cond ? ok(name, detail) : bad(name, detail || '断言失败'))
const eq = (a, b, name) => assert(JSON.stringify(a) === JSON.stringify(b), name, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`)

async function get(path, headers = {}) {
  const res = await fetch(`${BASE}${path}`, { headers })
  return { status: res.status, headers: res.headers, text: await res.text() }
}

console.log('\n【客户端热更新源】')

{
  rmSync(UPDATE_DIR, { recursive: true, force: true })
  let res = await get('/api/client/update')
  eq(res.status, 204, '未发布过更新时返回 204')
  const noStore = res.headers.get('cache-control') ?? ''
  assert(noStore.includes('no-store'), '清单响应不可缓存（不会把旧版本留在代理里）', noStore)

  mkdirSync(UPDATE_DIR, { recursive: true })
  const artifact = Buffer.from(`fake-update-artifact-${Date.now()}`)
  writeFileSync(join(UPDATE_DIR, 'club-space_9.9.9_x64-setup.exe'), artifact)
  writeFileSync(
    join(UPDATE_DIR, 'manifest.json'),
    JSON.stringify({
      version: '9.9.9',
      notes: '测试更新说明',
      file: 'club-space_9.9.9_x64-setup.exe',
      signature: 'ZmFrZS1zaWduYXR1cmU=',
    }),
  )

  res = await get('/api/client/update')
  eq(res.status, 200, '发布后清单返回 200（无需登录，供 Tauri updater 拉取）')
  const manifest = JSON.parse(res.text)
  eq(manifest.version, '9.9.9', '带版本号')
  eq(manifest.notes, '测试更新说明', '带更新说明')
  eq(manifest.signature, 'ZmFrZS1zaWduYXR1cmU=', '带签名')
  assert(typeof manifest.url === 'string' && manifest.url.startsWith(BASE), '下载地址是基于当前请求的绝对地址', manifest.url)
  assert(manifest.url.endsWith('/api/client/update/download/club-space_9.9.9_x64-setup.exe'), '下载地址指向清单里的文件名', manifest.url)
  assert(typeof manifest.pub_date === 'string' && !Number.isNaN(Date.parse(manifest.pub_date)), '带 RFC3339 的 pub_date', manifest.pub_date)

  const dl = await fetch(manifest.url)
  eq(dl.status, 200, '下载更新包 200')
  eq(dl.headers.get('content-type'), 'application/octet-stream', '下载 content-type 是二进制流')
  eq(Number(dl.headers.get('content-length')), artifact.byteLength, '下载 content-length 正确')
  const bytes = Buffer.from(await dl.arrayBuffer())
  assert(bytes.equals(artifact), '下载字节与发布文件一致')

  res = await get('/api/client/update/download/other.exe')
  eq(res.status, 404, '清单外的文件名 404')
  res = await get('/api/client/update/download/..%2F..%2Fapp.sqlite')
  eq(res.status, 404, '路径穿越样式 404')

  writeFileSync(join(UPDATE_DIR, 'manifest.json'), JSON.stringify({ version: '', file: 'x', signature: 'y' }))
  res = await get('/api/client/update')
  eq(res.status, 204, '损坏/不完整清单按未发布处理（204）')
  rmSync(UPDATE_DIR, { recursive: true, force: true })
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
