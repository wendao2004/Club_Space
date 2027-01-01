/**
 * 局域网投屏（屏幕广播）测试。
 *
 * 命脉：
 *   1. 所有入口都必须登录（HTTP 401；WebSocket 关 4401）；Origin 不同源关 4403。
 *   2. 发送端 → 观看端（WebSocket）与 MJPEG 长流都能收到帧；新观众能立刻拿到最新一帧；
 *      非 JPEG / 过小的帧被忽略；超过 2MB 的帧直接断开连接（ws maxPayload）。
 *   3. 发现接口 / 列表 / SSE `screen-cast` 事件与人数统计一致。
 *   4. 结束权限：发起人可停，管理员可停任意投屏，普通成员停别人的投屏 403；
 *      同一用户不能同时开两路投屏（4409）。
 *   5. 控制通道（为后续「反向控制」预留）：默认关闭不转发；开启后只有白名单内的
 *      事件会被校验（坐标裁剪到 0..1 等）并转发到发送端。
 *
 * 用法：先启动后端（干净库），然后  node scripts/screen-cast-test.mjs
 */
import WebSocket from 'ws'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const WS_BASE = BASE.replace(/^http/, 'ws')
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitUntil(fn, timeout = 3000, step = 40) {
  const start = Date.now()
  for (;;) {
    if (await fn()) return true
    if (Date.now() - start > timeout) return false
    await sleep(step)
  }
}

function makeClient() {
  let cookie = ''
  const request = async function request(path, method = 'GET', body) {
    const headers = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (cookie) headers.cookie = cookie
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const setCookie = res.headers.get('set-cookie')
    if (setCookie) cookie = setCookie.split(';')[0]
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = text
    }
    return { status: res.status, body: json }
  }
  request.cookie = () => cookie
  return request
}

/** 连接 WebSocket：open 或 close（鉴权失败会直接 close）都 resolve，用 opened 区分。 */
function connectWs(path, cookie, extraHeaders = {}) {
  return new Promise((resolve) => {
    const headers = { ...(cookie ? { cookie } : {}), ...extraHeaders }
    const ws = new WebSocket(`${WS_BASE}${path}`, { headers })
    const client = {
      ws,
      opened: false,
      closeInfo: null,
      queue: [],
      waiters: [],
    }

    ws.on('open', () => {
      client.opened = true
      resolve(client)
    })
    ws.on('message', (data, isBinary) => {
      let item
      if (isBinary) {
        item = { binary: true, data: Buffer.from(data) }
      } else {
        const text = data.toString()
        let json = null
        try {
          json = JSON.parse(text)
        } catch {
          // 保留原始文本
        }
        item = { binary: false, text, json }
      }
      const idx = client.waiters.findIndex((w) => w.pred(item))
      if (idx >= 0) {
        const [w] = client.waiters.splice(idx, 1)
        clearTimeout(w.timer)
        w.resolve(item)
      } else {
        client.queue.push(item)
      }
    })
    ws.on('close', (code, reason) => {
      client.closeInfo = { code, reason: String(reason) }
      if (!client.opened) resolve(client)
    })
    ws.on('error', () => {
      // 鉴权失败/超限会以 close 收尾，这里不额外处理
    })

    client.next = (pred, timeout = 4000) => {
      const idx = client.queue.findIndex(pred)
      if (idx >= 0) return Promise.resolve(client.queue.splice(idx, 1)[0])
      return new Promise((resolve, reject) => {
        const waiter = {
          pred,
          resolve,
          timer: setTimeout(() => {
            const i = client.waiters.indexOf(waiter)
            if (i >= 0) client.waiters.splice(i, 1)
            reject(new Error('等待 WebSocket 消息超时'))
          }, timeout),
        }
        client.waiters.push(waiter)
      })
    }
    client.waitJson = (type, extraPred = () => true, timeout = 4000) =>
      client.next((item) => !item.binary && item.json?.type === type && extraPred(item.json), timeout)
    client.waitClose = (timeout = 4000) =>
      new Promise((resolve, reject) => {
        if (client.closeInfo) return resolve(client.closeInfo)
        const timer = setTimeout(() => reject(new Error('等待 WebSocket 关闭超时')), timeout)
        ws.once('close', (code, reason) => {
          clearTimeout(timer)
          resolve({ code, reason: String(reason) })
        })
      })
    client.sendJson = (obj) => ws.send(JSON.stringify(obj))
    client.sendFrame = (buf) => ws.send(buf, { binary: true })
    client.close = () => {
      try {
        ws.close()
      } catch {
        // 忽略
      }
    }
  })
}

/** 最小可识别的「JPEG」：服务端只校验 SOI(FF D8) 与长度，不真正解码。 */
function jpegFrame(size = 2048, fill = 0x41) {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, fill), Buffer.from([0xff, 0xd9])])
}

// ---------------------------------------------------------------- 准备

console.log('【准备】')

const creator = makeClient()
{
  let res = await creator('/api/auth/register', 'POST', {
    username: `scown${SUFFIX}`,
    displayName: '投屏主',
    password: 'sc-pass-2026',
  })
  if (res.status !== 200) {
    res = await creator('/api/auth/login', 'POST', { username: `scown${SUFFIX}`, password: 'sc-pass-2026' })
  }
  assert(res.status === 200, '账号就绪：投屏主（首用户=管理员）', `status=${res.status}`)
}

const alice = makeClient()
{
  const inv = await creator('/api/admin/invites', 'POST', {
    role: 'member',
    maxUses: 1,
    expiresInDays: 1,
    note: 'screen-cast 测试',
  })
  let res = await alice('/api/auth/register', 'POST', {
    username: `scview${SUFFIX}`,
    displayName: '观众',
    password: 'sc-pass-2026',
    inviteCode: inv.body?.code,
  })
  if (res.status !== 200) {
    res = await alice('/api/auth/login', 'POST', { username: `scview${SUFFIX}`, password: 'sc-pass-2026' })
  }
  assert(res.status === 200, '账号就绪：观众（普通成员）', `status=${res.status}`)
}

const listCasts = async (client) => (await client('/api/screen/casts')).body?.casts ?? []

// ---------------------------------------------------------------- 鉴权

console.log('\n【鉴权】')

const anon = makeClient()
{
  let res = await anon('/api/screen/casts')
  eq(res.status, 401, '未登录不能拉投屏列表（401）')
  res = await anon('/api/screen/casts/nope/frame')
  eq(res.status, 401, '未登录不能取帧快照（401）')
  res = await anon('/api/screen/casts/nope/stream')
  eq(res.status, 401, '未登录不能看 MJPEG 流（401）')
  res = await anon('/api/screen/casts/nope/audio')
  eq(res.status, 401, '未登录不能听音频流（401）')

  // 注意：服务端的拒绝是「握手后立刻 close(44xx)」，所以客户端会先 open 再收到 close；
  // 判据是关闭码，不是「根本没连上」。
  const sender = await connectWs('/api/screen/cast', null)
  const senderClose = await sender.waitClose(2000)
  eq(senderClose.code, 4401, '未登录发起投屏被拒（4401）')

  const viewer = await connectWs('/api/screen/watch?castId=x', null)
  const viewerClose = await viewer.waitClose(2000)
  eq(viewerClose.code, 4401, '未登录观看投屏被拒（4401）')

  const badOrigin = await connectWs('/api/screen/cast', creator.cookie(), { origin: 'http://evil.example' })
  const badOriginClose = await badOrigin.waitClose(2000)
  eq(badOriginClose.code, 4403, '跨站 Origin 发起投屏被拒（4403）')
}

// ---------------------------------------------------------------- 开始投屏 / 列表 / SSE

console.log('\n【开始投屏与发现】')

// 监听 SSE（列表变化广播），后面检查是否收到 screen-cast 事件
const sseController = new AbortController()
let sseText = ''
const sseDone = (async () => {
  try {
    const res = await fetch(`${BASE}/api/chat/stream`, {
      headers: { cookie: alice.cookie() },
      signal: sseController.signal,
    })
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      sseText += decoder.decode(value, { stream: true })
    }
  } catch {
    // abort 是预期收尾
  }
})()
await sleep(200)

const sender = await connectWs(`/api/screen/cast?title=${encodeURIComponent('例会 PPT')}`, creator.cookie())
assert(sender.opened, '已登录用户可以发起投屏')
const started = await sender.waitJson('started')
const castId = started.json?.castId
assert(typeof castId === 'string' && castId.length >= 8, '收到 started 与 castId', `castId=${castId}`)
eq(started.json?.title, '例会 PPT', '标题来自 query 参数')
eq(started.json?.ownerName, '投屏主', '发起人显示名正确')

{
  const casts = await listCasts(alice)
  eq(casts.length, 1, '列表里出现 1 路投屏')
  const c = casts[0] ?? {}
  eq(c.id, castId, '列表 id 与 started 一致')
  eq(c.title, '例会 PPT', '列表标题一致')
  eq(c.ownerName, '投屏主', '列表发起人一致')
  eq([c.width, c.height, c.fps], [0, 0, 0], '未发 meta 前分辨率为 0')
  eq(c.hasFrame, false, '尚未收到画面')
  eq(c.viewers, 0, '观众数为 0')
  eq(c.allowControl, false, '默认不允许观看端控制')

  const sseGot = await waitUntil(() => sseText.includes('event: screen-cast'), 3000)
  assert(sseGot, 'SSE 广播了 screen-cast 事件', `已收到 ${sseText.length} 字节`)
  sseController.abort()
  void sseDone

  const frameRes = await fetch(`${BASE}/api/screen/casts/${castId}/frame`, { headers: { cookie: alice.cookie() } })
  eq(frameRes.status, 204, '尚无画面时 /frame 返回 204')
}

// ---------------------------------------------------------------- 元数据与帧转发

console.log('\n【WebSocket 观看与帧转发】')

sender.sendJson({ type: 'meta', width: 1280, height: 720, fps: 10 })
{
  const meta = await sender.waitJson('meta')
  eq([meta.json?.width, meta.json?.height, meta.json?.fps], [1280, 720, 10], '发送端收到 meta 回显')
  const updated = await waitUntil(async () => {
    const casts = await listCasts(alice)
    return casts[0]?.width === 1280 && casts[0]?.height === 720 && casts[0]?.fps === 10
  })
  assert(updated, '列表同步了分辨率与帧率')
}

const viewer = await connectWs(`/api/screen/watch?castId=${castId}`, alice.cookie())
assert(viewer.opened, '已登录用户可以观看投屏')
{
  const ready = await viewer.waitJson('ready')
  eq(ready.json?.castId, castId, 'ready 带 castId')
  eq(ready.json?.title, '例会 PPT', 'ready 带标题')
  eq(ready.json?.ownerName, '投屏主', 'ready 带发起人')
  eq(ready.json?.allowControl, false, 'ready 带 allowControl=false')

  const v1 = await sender.waitJson('viewers', (m) => m.count === 1)
  eq(v1.json?.count, 1, '发送端被告知有 1 位观众')
}

const frameA = jpegFrame(4096, 0x41)
sender.sendFrame(frameA)
{
  const got = await viewer.next((item) => item.binary)
  assert(Buffer.compare(got.data, frameA) === 0, 'WebSocket 观众收到完整帧 A', `${got.data.length} 字节`)

  const casts = await listCasts(alice)
  eq(casts[0]?.hasFrame, true, '列表标记已有画面')
  eq(casts[0]?.viewers, 1, '列表观众数为 1')

  const frameRes = await fetch(`${BASE}/api/screen/casts/${castId}/frame`, { headers: { cookie: alice.cookie() } })
  eq(frameRes.status, 200, '/frame 返回 200')
  eq(frameRes.headers.get('content-type'), 'image/jpeg', '/frame Content-Type 是 image/jpeg')
  assert(Number(frameRes.headers.get('x-frame-seq')) >= 1, '/frame 带 X-Frame-Seq')
  const snap = Buffer.from(await frameRes.arrayBuffer())
  assert(Buffer.compare(snap, frameA) === 0, '/frame 快照与最新帧一致')
}

// 新观众加入：立刻拿到缓存的最后一帧（不用等下一帧）
{
  const viewer2 = await connectWs(`/api/screen/watch?castId=${castId}`, alice.cookie())
  assert(viewer2.opened, '第二位观众可以加入')
  await viewer2.waitJson('ready')
  const cached = await viewer2.next((item) => item.binary, 2000)
  assert(Buffer.compare(cached.data, frameA) === 0, '新观众立刻收到缓存的最新帧')
  await sender.waitJson('viewers', (m) => m.count === 2)
  viewer2.close()
  await sender.waitJson('viewers', (m) => m.count === 1)
}

// 标题可以在投屏过程中更新
{
  sender.sendJson({ type: 'meta', title: '新标题' })
  const meta = await sender.waitJson('meta', (m) => m.title === '新标题')
  eq(meta.json?.title, '新标题', 'meta 更新标题回显')
  const got = await viewer.waitJson('meta', (m) => m.title === '新标题')
  eq(got.json?.title, '新标题', '观看端收到标题更新')
  const updated = await waitUntil(async () => (await listCasts(alice))[0]?.title === '新标题')
  assert(updated, '列表同步了新标题')
}

// 非法帧被忽略：非 JPEG 头、过短
console.log('\n【非法帧】')
{
  sender.sendFrame(Buffer.from('this is not a jpeg'))
  sender.sendFrame(Buffer.from([0xff, 0xd8]))
  await sleep(60) // 越过服务端 20ms 帧间隔节流
  const frameB = jpegFrame(2048, 0x42)
  sender.sendFrame(frameB)
  const got = await viewer.next((item) => item.binary)
  assert(Buffer.compare(got.data, frameB) === 0, '非法帧被丢弃，下一帧正常到达（顺序未错位）')
  const casts = await listCasts(alice)
  eq(casts[0]?.frameSeq, 2, 'frameSeq 只统计合法帧（A、B 共 2 帧）')
}

// 同源 Origin 允许（浏览器正常场景）
{
  const sameOrigin = await connectWs('/api/screen/cast?title=origin', creator.cookie(), { origin: BASE })
  const sameOriginClose = await sameOrigin.waitClose(2000)
  eq(sameOriginClose.code, 4409, '同源但已有投屏时按「一人一路」拒绝（4409）')
}

// ---------------------------------------------------------------- MJPEG（TV 等简单客户端）

console.log('\n【MJPEG 长流】')
let mjpegAbort = null
{
  const frameBefore = jpegFrame(3072, 0x43)
  await sleep(50)
  sender.sendFrame(frameBefore)
  await viewer.next((item) => item.binary)

  mjpegAbort = new AbortController()
  const res = await fetch(`${BASE}/api/screen/casts/${castId}/stream`, {
    headers: { cookie: alice.cookie() },
    signal: mjpegAbort.signal,
  })
  eq(res.status, 200, 'MJPEG 流返回 200')
  const ct = res.headers.get('content-type') ?? ''
  assert(ct.startsWith('multipart/x-mixed-replace') && ct.includes('boundary=wlframe'), 'Content-Type 是 multipart/x-mixed-replace; boundary=wlframe', ct)

  const reader = res.body.getReader()
  let buf = Buffer.alloc(0)
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    const { value, done } = await reader.read()
    if (done) break
    buf = Buffer.concat([buf, Buffer.from(value)])
    if (buf.includes(frameBefore) && buf.includes(`--wlframe`)) break
  }
  assert(buf.includes('--wlframe\r\n'), '流里出现分帧边界')
  assert(buf.includes('Content-Type: image/jpeg'), '每个 part 标注 image/jpeg')
  assert(buf.indexOf(frameBefore) >= 0, '流里包含最新一帧的完整字节')

  const v2 = await sender.waitJson('viewers', (m) => m.count === 2)
  eq(v2.json?.count, 2, 'MJPEG 观众计入观看人数（1 WS + 1 MJPEG = 2）')

  mjpegAbort.abort()
  const back = await sender.waitJson('viewers', (m) => m.count === 1, 3000)
  eq(back.json?.count, 1, '断开 MJPEG 流后人数回落为 1')
}

// ---------------------------------------------------------------- 控制通道（预留）

console.log('\n【控制通道（为后续反向控制预留）】')
{
  // 默认关闭：观看端发的控制事件不应被转发
  viewer.sendJson({ type: 'control', event: { type: 'pointer', x: 0.5, y: 0.5 } })
  await sleep(80)
  // 发一条 meta 回显作为「屏障」：如果控制被错误转发，它一定排在 meta 之前
  sender.sendJson({ type: 'meta', fps: 12 })
  await sender.waitJson('meta', (m) => m.fps === 12)
  assert(!sender.queue.some((i) => i.json?.type === 'control'), '默认关闭时观看端的控制事件不会被转发')

  // 开启控制
  sender.sendJson({ type: 'control', enabled: true })
  const metaOpen = await viewer.waitJson('meta', (m) => m.allowControl === true)
  eq(metaOpen.json?.allowControl, true, '开启控制后观看端收到 allowControl=true')
  assert(await waitUntil(async () => (await listCasts(alice))[0]?.allowControl === true), '列表同步 allowControl=true')

  viewer.sendJson({ type: 'control', event: { type: 'pointer', x: 0.25, y: 0.75 } })
  const ctl = await sender.waitJson('control')
  eq(ctl.json?.event, { type: 'pointer', x: 0.25, y: 0.75 }, '合法指针事件被转发到发送端')
  eq(ctl.json?.fromName, '观众', '转发时带上来源显示名')

  viewer.sendJson({ type: 'control', event: { type: 'button', action: 'down', button: 0, x: 9, y: -3 } })
  const clamped = await sender.waitJson('control')
  eq(clamped.json?.event, { type: 'button', action: 'down', button: 0, x: 1, y: 0 }, '越界坐标被裁剪到 0..1')

  viewer.sendJson({ type: 'control', event: { type: 'key', action: 'down' } }) // 缺 key，非法
  viewer.sendJson({ type: 'control', event: { type: 'wheel', dx: 0, dy: 3, extra: 'ignored' } })
  const wheel = await sender.waitJson('control')
  eq(wheel.json?.event, { type: 'wheel', dx: 0, dy: 3 }, '非法事件被丢弃、白名单字段之外的字段被剥掉')

  // 关闭控制
  sender.sendJson({ type: 'control', enabled: false })
  await viewer.waitJson('meta', (m) => m.allowControl === false)
  viewer.sendJson({ type: 'control', event: { type: 'pointer', x: 0.1, y: 0.1 } })
  await sleep(80)
  sender.sendJson({ type: 'meta', fps: 10 })
  await sender.waitJson('meta', (m) => m.fps === 10)
  assert(!sender.queue.some((i) => i.json?.type === 'control'), '再次关闭后控制事件不再转发')
}

// ---------------------------------------------------------------- 音频（PCM16 包头 + WS 中继 + HTTP 长流）

console.log('\n【音频转发】')

/** 构造音频包：[0x01][u16 LE sampleRate][u8 channels][u16 LE pcmBytes][s16le PCM]。 */
function audioPacket(sampleRate = 48000, channels = 2, frames = 960, fill = 0x11) {
  const pcm = Buffer.alloc(frames * channels * 2, fill)
  const header = Buffer.alloc(6)
  header[0] = 0x01
  header.writeUInt16LE(sampleRate, 1)
  header[3] = channels
  header.writeUInt16LE(pcm.length, 4)
  return Buffer.concat([header, pcm])
}

{
  const packetA = audioPacket(48000, 2, 960, 0x11)
  sender.sendFrame(packetA)
  const got = await viewer.next((item) => item.binary && item.data[0] === 0x01)
  assert(Buffer.compare(got.data, packetA) === 0, 'WebSocket 观众收到完整音频包（原样转发）', `${got.data.length} 字节`)
  eq(packetA.length, 6 + 960 * 2 * 2, '20ms 48kHz 立体声 PCM16 包 = 3846 字节')

  const metaAudio = await viewer.waitJson('meta', (m) => m.hasAudio === true)
  eq(metaAudio.json?.hasAudio, true, '首次收到音频后观看端收到 meta(hasAudio=true)')
  const hasAudioListed = await waitUntil(async () => (await listCasts(alice))[0]?.hasAudio === true)
  assert(hasAudioListed, '列表同步 hasAudio=true')
}

// 非法音频包被忽略：坏采样率 / 坏声道 / 长度不一致 / 过短
{
  const badSr = audioPacket(0, 2, 480, 0x21)
  const badCh = audioPacket(48000, 3, 480, 0x22)
  const badLen = (() => {
    const p = audioPacket(48000, 2, 480, 0x23)
    p.writeUInt16LE(p.readUInt16LE(4) + 2, 4) // 头里写的长度比实际大
    return p
  })()
  const tooShort = Buffer.from([0x01, 0x80, 0xbb, 0x02, 0x00])
  for (const bad of [badSr, badCh, badLen, tooShort]) sender.sendFrame(bad)
  await sleep(20) // 越过服务端 4ms 音频间隔节流
  const packetC = audioPacket(48000, 2, 960, 0x33)
  sender.sendFrame(packetC)
  const got = await viewer.next((item) => item.binary && item.data[0] === 0x01)
  assert(Buffer.compare(got.data, packetC) === 0, '非法音频包被丢弃，下一包正常到达（顺序未错位）')
}

// TV 端用的音频 HTTP 长流：包首尾相接，格式与 WebSocket 音频包一致
{
  const controller = new AbortController()
  const res = await fetch(`${BASE}/api/screen/casts/${castId}/audio`, {
    headers: { cookie: alice.cookie() },
    signal: controller.signal,
  })
  eq(res.status, 200, '音频长流返回 200')
  eq(res.headers.get('content-type'), 'application/octet-stream', '音频流 Content-Type 是 application/octet-stream')
  const reader = res.body.getReader()
  await sleep(20) // 服务端音频最小间隔 4ms（上一包 C 刚发过）
  const packetD = audioPacket(48000, 2, 960, 0x44)
  sender.sendFrame(packetD)
  let buf = Buffer.alloc(0)
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    const { value, done } = await reader.read()
    if (done) break
    buf = Buffer.concat([buf, Buffer.from(value)])
    if (buf.length >= packetD.length) break
  }
  assert(buf.length >= packetD.length && Buffer.compare(buf.subarray(0, packetD.length), packetD) === 0, '音频长流收到完整音频包')
  // 再发一包：验证流里是连续的多包（TV 按 6 字节头顺序切包）
  await sleep(20) // 服务端音频最小间隔 4ms
  const packetE = audioPacket(48000, 1, 960, 0x55)
  sender.sendFrame(packetE)
  const deadline2 = Date.now() + 4000
  while (Date.now() < deadline2 && buf.length < packetD.length + packetE.length) {
    const { value, done } = await reader.read()
    if (done) break
    if (value) buf = Buffer.concat([buf, Buffer.from(value)])
  }
  assert(
    buf.length >= packetD.length + packetE.length &&
      Buffer.compare(buf.subarray(packetD.length, packetD.length + packetE.length), packetE) === 0,
    '音频长流里连续两包按头长度正确衔接（单声道包也可）',
  )
  controller.abort()
}

// ---------------------------------------------------------------- H.264 低延迟模式（WebCodecs / MediaCodec）

console.log('\n【H.264 低延迟模式】')

/** 构造 H.264 包：[0x02][flags(key)][ptsMs u32][width u16][height u16][dataLen u32][Annex-B]。 */
function h264Packet(key, ptsMs, width, height, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const buf = Buffer.alloc(14 + data.length)
  buf[0] = 0x02
  buf[1] = key ? 1 : 0
  buf.writeUInt32LE(ptsMs >>> 0, 2)
  buf.writeUInt16LE(width, 6)
  buf.writeUInt16LE(height, 8)
  buf.writeUInt32LE(data.length, 10)
  data.copy(buf, 14)
  return buf
}

{
  sender.sendJson({ type: 'meta', videoCodec: 'h264', codec: 'avc1.42001f' })
  const meta = await sender.waitJson('meta', (m) => m.videoCodec === 'h264')
  eq(meta.json?.codec, 'avc1.42001f', 'meta 接受 videoCodec=h264 与 codec 字符串')
  const vmeta = await viewer.waitJson('meta', (m) => m.videoCodec === 'h264')
  eq(vmeta.json?.codec, 'avc1.42001f', '观看端收到 codec 字符串')
  assert(await waitUntil(async () => (await listCasts(alice))[0]?.videoCodec === 'h264'), '列表同步 videoCodec=h264')

  // 非法包：宽高为 0 / dataLen 与实际不符 / 过短 — 全部丢弃
  const badW = h264Packet(true, 0, 0, 360, 'x')
  const badLen = h264Packet(true, 0, 640, 360, 'abcd')
  badLen.writeUInt32LE(5, 10)
  const tooShort = Buffer.from([0x02, 1, 0])
  for (const bad of [badW, badLen, tooShort]) sender.sendFrame(bad)
  await sleep(15)
  const keyFrame = h264Packet(true, 0, 640, 360, Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 0, 0, 0, 1, 0x68, 0xce]))
  sender.sendFrame(keyFrame)
  const gotKey = await viewer.next((item) => item.binary && item.data[0] === 0x02)
  assert(Buffer.compare(gotKey.data, keyFrame) === 0, '非法 H.264 包被丢弃，关键帧原样转发')
  assert(await waitUntil(async () => {
    const c = (await listCasts(alice))[0]
    return c?.width === 640 && c?.height === 360 && c?.hasFrame === true
  }), '列表同步 H.264 宽高与 hasFrame')

  // 迟到的观众：加入后立刻收到缓存的 GOP（从关键帧开始），不用等下一个关键帧
  const late = await connectWs(`/api/screen/watch?castId=${castId}`, alice.cookie())
  assert(late.opened, 'H.264 模式下新观众可以加入')
  const ready = await late.waitJson('ready')
  eq(ready.json?.videoCodec, 'h264', 'ready 带 videoCodec=h264')
  const cachedKey = await late.next((item) => item.binary && item.data[0] === 0x02, 2000)
  assert(Buffer.compare(cachedKey.data, keyFrame) === 0, '新观众立刻收到缓存 GOP 的关键帧')

  await sleep(15)
  const delta1 = h264Packet(false, 33, 640, 360, 'DELTA-ONE')
  sender.sendFrame(delta1)
  const gotDelta1 = await late.next((item) => item.binary && item.data[0] === 0x02)
  assert(Buffer.compare(gotDelta1.data, delta1) === 0, '新观众继续收到增量帧')
  const viewerDelta1 = await viewer.next((item) => item.binary && item.data[0] === 0x02)
  assert(Buffer.compare(viewerDelta1.data, delta1) === 0, '老观众同样收到增量帧')

  // 再迟一位观众：应一次性补发当前 GOP（关键帧 + 增量帧，顺序正确）
  const late2 = await connectWs(`/api/screen/watch?castId=${castId}`, alice.cookie())
  await late2.waitJson('ready')
  const g1 = await late2.next((item) => item.binary && item.data[0] === 0x02, 2000)
  const g2 = await late2.next((item) => item.binary && item.data[0] === 0x02, 2000)
  assert(Buffer.compare(g1.data, keyFrame) === 0 && Buffer.compare(g2.data, delta1) === 0, '新观众按顺序收到整段 GOP（关键帧→增量帧）')
  late.close()
  late2.close()
  await sleep(100)

  // TV 用的 H.264 HTTP 长流：先补缓存 GOP，再接实时包；且 MJPEG 流在 H.264 模式下返回 409
  const mjpegRes = await fetch(`${BASE}/api/screen/casts/${castId}/stream`, { headers: { cookie: alice.cookie() } })
  eq(mjpegRes.status, 409, 'H.264 模式下 MJPEG 流返回 409（提示改连 /h264）')

  const controller = new AbortController()
  const hres = await fetch(`${BASE}/api/screen/casts/${castId}/h264`, {
    headers: { cookie: alice.cookie() },
    signal: controller.signal,
  })
  eq(hres.status, 200, 'H.264 长流返回 200')
  eq(hres.headers.get('content-type'), 'application/octet-stream', 'H.264 长流 Content-Type 是 application/octet-stream')
  const reader = hres.body.getReader()
  await sleep(15)
  const delta2 = h264Packet(false, 66, 640, 360, 'DELTA-TWO-LONGER-PAYLOAD')
  sender.sendFrame(delta2)
  let buf = Buffer.alloc(0)
  const deadline = Date.now() + 4000
  while (Date.now() < deadline && buf.length < keyFrame.length + delta1.length + delta2.length) {
    const { value, done } = await reader.read()
    if (done) break
    if (value) buf = Buffer.concat([buf, Buffer.from(value)])
  }
  const expected = Buffer.concat([keyFrame, delta1, delta2])
  assert(buf.length === expected.length && Buffer.compare(buf, expected) === 0, 'H.264 长流按序送达：缓存 GOP + 实时增量帧')
  controller.abort()
}

// ---------------------------------------------------------------- 结束与权限

console.log('\n【结束与权限】')
{
  let res = await alice(`/api/screen/casts/${castId}/stop`, 'POST', {})
  eq(res.status, 403, '普通成员不能结束别人的投屏（403）')

  // 发送端主动结束：观众收到 ended 并被关闭，发送端也被关闭
  sender.sendJson({ type: 'stop' })
  const ended = await viewer.waitJson('ended')
  eq(ended.json?.reason, 'stopped', '观众收到 ended(stopped)')
  const viewerClose = await viewer.waitClose()
  eq(viewerClose.code, 4000, '观众连接以 4000 关闭')
  const senderClose = await sender.waitClose()
  eq(senderClose.code, 4000, '发送端连接以 4000 关闭')

  const casts = await listCasts(alice)
  eq(casts.length, 0, '结束后列表为空')
  res = await alice(`/api/screen/casts/${castId}/frame`)
  eq(res.status, 404, '结束后 /frame 返回 404')
  const late = await connectWs(`/api/screen/watch?castId=${castId}`, alice.cookie())
  const lateClose = await late.waitClose(2000)
  eq(lateClose.code, 4404, '观看已结束的投屏被拒（4404）')
}

// 管理员结束别人的投屏 + 一人一路
console.log('\n【管理员结束 / 一人一路】')
{
  const aliceSender = await connectWs('/api/screen/cast?title=观众的屏幕', alice.cookie())
  assert(aliceSender.opened, '普通成员也可以发起投屏')
  const s = await aliceSender.waitJson('started')
  const aliceCastId = s.json?.castId
  assert(typeof aliceCastId === 'string', '拿到 castId')

  const dup = await connectWs('/api/screen/cast', alice.cookie())
  const dupClose = await dup.waitClose(2000)
  eq(dupClose.code, 4409, '同一用户第二路投屏被拒（4409）')

  const watcher = await connectWs(`/api/screen/watch?castId=${aliceCastId}`, creator.cookie())
  assert(watcher.opened, '其他用户可以观看普通成员的投屏')
  await watcher.waitJson('ready')

  const res = await creator(`/api/screen/casts/${aliceCastId}/stop`, 'POST', {})
  eq(res.status, 200, '管理员可以结束任意投屏（200）')
  eq(res.body?.ok, true, '返回 ok:true')

  const stopped = await aliceSender.waitJson('stopped')
  eq(stopped.json?.reason, 'stopped', '被管理员结束时发送端收到 stopped 通知')
  await aliceSender.waitClose()
  const ended = await watcher.waitJson('ended')
  eq(ended.json?.reason, 'stopped', '该投屏的观众收到 ended(stopped)')
  eq((await listCasts(creator)).length, 0, '列表清空')
}

// 管理员也不能结束不存在的投屏
{
  const res = await creator('/api/screen/casts/no-such-cast/stop', 'POST', {})
  eq(res.status, 404, '结束不存在的投屏返回 404')
}

// ---------------------------------------------------------------- 帧大小上限

console.log('\n【帧大小上限（ws maxPayload = 2MB）】')
{
  const aliceSender = await connectWs('/api/screen/cast?title=大帧测试', alice.cookie())
  assert(aliceSender.opened, '发起投屏（大帧测试）')
  await aliceSender.waitJson('started')
  const oversized = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(2 * 1024 * 1024 + 1024, 0x45)])
  aliceSender.sendFrame(oversized)
  const closed = await aliceSender.waitClose(5000)
  eq(closed.code, 1009, '超过 2MB 的帧导致连接被关闭（1009）')
  const cleared = await waitUntil(async () => (await listCasts(alice)).length === 0)
  assert(cleared, '异常断开后投屏被清理，列表清空')
}

// 同源 Origin 正常放行（用新连接验证）
{
  const originOk = await connectWs('/api/screen/cast?title=同源', creator.cookie(), { origin: BASE })
  assert(originOk.opened, '同源 Origin 允许发起投屏')
  await originOk.waitJson('started')
  originOk.close()
  await waitUntil(async () => (await listCasts(alice)).length === 0)
}

// ---------------------------------------------------------------- 汇总

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
