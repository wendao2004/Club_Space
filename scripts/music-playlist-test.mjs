/**
 * 听歌房歌单的 HTTP 层测试。
 *
 * 四条命脉：
 *   ① 歌单持久化与去重：搜到的在线曲目（bi:BV...）和文件区音频都能收藏进歌单，
 *      同一首重复加入不会出现第二条；
 *   ② 权限边界：任何登录成员可建歌单、可往歌单里加歌（成员共建）；
 *      改名/删除仅创建者或管理员；移出只能是自己加的歌（创建者/管理员例外）；
 *   ③ 播放全部：需要先加入听歌房；按收录顺序整单入队，失效文件跳过并如实计数；
 *   ④ 歌单与队列相互独立：加歌/改名/删除歌单不动正在播放的队列。
 *
 * 用法：node scripts/music-playlist-test.mjs（run-all-tests.mjs 会起干净服务端）
 */

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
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

function makeClient() {
  let cookie = ''
  const request = async function request(path, method = 'GET', body, rawBody, extraHeaders = null) {
    const headers = { ...(extraHeaders ?? {}) }
    if (body !== undefined || rawBody !== undefined) headers['content-type'] = 'application/json'
    if (rawBody !== undefined) headers['content-type'] = 'application/octet-stream'
    if (cookie) headers.cookie = cookie
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
    })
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
  return request
}

function wavBytes() {
  const sampleCount = 8
  const dataSize = sampleCount * 2
  const buf = new ArrayBuffer(44 + dataSize)
  const v = new DataView(buf)
  const w = (off, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i))
  }
  w(0, 'RIFF')
  v.setUint32(4, 36 + dataSize, true)
  w(8, 'WAVE')
  w(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, 8000, true)
  v.setUint32(28, 16000, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  w(36, 'data')
  v.setUint32(40, dataSize, true)
  return new Uint8Array(buf)
}

async function uploadFile(client, name, bytes, space = 'shared') {
  const sha = await crypto.subtle.digest('SHA-256', bytes).then((h) =>
    [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join(''),
  )
  const init = await client('/api/uploads', 'POST', {
    name,
    size: bytes.byteLength,
    sha256: sha,
    space,
  })
  if (init.status !== 200) throw new Error(`上传会话失败：${init.status} ${JSON.stringify(init.body)}`)
  if (init.body.instant === true) return init.body.nodeId
  const res = await client(`/api/uploads/${init.body.uploadId}/chunk?offset=0`, 'PUT', undefined, bytes)
  if (res.status !== 200) throw new Error(`上传分片失败：${res.status}`)
  const done = await client(`/api/uploads/${init.body.uploadId}/complete`, 'POST')
  if (done.status !== 200) throw new Error(`完成上传失败：${done.status}`)
  return done.body.nodeId
}

// ---------------------------------------------------------------- 准备

console.log('【准备】')

const anon = makeClient()
const creator = makeClient()
{
  let res = await creator('/api/auth/register', 'POST', {
    username: `plown${SUFFIX}`,
    displayName: '歌单房主',
    password: 'playlist-pass-2026',
  })
  if (res.status !== 200) {
    res = await creator('/api/auth/login', 'POST', { username: `plown${SUFFIX}`, password: 'playlist-pass-2026' })
  }
  assert(res.status === 200, '账号就绪：房主（管理员）', `status=${res.status}`)
}

async function makeMember(username, display) {
  const client = makeClient()
  const inv = await creator('/api/admin/invites', 'POST', {
    role: 'member',
    maxUses: 1,
    expiresInDays: 1,
    note: 'playlist 测试',
  })
  let res = await client('/api/auth/register', 'POST', {
    username,
    displayName: display,
    password: 'playlist-pass-2026',
    inviteCode: inv.body?.code,
  })
  if (res.status !== 200) {
    res = await client('/api/auth/login', 'POST', { username, password: 'playlist-pass-2026' })
  }
  assert(res.status === 200, `账号就绪：${display}`, `status=${res.status}`)
  return client
}

const alice = await makeMember(`plalice${SUFFIX}`, '小爱')
const bob = await makeMember(`plbob${SUFFIX}`, '小波')

const songA = await uploadFile(creator, '晴天.wav', wavBytes())
const songB = await uploadFile(creator, '夜曲.wav', wavBytes())
const notAudio = await uploadFile(creator, '不是歌.txt', new TextEncoder().encode('hello'))
const alicePrivate = await uploadFile(alice, '小爱的私藏.wav', wavBytes(), 'private')

// ---------------------------------------------------------------- 未登录 / 基础校验

console.log('\n【歌单基础】')

{
  let res = await anon('/api/music/playlists')
  eq(res.status, 401, '未登录不能看歌单列表（401）')
  res = await anon('/api/music/playlists', 'POST', { name: 'x' })
  eq(res.status, 401, '未登录不能建歌单（401）')

  res = await creator('/api/music/playlists')
  eq(res.status, 200, '登录后可以看歌单列表')
  eq(res.body.playlists, [], '初始歌单列表为空')

  res = await creator('/api/music/playlists', 'POST', { name: '   ' })
  eq(res.status, 400, '空歌单名被拒（400）')
  res = await creator('/api/music/playlists', 'POST', { name: 'x'.repeat(61) })
  eq(res.status, 400, '超长歌单名被拒（400）')
  res = await creator('/api/music/playlists', 'POST', { name: '歌' })
  assert(res.status === 200, '可以建单字歌单', `status=${res.status}`)
  if (res.status === 200) await creator(`/api/music/playlists/${res.body.playlist.id}`, 'DELETE')

  const created = await creator('/api/music/playlists', 'POST', {
    name: '通勤歌单',
    description: '地铁上听的',
  })
  eq(created.status, 200, '创建歌单')
  const pl = created.body.playlist
  eq(pl.name, '通勤歌单', '歌单名正确')
  eq(pl.description, '地铁上听的', '简介正确')
  eq(pl.itemCount, 0, '新歌单 0 首')
  eq(pl.items, [], '新歌单条目为空')
  eq(pl.creatorName, '歌单房主', '带创建者显示名')

  res = await creator('/api/music/playlists')
  eq(res.body.playlists.length, 1, '列表里出现新歌单')
  eq(res.body.playlists[0].itemCount, 0, '列表带条目计数')

  res = await alice(`/api/music/playlists/${pl.id}`, 'PATCH', { name: '小爱改的' })
  eq(res.status, 403, '非创建者不能改名（403）')
  res = await alice(`/api/music/playlists/${pl.id}`, 'DELETE')
  eq(res.status, 403, '非创建者不能删歌单（403）')
  res = await creator(`/api/music/playlists/${pl.id}`, 'PATCH', { name: '通勤精选', description: '改过的简介' })
  eq(res.status, 200, '创建者可以改名')
  eq(res.body.playlist.name, '通勤精选', '改名生效')
  eq(res.body.playlist.description, '改过的简介', '简介更新生效')
  res = await creator(`/api/music/playlists/${pl.id}`, 'PATCH', { name: '通勤歌单', description: '地铁上听的' })
  eq(res.status, 200, '改回原名')
}

// ---------------------------------------------------------------- 加歌

console.log('\n【加歌：在线与文件】')

let playlistId = ''
{
  const list = (await creator('/api/music/playlists')).body.playlists
  playlistId = list[0].id

  let res = await anon(`/api/music/playlists/${playlistId}/items`, 'POST', {
    onlineId: 'bi:BV1xx411c7mD',
    title: '晴天',
  })
  eq(res.status, 401, '未登录不能往歌单加歌（401）')

  res = await alice(`/api/music/playlists/${playlistId}/items`, 'POST', {
    onlineId: 'http://evil.example/steal',
    title: '坏东西',
  })
  eq(res.status, 400, '非法在线曲目 ID 被拒（400）')
  res = await alice(`/api/music/playlists/${playlistId}/items`, 'POST', {
    onlineId: 'bi:BV1xx411c7mD',
    title: '  ',
  })
  eq(res.status, 400, '在线曲目缺歌名被拒（400）')

  res = await alice(`/api/music/playlists/${playlistId}/items`, 'POST', {
    onlineId: 'bi:BV1xx411c7mD',
    title: '晴天 - 周杰伦',
    artist: 'UP主',
    album: '测试专辑',
    durationMs: 269000,
  })
  eq(res.status, 200, '成员可以把在线曲目加入歌单（共建）')
  eq(res.body.added, true, 'added=true')
  let item = res.body.playlist.items[0]
  eq(item.source, 'online', '条目 source=online')
  eq(item.nodeId, 'bi:BV1xx411c7mD', '条目 nodeId 是 bi:BV... 引用符')
  eq(item.title, '晴天 - 周杰伦', '保存标题快照')
  eq(item.artist, 'UP主', '保存 UP 主')
  eq(item.album, '测试专辑', '保存专辑')
  eq(item.durationMs, 269000, '保存时长')
  eq(item.addedByName, '小爱', '记录加歌人')
  eq(res.body.playlist.itemCount, 1, 'itemCount=1')

  res = await alice(`/api/music/playlists/${playlistId}/items`, 'POST', {
    onlineId: 'bi:BV1xx411c7mD',
    title: '晴天 - 周杰伦',
  })
  eq(res.status, 200, '重复加入不报错')
  eq(res.body.added, false, '重复加入 added=false')
  eq(res.body.playlist.items.length, 1, '重复加入不会出现第二条')

  res = await alice(`/api/music/playlists/${playlistId}/items`, 'POST', {
    onlineId: 'bi:BV1xx411c7mE',
    title: '合法 BV 号测试',
  })
  eq(res.status, 200, '另一个合法 BV 号可加入')

  res = await alice(`/api/music/playlists/${playlistId}/items`, 'POST', { nodeId: songA })
  eq(res.status, 200, '文件区音频可以加入歌单')
  eq(res.body.added, true, '文件条目 added=true')
  const fileItem = res.body.playlist.items.find((i) => i.source === 'file')
  eq(fileItem?.nodeId, songA, '文件条目 nodeId = nodes.id')
  assert((fileItem?.title ?? '').includes('晴天'), '文件条目用节点名作标题', String(fileItem?.title))

  res = await alice(`/api/music/playlists/${playlistId}/items`, 'POST', { nodeId: notAudio })
  eq(res.status, 400, '非音频文件不能加入歌单（400）')
  res = await bob(`/api/music/playlists/${playlistId}/items`, 'POST', { nodeId: alicePrivate })
  eq(res.status, 403, '不能把别人私有的音频加入歌单（403）')
  res = await alice(`/api/music/playlists/${playlistId}/items`, 'POST', { nodeId: alicePrivate })
  eq(res.status, 200, '自己的私有音频可以加入歌单')

  res = await bob(`/api/music/playlists/${playlistId}/items`, 'POST', {
    onlineId: 'bi:BV1yy411c7mD',
    title: '小波加的歌',
  })
  eq(res.status, 200, '其他成员也能往共享歌单加歌（共建）')
  eq(res.body.playlist.itemCount, 5, '歌单共 5 首')
}

// ---------------------------------------------------------------- 移出权限

console.log('\n【移出歌单的权限】')

{
  let detail = (await creator(`/api/music/playlists/${playlistId}`)).body.playlist
  const aliceItem = detail.items.find((i) => i.title === '晴天 - 周杰伦')
  const bobItem = detail.items.find((i) => i.title === '小波加的歌')

  let res = await bob(`/api/music/playlists/${playlistId}/items/${aliceItem.id}`, 'DELETE')
  eq(res.status, 403, '普通成员不能移出别人加的歌（403）')

  res = await alice(`/api/music/playlists/${playlistId}/items/${aliceItem.id}`, 'DELETE')
  eq(res.status, 200, '加歌人可以移出自己加的歌')
  eq(res.body.playlist.items.some((i) => i.id === aliceItem.id), false, '移出后条目消失')

  res = await creator(`/api/music/playlists/${playlistId}/items/${bobItem.id}`, 'DELETE')
  eq(res.status, 200, '歌单创建者可以移出任何人加的歌')

  res = await creator(`/api/music/playlists/${playlistId}/items/nope`, 'DELETE')
  eq(res.status, 404, '移出不存在的条目（404）')
}

// ---------------------------------------------------------------- 播放全部

console.log('\n【播放全部：整套入队】')

{
  const pl = (await creator('/api/music/playlists', 'POST', { name: '播放测试' })).body.playlist
  // 顺序：在线 A → 文件 B → 即将删除的文件 → 在线 C
  await creator(`/api/music/playlists/${pl.id}/items`, 'POST', {
    onlineId: 'bi:BV1aa411c7mD',
    title: '第一首',
  })
  await creator(`/api/music/playlists/${pl.id}/items`, 'POST', { nodeId: songB })
  const gone = await uploadFile(creator, '待删除.wav', wavBytes())
  await creator(`/api/music/playlists/${pl.id}/items`, 'POST', { nodeId: gone })
  await creator(`/api/music/playlists/${pl.id}/items`, 'POST', {
    onlineId: 'bi:BV1bb411c7mD',
    title: '最后一首',
  })
  await creator(`/api/files/${gone}`, 'DELETE')

  // 小波还没加入听歌房
  let res = await bob(`/api/music/playlists/${pl.id}/queue`, 'POST', {})
  eq(res.status, 403, '未加入听歌房不能播放全部（403）')

  await creator('/api/music/join', 'POST', {})
  res = await creator(`/api/music/playlists/${pl.id}/queue`, 'POST', {})
  eq(res.status, 200, '成员可以播放整张歌单')
  eq(res.body.added, 3, '3 首有效曲目入队')
  eq(res.body.skipped, 1, '已删除的文件被跳过并计数')
  eq(res.body.room.nowPlaying?.name, '第一首', '队头立刻开播')
  eq(res.body.room.nowPlaying?.source, 'online', '在线曲目 source=online')
  eq(res.body.room.nowPlaying?.nodeId, 'bi:BV1aa411c7mD', '引用符正确')
  eq(res.body.room.queue.length, 2, '剩下两首在队列里')

  const names = res.body.room.queue.map((q) => (q.source === 'file' ? 'file:' + q.nodeId : q.name))
  eq(names[0], `file:${songB}`, '文件曲目按收录顺序排在第二')
  eq(names[1], '最后一首', '第三首仍在队尾（顺序保持）')

  // 空歌单播放全部
  const empty = (await creator('/api/music/playlists', 'POST', { name: '空歌单' })).body.playlist
  res = await creator(`/api/music/playlists/${empty.id}/queue`, 'POST', {})
  eq(res.status, 400, '空歌单播放全部被拒（400）')

  // 歌单操作不应影响正在播放的队列
  const before = (await creator('/api/music/room')).body
  await creator(`/api/music/playlists/${pl.id}`, 'PATCH', { name: '播放测试（改名）' })
  await creator(`/api/music/playlists/${pl.id}/items`, 'POST', {
    onlineId: 'bi:BV1cc411c7mD',
    title: '后加的',
  })
  const after = (await creator('/api/music/room')).body
  eq(after.nowPlaying?.nodeId, before.nowPlaying?.nodeId, '改歌单不动正在播的歌')
  eq(after.queue.length, before.queue.length, '改歌单不动队列')
}

// ---------------------------------------------------------------- 删除

console.log('\n【删除歌单】')

{
  let res = await bob(`/api/music/playlists/${playlistId}`, 'DELETE')
  eq(res.status, 403, '非创建者不能删歌单（403）')

  res = await creator(`/api/music/playlists/${playlistId}`, 'DELETE')
  eq(res.status, 200, '创建者可以删歌单')
  res = await creator(`/api/music/playlists/${playlistId}`)
  eq(res.status, 404, '删除后详情 404')
  const list = (await creator('/api/music/playlists')).body.playlists
  assert(!list.some((p) => p.id === playlistId), '删除后列表里不再出现')

  // 管理员（房主）可以删别人建歌单
  const alicePl = (await alice('/api/music/playlists', 'POST', { name: '小爱的歌单' })).body.playlist
  res = await creator(`/api/music/playlists/${alicePl.id}`, 'DELETE')
  eq(res.status, 200, '管理员可以删除成员建的歌单')
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
