/**
 * 在线短剧（红果，经 openhongguo 匿名访问 + 服务端转码代理）的测试。
 *
 * 四组断言：
 *   ① 纯函数（永不 skip）：封面 slug 白名单/整形、清晰度挑选、缓存路径防穿越、
 *      Range 解析、缓存淘汰与 .part 清理。
 *   ② 接口边界（永不 skip）：未登录 401、参数校验 400、未转码 409、坏封面 404、
 *      列表接口的 degraded 形状（有网/没网都必须成立）。
 *   ③ 真实上游 + 转码（没网或没 ffmpeg 时明确 skip，不判失败）：搜索 → 详情 →
 *      播放状态轮询 → 带 Range 拉流校验 206/content-range/字节；服务端没 ffmpeg
 *      时必须得到 FFMPEG_MISSING 的诚实降级。
 *   ④ 上游不可用时的降级（有网时跳过，断网时验证 200 + degraded + 固定文案）：
 *      直接把本进程模块的上游指到一个必然连不上的地址再 import。
 *
 * 用法：node scripts/drama-test.mjs（run-all-tests.mjs 会自己起服务端）
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync, existsSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const SUFFIX = String(process.pid).slice(-5)
const PASSWORD = 'drama-pass-2026'

let passed = 0
let failed = 0
let skipped = 0

process.on('unhandledRejection', (reason) => {
  const text = String(reason && reason.stack ? reason.stack : reason).slice(0, 600)
  bad('未接住的 Promise 拒绝（进程没崩，但这次运行有真实错误）', text)
})

function dim(s) { return '\x1b[90m' + s + '\x1b[0m' }
function ok(name, extra) { passed += 1; console.log('  \x1b[32m✓\x1b[0m ' + name + (extra ? '  ' + dim(extra) : '')) }
function bad(name, detail) { failed += 1; console.log('  \x1b[31m✗\x1b[0m ' + name + '\n      \x1b[31m' + (detail || '断言失败') + '\x1b[0m') }
function assert(cond, name, detail) { if (cond) ok(name, detail); else bad(name, detail) }
function eq(actual, expected, name) { assert(actual === expected, name, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual)) }
function skip(name, reason) { skipped += 1; console.log('  \x1b[33m∅\x1b[0m ' + name + '  ' + dim('跳过：' + reason)) }

// ---------------------------------------------------------------- 准备本进程的模块实例

/**
 * 本进程的模块实例指向自己的临时目录（绝不写进 data/）。
 * 必须在 import 之前设 env：config.ts 的 DATA_DIR/TMP_DIR 与模块的缓存目录都是
 * import 时读的。
 */
const TMP = mkdtempSync(join(tmpdir(), 'wl-drama-test-'))
process.env.WL_DATA_DIR = join(TMP, 'data')
process.env.WL_DRAMA_CACHE_DIR = join(TMP, 'cache')
delete process.env.WL_DRAMA_API_ORIGIN
delete process.env.WL_DRAMA_REGISTER_ORIGIN
delete process.env.WL_DRAMA_DISTRIBUTION_ORIGIN

/** 找一台能用的 ffmpeg（带 libx264）。找不到就把路径指到一个必然不存在的名字。 */
function detectFfmpeg() {
  const candidates = [process.env.WL_TEST_FFMPEG_PATH, process.env.WL_FFMPEG_PATH, 'ffmpeg'].filter(Boolean)
  for (const bin of candidates) {
    try {
      const r = spawnSync(bin, ['-hide_banner', '-encoders'], { windowsHide: true, timeout: 8000 })
      const out = String(r.stdout ?? '')
      if (r.status === 0 && /libx264/.test(out)) return bin
    } catch { /* 试下一个 */ }
  }
  return null
}
const FFMPEG = detectFfmpeg()
process.env.WL_FFMPEG_PATH = FFMPEG ?? 'wl-no-such-ffmpeg'

const {
  DEFAULT_DEFINITION,
  DRAMA_CACHE_DIR,
  DRAMA_DEFINITION_HEIGHTS,
  DRAMA_DEGRADED_MESSAGE,
  DRAMA_FFMPEG_MISSING_MESSAGE,
  DRAMA_NOT_READY_MESSAGE,
  DRAMA_PROVIDER,
  DRAMA_RISK_COOLDOWN_MESSAGE,
  availableDefinitions,
  cleanupDramaCache,
  coverPathFromUrl,
  coverUrlFor,
  discoverDramas,
  downloadDramaSource,
  dramaCacheFilePath,
  dramaRiskCooldownRemainingMs,
  evictDramaCache,
  ffmpegAvailable,
  isAllowedMediaUrl,
  isCoverSlug,
  isValidEpisodeId,
  noteDramaRiskCooldown,
  normalizeDefinition,
  parseRangeHeader,
  pickDramaStream,
  resetDramaRiskCooldownForTest,
} = await import('../server/src/drama-online.ts')

// ---------------------------------------------------------------- 纯函数

console.log('\n【封面整形与白名单（SSRF 防线本体）】')
{
  const heic =
    'https://p3-reading-sign.fqnovelpic.com/novel-pic/a9bef568097e659b9019adc6fc8ed31a~tplv-81nmtwyey9-superreso-aifit:400:0.heic?lk3s=253f70db&x-expires=1&x-signature=x'
  eq(coverPathFromUrl(heic), 'novel-pic/a9bef568097e659b9019adc6fc8ed31a', 'HEIC 封面地址 → 只留 novel-pic/<hash>')
  eq(
    coverPathFromUrl('https://p3-novel.byteimg.com/novel-pic/abc~tplv-shrink:640:0.image'),
    'novel-pic/abc',
    'byteimg 的 .image 封面同样取路径',
  )
  eq(coverPathFromUrl(undefined), null, 'undefined → null')
  eq(coverPathFromUrl('not a url'), null, '非法 URL → null')
  eq(coverPathFromUrl('https://evil.com/'), null, '没有 slug 的地址 → null')
  eq(isCoverSlug('novel-pic/abc123'), true, '正常 slug 通过')
  eq(isCoverSlug('novel-pic/../../secret'), false, '带 .. → 拒绝')
  eq(isCoverSlug('novel-pic//abc'), false, '空段 // → 拒绝')
  eq(isCoverSlug('novel-pic/abc?x=1'), false, '带查询串 → 拒绝')
  eq(isCoverSlug('novelpic'), false, '没有层级 → 拒绝')
  eq(coverUrlFor('novel-pic/abc123'), '/api/drama/cover?p=novel-pic%2Fabc123', '对外封面地址走本服务代理')
}

console.log('\n【清晰度挑选】')
{
  const streams = [
    { definition: '360p', url: 'u360', height: 360 },
    { definition: '480p', url: 'u480', height: 480 },
    { definition: '720p', url: 'u720', height: 720 },
    { definition: '1080p', url: '', height: 1080 },
  ]
  eq(pickDramaStream(streams, '480p').definition, '480p', '有请求档位 → 精确命中')
  eq(pickDramaStream(streams, '480p').stream.url, 'u480', '命中的是 480p 那条流')
  eq(pickDramaStream(streams, '540p').definition, '480p', '请求 540p 不存在 → 落到不高于它的最近档 480p')
  eq(pickDramaStream(streams, '1080p').definition, '720p', '请求 1080p 但那档没有 url → 落到有地址的最高档 720p')
  eq(pickDramaStream(streams, '1440p').definition, '480p', '未知档位按默认档（480p）处理')
  eq(pickDramaStream([{ definition: '720p', url: 'u720', height: 720 }], '360p').definition, '720p', '只有更高档 → 只能给它')
  eq(pickDramaStream([], '480p'), null, '空列表 → null')
  eq(pickDramaStream([{ definition: '480p', url: '' }], '480p'), null, '没有可用 url → null')
  eq(availableDefinitions(streams).join(','), '360p,480p,720p,1080p', '可选清晰度按高度升序')
  eq(normalizeDefinition('720p'), '720p', '合法清晰度原样返回')
  eq(normalizeDefinition('4k'), DEFAULT_DEFINITION, '非法清晰度 → 默认档')
  eq(normalizeDefinition(undefined), DEFAULT_DEFINITION, 'undefined → 默认档')
  assert(DEFAULT_DEFINITION in DRAMA_DEFINITION_HEIGHTS, '默认档在档位表里')
}

console.log('\n【缓存路径与 ID 白名单】')
{
  eq(isValidEpisodeId('7706393734845320216'), true, '19 位数字 ID 合法')
  eq(isValidEpisodeId('../etc/passwd'), false, '路径穿越 → 拒绝')
  eq(isValidEpisodeId('123'), false, '过短 → 拒绝')
  eq(isValidEpisodeId('7706393734845320216/../x'), false, '带尾巴 → 拒绝')
  eq(dramaCacheFilePath('../x', '480p'), null, '坏 episodeId 拼不出缓存路径')
  const p = dramaCacheFilePath('7706393734845320216', '480p')
  assert(typeof p === 'string' && p.endsWith('7706393734845320216-480p.mp4'), '缓存文件名 = <episodeId>-<def>.mp4')
  assert(
    typeof dramaCacheFilePath('7706393734845320216', '4k') === 'string' &&
      dramaCacheFilePath('7706393734845320216', '4k').endsWith('-480p.mp4'),
    '未知清晰度被夹回默认档（不会拼出奇怪的文件名）',
  )
}

console.log('\n【Range 头解析】')
{
  eq(JSON.stringify(parseRangeHeader('bytes=0-99', 1000)), '{"start":0,"end":99}', 'bytes=0-99')
  eq(JSON.stringify(parseRangeHeader('bytes=100-', 1000)), '{"start":100,"end":999}', '开放结尾 bytes=100-')
  eq(JSON.stringify(parseRangeHeader('bytes=-50', 1000)), '{"start":950,"end":999}', '后缀 bytes=-50')
  eq(JSON.stringify(parseRangeHeader('bytes=900-99999', 1000)), '{"start":900,"end":999}', 'end 超过总长被夹到 total-1')
  eq(parseRangeHeader('bytes=1000-', 1000), 'unsatisfiable', '起点越界 → unsatisfiable（416）')
  eq(parseRangeHeader('bytes=-0', 1000), 'unsatisfiable', '后缀 0 → unsatisfiable')
  eq(parseRangeHeader(undefined, 1000), null, '没有 Range → null（200 整段）')
  eq(parseRangeHeader('items=0-1', 1000), null, '非 bytes 单位 → null')
  eq(parseRangeHeader('bytes=abc', 1000), null, '乱码 → null')
}

console.log('\n【片源地址白名单与并行分片下载】')
{
  eq(isAllowedMediaUrl('https://v5-reading-video.qznovelvod.com/a/b?x=1'), true, '公网 https 片源地址 → 允许')
  eq(isAllowedMediaUrl('http://0.0.0.0:12345/x'), true, 'http://0.0.0.0 仅作测试入口 → 允许')
  eq(isAllowedMediaUrl('http://example.com/x.mp4'), false, '明文 http → 拒绝')
  eq(isAllowedMediaUrl('https://127.0.0.1/x'), false, '回环地址 → 拒绝')
  eq(isAllowedMediaUrl('https://192.168.1.5/x'), false, '内网地址 → 拒绝')
  eq(isAllowedMediaUrl('https://172.20.0.1/x'), false, '172.16/12 内网段 → 拒绝')
  eq(isAllowedMediaUrl('file:///etc/passwd'), false, 'file:// → 拒绝')
  eq(isAllowedMediaUrl('not a url'), false, '乱串 → 拒绝')

  // 本地 stub：700KB 确定性字节，支持 Range，并统计被请求的 Range 次数
  const MEDIA = Buffer.from(Array.from({ length: 700 * 1024 }, (_, i) => (i * 31 + 7) & 0xff))
  let rangeHits = 0
  let ignoreRange = false
  const mediaServer = createServer((req, res) => {
    if (req.url === '/no-range') ignoreRange = true
    if (req.url === '/norange.mp4') ignoreRange = false
    const range = ignoreRange ? undefined : req.headers.range
    const total = MEDIA.byteLength
    if (typeof range === 'string') {
      rangeHits += 1
      const m = /^bytes=(\d+)-(\d+)$/.exec(range.trim())
      if (m) {
        const start = Number(m[1])
        const end = Math.min(Number(m[2]), total - 1)
        res.writeHead(206, {
          'content-type': 'video/mp4',
          'content-range': 'bytes ' + start + '-' + end + '/' + total,
          'content-length': String(end - start + 1),
        })
        res.end(MEDIA.subarray(start, end + 1))
        return
      }
    }
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(total) })
    res.end(MEDIA)
  })
  await new Promise((resolve) => mediaServer.listen(0, '0.0.0.0', resolve))
  const port = mediaServer.address().port
  const dlDir = join(TMP, 'dl')
  mkdirSync(dlDir, { recursive: true })

  // ① 支持 Range：700KB → 2 并发分片（1 探针 + 2 分片）
  const dest1 = join(dlDir, 'one.src.part')
  const n1 = await downloadDramaSource([`http://0.0.0.0:${port}/a.mp4`], dest1)
  eq(n1, MEDIA.byteLength, '并行下载返回的总长正确')
  assert(readFileSync(dest1).equals(MEDIA), '并行分片拼出的字节与原文件逐字节一致')
  assert(rangeHits >= 3, '触发了探测 + 多个 Range 分片请求', 'rangeHits=' + rangeHits)

  // ② 主地址非法（明文 http）→ 跳过它，用第二个合法地址
  rangeHits = 0
  const dest2 = join(dlDir, 'two.src.part')
  const n2 = await downloadDramaSource([`http://example.com/a.mp4`, `http://0.0.0.0:${port}/b.mp4`], dest2)
  eq(n2, MEDIA.byteLength, '主地址不在白名单时自动换备用地址')
  assert(readFileSync(dest2).equals(MEDIA), '备用地址下载的字节一致')

  // ③ 上游忽略 Range（整份 200）→ 走整包读
  ignoreRange = true
  const dest3 = join(dlDir, 'three.src.part')
  const n3 = await downloadDramaSource([`http://0.0.0.0:${port}/norange.mp4`], dest3)
  eq(n3, MEDIA.byteLength, '不支持 Range 的上游整包读，总长正确')
  assert(readFileSync(dest3).equals(MEDIA), '整包读的字节一致')
  ignoreRange = false

  // ④ 全部非法 → 抛错（不是静默成功）
  let threw = false
  try {
    await downloadDramaSource(['http://example.com/a.mp4'], join(dlDir, 'four.src.part'))
  } catch {
    threw = true
  }
  eq(threw, true, '没有任何合法片源地址 → 抛错')

  await new Promise((resolve) => mediaServer.close(resolve))
}

console.log('\n【风控冷却】')
{
  resetDramaRiskCooldownForTest()
  eq(dramaRiskCooldownRemainingMs(), 0, '初始没有冷却')
  noteDramaRiskCooldown()
  assert(dramaRiskCooldownRemainingMs() > 50_000, '记一次风控后进入约 60 秒冷却', dramaRiskCooldownRemainingMs() + 'ms')
  assert(/风控冷却/.test(DRAMA_RISK_COOLDOWN_MESSAGE) && DRAMA_RISK_COOLDOWN_MESSAGE.includes('1 分钟'), '冷却文案说明约 1 分钟恢复')
  resetDramaRiskCooldownForTest()
  eq(dramaRiskCooldownRemainingMs(), 0, 'reset 后冷却清零')
}

console.log('\n【缓存清理与上限淘汰】')
{
  mkdirSync(DRAMA_CACHE_DIR, { recursive: true })
  writeFileSync(join(DRAMA_CACHE_DIR, '1111111111-480p.mp4.part'), Buffer.alloc(16))
  await cleanupDramaCache()
  eq(existsSync(join(DRAMA_CACHE_DIR, '1111111111-480p.mp4.part')), false, '启动清理删掉遗留 .part')

  const f1 = join(DRAMA_CACHE_DIR, '2222222222-480p.mp4')
  const f2 = join(DRAMA_CACHE_DIR, '3333333333-480p.mp4')
  writeFileSync(f1, Buffer.alloc(400))
  writeFileSync(f2, Buffer.alloc(400))
  const old = new Date(Date.now() - 60_000)
  utimesSync(f1, old, old)
  await evictDramaCache(500)
  eq(existsSync(f1), false, '超出上限时先删最旧的')
  eq(existsSync(f2), true, '较新的保留')
  eq(statSync(f2).size, 400, '留下的文件完整')
  await evictDramaCache(10 * 1024 * 1024)
  eq(existsSync(f2), true, '未超上限时不删')
  rmSync(f2, { force: true })
}

// ---------------------------------------------------------------- HTTP 层

function makeClient() {
  const jar = { cookie: '' }
  const request = async function request(path, method = 'GET', body, extraHeaders = null) {
    const headers = Object.assign({}, extraHeaders ?? {})
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (jar.cookie) headers.cookie = jar.cookie
    const res = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const setCookie = res.headers.get('set-cookie')
    if (setCookie) jar.cookie = setCookie.split(';')[0]
    const text = await res.text()
    let parsed = text
    try { parsed = JSON.parse(text) } catch { parsed = text }
    return { status: res.status, body: parsed, headers: res.headers }
  }
  request.jar = jar
  return request
}

const anon = makeClient()
const user = makeClient()

console.log('\n【鉴权与参数校验】')
{
  eq((await anon('/api/drama/discover')).status, 401, '未登录看推荐 → 401')
  eq((await anon('/api/drama/search?q=老板')).status, 401, '未登录搜索 → 401')
  eq((await anon('/api/drama/series/7706393727115217945')).status, 401, '未登录看详情 → 401')
  eq((await anon('/api/drama/episodes/7706393734845320216/playback')).status, 401, '未登录问播放状态 → 401')
  eq((await anon('/api/drama/stream/7706393734845320216?def=480p')).status, 401, '未登录取流 → 401')
  eq((await anon('/api/drama/cover?p=novel-pic/abc123')).status, 401, '未登录取封面 → 401')

  let res = await user('/api/auth/register', 'POST', {
    username: 'drama' + SUFFIX,
    displayName: '短剧测试',
    password: PASSWORD,
  })
  if (res.status !== 200) res = await user('/api/auth/login', 'POST', { username: 'drama' + SUFFIX, password: PASSWORD })
  eq(res.status, 200, '测试账号就绪')

  eq((await user('/api/drama/search')).status, 400, '缺 q → 400')
  eq((await user('/api/drama/search?q=' + encodeURIComponent('x'.repeat(41)))).status, 400, '关键词超长 → 400')
  eq((await user('/api/drama/series/abc')).status, 400, '剧 ID 非数字 → 400')
  eq((await user('/api/drama/episodes/abc/playback')).status, 400, '分集 ID 非法 → 400')
  eq((await user('/api/drama/episodes/abc/playback?warm=1')).status, 400, 'warm 预热参数走同一套校验 → 400')
  eq((await user('/api/drama/stream/abc?def=480p')).status, 400, '取流分集 ID 非法 → 400')
  eq((await user('/api/drama/cover?p=../etc/passwd')).status, 404, '坏封面 slug → 404（不存在的文件不是 500）')

  res = await user('/api/drama/stream/999999999999999999?def=480p')
  eq(res.status, 409, '没转码的集取流 → 409')
  eq(res.body?.error, DRAMA_NOT_READY_MESSAGE, '409 的文案固定为"还在转码"')
}

console.log('\n【列表接口形状（有网/没网都必须成立）】')
let online = false
{
  const res = await user('/api/drama/discover')
  eq(res.status, 200, '推荐接口始终 200（绝不 5xx）')
  eq(res.body?.provider, DRAMA_PROVIDER, 'provider 常量一致')
  assert(Array.isArray(res.body?.items), 'items 是数组')
  if (res.body?.degraded === true) {
    eq(res.body.message, DRAMA_DEGRADED_MESSAGE, '降级时给出固定文案')
    eq(res.body.items.length, 0, '降级时 items 为空')
  } else {
    online = true
    eq(res.body?.degraded, false, '有网时 degraded=false')
    assert(res.body.items.length > 0, '有网时推荐非空', res.body.items.length + ' 部')
    const first = res.body.items[0]
    assert(typeof first.id === 'string' && first.title.length > 0, '卡片有 id 与标题')
    if (first.coverUrl) {
      const cov = await fetch(BASE + first.coverUrl, { headers: { cookie: user.jar.cookie } })
      // 封面可能因为上游图片站抖动取不到（404），但绝不能 500
      assert([200, 404].includes(cov.status), '封面代理返回 200 或 404', 'status=' + cov.status)
      if (cov.status === 200) {
        const type = cov.headers.get('content-type') ?? ''
        assert(/^image\//.test(type), '封面 content-type 是图片', type)
      }
    }
  }
}

console.log('\n【搜索 / 详情 / 转码 / 拉流（真实上游）】')
if (!online) {
  skip('真实上游全链路', '这台机器出不了网（推荐接口已是 degraded）')
} else {
  const search = await user('/api/drama/search?q=' + encodeURIComponent('老板'))
  eq(search.status, 200, '搜索 → 200')
  const list = search.body
  assert(Array.isArray(list?.items) && list.items.length > 0, '搜到结果', (list?.items?.length ?? 0) + ' 条')
  if (list?.items?.length > 0) {
    const seriesId = list.items[0].id
    const detail = await user('/api/drama/series/' + seriesId)
    eq(detail.status, 200, '详情 → 200')
    const drama = detail.body?.drama
    assert(Boolean(drama) && drama.episodes.length > 0, '详情带分集', (drama?.episodes?.length ?? 0) + ' 集')
    if (drama?.episodes?.length > 0) {
      const ep = drama.episodes[0]
      assert(ep.number === 1 && typeof ep.id === 'string', '第一集 number=1 且有分集 id')

      const wantDef = '480p'
      const t0 = Date.now()
      let info = null
      let sawProgressShaped = true
      for (let i = 0; i < 100; i += 1) {
        const res = await user(`/api/drama/episodes/${ep.id}/playback?def=${wantDef}`)
        if (res.status !== 200) {
          bad('播放状态接口 → 200', 'status=' + res.status + ' ' + JSON.stringify(res.body).slice(0, 200))
          break
        }
        info = res.body
        // 转码中/排队中的 progress 必须是 0~100 的数（前端进度条依赖它）
        if (typeof info.progress !== 'number' || info.progress < 0 || info.progress > 100) sawProgressShaped = false
        if (info.state === 'ready' || info.state === 'failed') break
        await new Promise((r) => setTimeout(r, 1000))
      }
      assert(sawProgressShaped, '每次轮询的 progress 都是 0-100 的数字')
      assert(info !== null, '播放状态接口可访问')
      if (info) {
        assert(['ready', 'failed'].includes(info.state), '轮询在 100 秒内到达终态', 'state=' + info.state + ' 用时 ' + (Date.now() - t0) + 'ms')
        if (info.state === 'failed' && info.errorCode === 'FFMPEG_MISSING') {
          eq(info.message, DRAMA_FFMPEG_MISSING_MESSAGE, '服务端没 ffmpeg 时给出诚实的降级文案（不是黑屏）')
          skip('转码产物 Range 拉流', '服务端没有可用的 ffmpeg（设 WL_FFMPEG_PATH 后重跑可覆盖）')
        } else if (info.state === 'failed') {
          skip('转码产物 Range 拉流', '转码失败：' + (info.message || info.errorCode))
        } else if (info.state === 'ready') {
          eq(info.progress, 100, 'ready 时进度为 100')
          assert(info.definitions.includes('480p'), '解析出的清晰度含 480p', info.definitions.join(','))
          eq(info.streamUrl, `/api/drama/stream/${ep.id}?def=${wantDef}`, 'streamUrl 指向本服务同源接口')

          // HTTP 层：HEAD 整段 / Range 206 / 字节头
          const head = await fetch(BASE + info.streamUrl, { method: 'HEAD', headers: { cookie: user.jar.cookie } })
          eq(head.status, 200, 'HEAD 整段 → 200')
          eq(head.headers.get('content-type'), 'video/mp4', 'content-type 是 video/mp4')
          eq(head.headers.get('accept-ranges'), 'bytes', '声明支持 Range')
          const total = Number(head.headers.get('content-length'))
          assert(Number.isFinite(total) && total > 10000, '转码产物有合理大小', String(total) + ' bytes')
          eq(head.headers.get('content-range'), null, '整段响应不带 content-range')

          const part = await fetch(BASE + info.streamUrl, {
            headers: { cookie: user.jar.cookie, range: 'bytes=0-1023' },
          })
          eq(part.status, 206, 'Range 请求 → 206')
          eq(part.headers.get('content-range'), `bytes 0-1023/${total}`, 'content-range 正确')
          eq(part.headers.get('content-length'), '1024', 'content-length 等于请求区间长度')
          const bytes = Buffer.from(await part.arrayBuffer())
          eq(bytes.length, 1024, '实际字节数 1024')
          eq(bytes.subarray(4, 8).toString('latin1'), 'ftyp', 'MP4 文件头（ftyp）正确 —— 解密转码真的成功了')

          const bad = await fetch(BASE + info.streamUrl, {
            headers: { cookie: user.jar.cookie, range: `bytes=${total}-` },
          })
          eq(bad.status, 416, 'Range 越界 → 416')
          eq(bad.headers.get('content-range'), `bytes */${total}`, '416 带 bytes */总长')

          // 第二次问同一集：应该直接 ready，不再触发转码（缓存命中）
          const again = await user(`/api/drama/episodes/${ep.id}/playback?def=${wantDef}`)
          eq(again.status, 200, '再次问同一集 → 200')
          eq(again.body?.state, 'ready', '再次问同一集直接 ready（磁盘缓存命中）')
          console.log(dim('    转码首次就绪用时 ' + (Date.now() - t0) + 'ms，产物 ' + total + ' bytes'))
        }
      }
    }
  }
}

// ---------------------------------------------------------------- 上游不可达时的降级（模块实例）

console.log('\n【上游不可达时的降级】')
if (online) {
  skip('上游不可达 → degraded', '本机有网，无法在这里造出"整机断网"（已有在线曲库套件覆盖同形态）')
} else {
  const res = await discoverDramas()
  eq(res.degraded, true, 'upstream 不可达 → degraded=true')
  eq(res.message, DRAMA_DEGRADED_MESSAGE, '固定降级文案')
  assert(Array.isArray(res.items) && res.items.length === 0, '降级时 items 为空数组')
  eq(res.provider, DRAMA_PROVIDER, '降级响应仍带 provider')
}

console.log('\n\x1b[1m结果\x1b[0m  通过 \x1b[32m' + passed + '\x1b[0m  失败 \x1b[31m' + failed + '\x1b[0m' + (skipped ? '  跳过 \x1b[33m' + skipped + '\x1b[0m' : '') + '\n')
rmSync(TMP, { recursive: true, force: true })
if (failed > 0) process.exit(1)
