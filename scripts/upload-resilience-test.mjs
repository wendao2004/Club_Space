/**
 * 上传稳定性 HTTP 层测试。
 *
 * 覆盖的四个真实故障形态：
 *   ① 进程在「写完分片、还没更新数据库」之间崩溃：磁盘比数据库多出一截尾部。
 *      续传时必须以数据库为准截断尾部，否则下一次追加会接在垃圾字节后面，
 *      最终文件中间多出一段、校验和必错。
 *   ② 反过来，磁盘比数据库少（文件被截断/丢失部分）：续传偏移要回退到真实长度。
 *   ③ 客户端重试一个已经成功的分片（响应丢失）：相同字节必须幂等成功，
 *      不同字节仍然 409。
 *   ④ complete 成功后响应丢失，客户端重试 complete：必须拿回同一个 nodeId，
 *      不能 409，也不能建出第二个文件。
 * 另外并发发送同一个分片，验证按上传会话加锁后文件内容不会写坏。
 *
 * 用法：node scripts/upload-resilience-test.mjs（run-all-tests.mjs 会传 WL_TEST_DATA_DIR）
 */

import { appendFileSync, existsSync, statSync, truncateSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const DATA_DIR =
  process.env.WL_TEST_DATA_DIR ?? join(process.cwd(), `.test-data-${new URL(BASE).port || '3000'}`)
const TMP_DIR = join(DATA_DIR, 'files', 'tmp')
const SUFFIX = String(process.pid).slice(-5)

let passed = 0
let failed = 0

function ok(name, extra = '') {
  passed++
  console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}` : ''}`)
}

function bad(name, detail) {
  failed++
  console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`)
}

function assert(cond, name, detail = '') {
  if (cond) ok(name, detail)
  else bad(name, detail || '断言失败')
}

function eq(actual, expected, name) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) ok(name)
  else bad(name, `期望 ${b}，实际 ${a}`)
}

let cookie = ''

async function api(path, method = 'GET', body, raw = null, headers = {}) {
  const h = { ...headers }
  if (cookie) h.cookie = cookie
  let payload
  if (raw !== null) payload = raw
  else if (body !== undefined) {
    h['content-type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const res = await fetch(`${BASE}${path}`, { method, headers: h, body: payload })
  const setCookie = res.headers.get('set-cookie')
  if (setCookie) cookie = setCookie.split(';')[0]
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = text
  }
  return { status: res.status, body: json, headers: res.headers }
}

function makePayload(size, seed) {
  return Uint8Array.from({ length: size }, (_, i) => (i * 37 + seed * 11) & 0xff)
}

function partPath(uploadId) {
  return join(TMP_DIR, `${uploadId}.part`)
}

async function initUpload(name, size) {
  return api('/api/uploads', 'POST', { parentId: null, name, size, space: 'shared' })
}

async function putChunk(uploadId, offset, bytes) {
  return api(
    `/api/uploads/${uploadId}/chunk?offset=${offset}`,
    'PUT',
    undefined,
    Buffer.from(bytes),
    { 'content-type': 'application/octet-stream' },
  )
}

async function downloadNode(nodeId) {
  const res = await fetch(`${BASE}/api/files/${nodeId}/download`, { headers: { cookie } })
  return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) }
}

function sameBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false
  return true
}

// ---------------------------------------------------------------- 准备

console.log('【准备】')
{
  const res = await api('/api/auth/register', 'POST', {
    username: `uplr${SUFFIX}`,
    displayName: '上传稳定性',
    password: 'upload-resil-2026',
  })
  assert(res.status === 200, '账号就绪', `status=${res.status}`)
}

// ---------------------------------------------------------------- ① 崩溃残留尾部

console.log('\n【崩溃残留：磁盘比数据库多出一截】')
{
  const payload = makePayload(64, 1)
  const name = `尾部残留-${SUFFIX}.bin`
  const init = await initUpload(name, payload.length)
  eq(init.status, 200, '开启上传会话')
  const id = init.body.uploadId
  assert(existsSync(TMP_DIR), '服务端上传临时目录已创建', TMP_DIR)

  let res = await putChunk(id, 0, payload.subarray(0, 32))
  eq(res.status, 200, '前 32 字节落盘')
  eq(res.body.received, 32, 'received=32')

  // 模拟「写完分片、更新数据库前进程挂了」：额外追加 7 字节垃圾
  appendFileSync(partPath(id), Buffer.from('GARBAGE'))
  eq(statSync(partPath(id)).size, 39, '模拟崩溃后盘上是 39 字节')

  const again = await initUpload(name, payload.length)
  eq(again.status, 200, '同一文件再次 init 复用未完成会话')
  eq(again.body.offset, 32, '续传偏移仍以数据库为准（32）')
  eq(statSync(partPath(id)).size, 32, '多余尾部已被截断，盘面回到 32 字节')

  res = await putChunk(id, 32, payload.subarray(32))
  eq(res.status, 200, '从 32 续传剩余 32 字节')
  eq(res.body.received, 64, 'received=64')

  const done = await api(`/api/uploads/${id}/complete`, 'POST')
  eq(done.status, 200, '完成上传')
  const file = await downloadNode(done.body.nodeId)
  eq(file.status, 200, '下载上传结果')
  assert(sameBytes(file.bytes, payload), '文件内容与原始 64 字节逐字节一致（没有夹带垃圾）', `${file.bytes.byteLength} bytes`)
}

// ---------------------------------------------------------------- ② 磁盘落后

console.log('\n【磁盘落后：文件被截断，偏移回退】')
{
  const payload = makePayload(64, 2)
  const name = `磁盘落后-${SUFFIX}.bin`
  const init = await initUpload(name, payload.length)
  const id = init.body.uploadId

  let res = await putChunk(id, 0, payload.subarray(0, 32))
  eq(res.status, 200, '前 32 字节落盘')
  truncateSync(partPath(id), 16)

  const again = await initUpload(name, payload.length)
  eq(again.status, 200, '再次 init 复用会话')
  eq(again.body.offset, 16, '续传偏移回退到磁盘真实长度 16')
  eq(statSync(partPath(id)).size, 16, '盘面 16 字节')

  res = await putChunk(id, 16, payload.subarray(16))
  eq(res.status, 200, '从 16 续传剩余字节')
  const done = await api(`/api/uploads/${id}/complete`, 'POST')
  eq(done.status, 200, '完成上传')
  const file = await downloadNode(done.body.nodeId)
  assert(sameBytes(file.bytes, payload), '文件内容完整且一致')
}

// ---------------------------------------------------------------- ③ 分片幂等重试

console.log('\n【分片重试：同字节幂等、异字节仍 409】')
{
  const payload = makePayload(32, 3)
  const name = `分片重试-${SUFFIX}.bin`
  const init = await initUpload(name, payload.length)
  const id = init.body.uploadId

  let res = await putChunk(id, 0, payload.subarray(0, 16))
  eq(res.status, 200, '第一片成功')
  res = await putChunk(id, 0, payload.subarray(0, 16))
  eq(res.status, 200, '相同分片重发 → 幂等成功（不是 409）')
  eq(res.body.received, 16, '幂等重试返回当前 received=16')

  const wrong = new Uint8Array(16).fill(0xaa)
  res = await putChunk(id, 0, wrong)
  eq(res.status, 409, '同偏移但字节不同 → 仍 409')

  res = await putChunk(id, 16, payload.subarray(16))
  eq(res.status, 200, '第二片正常续传')
  const done = await api(`/api/uploads/${id}/complete`, 'POST')
  eq(done.status, 200, '完成上传')
}

// ---------------------------------------------------------------- ④ 并发同一分片

console.log('\n【并发同一分片：加锁串行，不写坏文件】')
{
  const payload = makePayload(64, 4)
  const name = `并发分片-${SUFFIX}.bin`
  const init = await initUpload(name, payload.length)
  const id = init.body.uploadId

  const [a, b] = await Promise.all([
    putChunk(id, 0, payload.subarray(0, 32)),
    putChunk(id, 0, payload.subarray(0, 32)),
  ])
  assert(a.status === 200 && b.status === 200, '两个并发相同分片都幂等成功', `status ${a.status}/${b.status}`)
  eq(a.body.received, 32, '第一个返回 received=32')
  eq(b.body.received, 32, '第二个返回 received=32')

  const res = await putChunk(id, 32, payload.subarray(32))
  eq(res.status, 200, '续传剩余 32 字节')
  const done = await api(`/api/uploads/${id}/complete`, 'POST')
  eq(done.status, 200, '完成上传')
  const file = await downloadNode(done.body.nodeId)
  assert(sameBytes(file.bytes, payload), '并发写入后文件内容仍逐字节一致')
}

// ---------------------------------------------------------------- ⑤ complete 幂等

console.log('\n【complete 幂等：响应丢失后重试拿回同一个节点】')
{
  const payload = makePayload(48, 5)
  const name = `完成重试-${SUFFIX}.bin`
  const init = await initUpload(name, payload.length)
  const id = init.body.uploadId
  await putChunk(id, 0, payload)

  const first = await api(`/api/uploads/${id}/complete`, 'POST')
  eq(first.status, 200, '第一次 complete 成功')
  const nodeId = first.body.nodeId
  assert(typeof nodeId === 'string' && nodeId.length > 0, '拿到 nodeId', String(nodeId))

  const replay = await api(`/api/uploads/${id}/complete`, 'POST')
  eq(replay.status, 200, '再次 complete 不报错（幂等）')
  eq(replay.body.nodeId, nodeId, '重放返回同一个 nodeId')
  eq(replay.body.mime, first.body.mime, '重放返回同一个 mime')

  const status = await api(`/api/uploads/${id}`)
  eq(status.status, 200, '会话状态可查')
  eq(status.body.status, 'completed', '会话状态为 completed')
  eq(status.body.nodeId, nodeId, '状态接口也返回完成的 nodeId')

  const list = await api('/api/files?space=shared')
  const matches = (list.body.entries ?? []).filter((e) => e.name === name)
  eq(matches.length, 1, '同名文件只创建了一个节点（没有因重试重复建）')
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
