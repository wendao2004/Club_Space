/**
 * 狼人杀电脑玩家（bot）测试。
 *
 * 分两层：
 *
 *  1. **决策纯函数**（直接 import werewolf-bot.ts，无需数据库）：
 *     狼不刀队友、预言家不重复验、女巫第一夜救人后续不用毒、猎人跟着票型开枪、
 *     **好人 bot 的决策不依赖别人的身份**（隐藏信息红线的机器化断言）。
 *
 *  2. **房间层**（动态 import werewolf-rooms.ts，需要临时 SQLite）：
 *     补电脑玩家、坐满即开局、权限与状态码、bot 座位在 view 里的样子，
 *     以及"一屋子电脑玩家能自己从开局跑到分出胜负"。
 *
 * 用法：node scripts/werewolf-bot-test.mjs
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  advance,
  applyHunterShot,
  applySeerCheck,
  applyWolfKill,
  createWaitingState,
  legalActions,
  startGame,
} from '../server/src/games/werewolf.ts'
import { chooseBotAction, isBotUserId, newBotUserId, runBotTurns } from '../server/src/games/werewolf-bot.ts'

// 让 DB 层用一个临时目录，绝不碰仓库里的 data/。
// 必须在**动态** import werewolf-rooms.ts（它会 import config.ts 读取这些环境变量）之前设置。
const TMP = mkdtempSync(join(tmpdir(), 'wl-werewolf-bot-test-'))
process.env.WL_DATA_DIR = TMP
process.env.WL_DB_PATH = join(TMP, 'bot.sqlite')
process.env.WL_SESSION_SECRET = 'werewolf-bot-test-secret-0123456789abcd'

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

function eq(actual, expected, name) {
  assert(actual === expected, name, `期望 ${expected}，实际 ${actual}`)
}

function arrEq(actual, expected, name) {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    name,
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`,
  )
}

function throws(fn, name, expectStatus) {
  try {
    fn()
  } catch (err) {
    if (expectStatus !== undefined && err.status !== expectStatus) {
      bad(name, `抛了错但状态码是 ${err.status}，期望 ${expectStatus}：${err.message}`)
      return
    }
    ok(name)
    return
  }
  bad(name, '本该抛错，但没有')
}

/** 9 人标准板：0/1/2 狼，3 预言家，4 女巫，5 猎人，6/7/8 村民（与 werewolf-test.mjs 一致）。 */
const ROLES9 = ['wolf', 'wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager', 'villager']

/**
 * 造一个"全员电脑玩家"的已开局 state。
 *
 * 走的是真实的 createWaitingState + startGame，再覆盖身份，避免手搓 night 结构
 * 造出引擎根本不接受的状态（否则测试通过也证明不了什么）。
 */
function makeBotState(roles, roomId = 'room-test') {
  const players = roles.map(() => newBotUserId(roomId))
  const state = createWaitingState(players, players.length)
  startGame(state, 0, () => 0)
  state.roles = [...roles]
  state.alive = roles.map(() => true)
  state.phase = 'night'
  state.day = 1
  state.deadline = 1e9
  state.night.step = 'wolf'
  state.night.wolfVotes = {}
  return state
}

/** 推进到下一个夜晚子步骤（只改引擎允许改的字段）。 */
function resetNight(state, step, day) {
  state.phase = 'night'
  state.day = day
  state.deadline = 1e9
  state.night.step = step
  state.night.seerActed = false
  state.night.witchActed = false
  state.night.witchHeal = false
  state.night.witchPoison = null
  state.night.wolfVotes = {}
}

async function main() {
  console.log('\n\x1b[1m狼人杀电脑玩家测试\x1b[0m\n')

  // ==========================================================================
  console.log('【bot 身份判定】')
  eq(isBotUserId('bot:room-1:abcd1234'), true, 'bot: 前缀的 id 被认成电脑玩家')
  eq(isBotUserId('wtest_u0'), false, '普通用户 id 不是电脑玩家')
  eq(isBotUserId(''), false, '空 id 不是电脑玩家')
  const botA = newBotUserId('room-1')
  const botB = newBotUserId('room-1')
  eq(isBotUserId(botA), true, 'newBotUserId 造出来的 id 自带 bot 前缀')
  assert(botA !== botB, '同一个房间的两个 bot 座位 id 不同', botA)

  // ==========================================================================
  console.log('\n【狼 bot 绝不刀队友】')
  {
    const state = makeBotState(ROLES9)
    const wolfSeats = [0, 1, 2]
    for (const seat of wolfSeats) {
      const action = chooseBotAction(state, seat)
      assert(action && action.kind === 'kill', `狼 ${seat} 号决定刀人`, JSON.stringify(action))
      assert(
        action && state.roles[action.target] !== 'wolf',
        `狼 ${seat} 号没刀队友（目标 ${action?.target}）`,
      )
      // 走引擎写票：这里断言的是 night.wolfVotes 这一层，不只是函数返回值
      if (action && action.kind === 'kill') applyWolfKill(state, seat, action.target)
    }
    const voteTargets = Object.values(state.night.wolfVotes)
    eq(voteTargets.length, 3, '三只狼都投了刀人票')
    assert(
      voteTargets.every((target) => state.roles[target] !== 'wolf'),
      'night.wolfVotes 里没有一个目标是狼',
      JSON.stringify(state.night.wolfVotes),
    )
    arrEq(voteTargets, [3, 3, 3], '三只狼一致刀了最小的好人座位（3 号预言家）')
  }

  // ==========================================================================
  console.log('\n【狼 bot 避开上一夜被救的人】')
  {
    const state = makeBotState(ROLES9)
    // 3 号是最小的好人座位，本来会被刀；把他标成"昨夜被救"，狼就该换人。
    state.lastNight = { victim: 3, saved: true, poisoned: null }
    const action = chooseBotAction(state, 0)
    eq(action?.target, 4, '救过的人排到最后，改刀下一位好人')
  }

  // ==========================================================================
  console.log('\n【预言家 bot 不重复验人】')
  {
    const state = makeBotState(ROLES9)
    const seerSeat = 3
    const seen = []
    for (let day = 1; day <= 3; day += 1) {
      resetNight(state, 'seer', day)
      const action = chooseBotAction(state, seerSeat)
      assert(action && action.kind === 'check', `第 ${day} 夜预言家决定验人`, JSON.stringify(action))
      seen.push(action.target)
      applySeerCheck(state, seerSeat, action.target)
    }
    eq(new Set(seen).size, 3, '连跑三夜查了 3 个不同的人')
    arrEq(seen, [0, 1, 2], '从没查过的人里挑座位最小的')
  }

  // ==========================================================================
  console.log('\n【女巫 bot：第一夜救，之后不用毒】')
  {
    const state = makeBotState(ROLES9)
    const witchSeat = 4
    resetNight(state, 'witch', 1)
    state.night.victim = 6
    const first = chooseBotAction(state, witchSeat)
    eq(first?.kind, 'witch', '第一夜女巫有决定')
    eq(first?.choice?.heal, true, '第一夜用了救药')
    eq(first?.choice?.poisonTarget ?? null, null, '第一夜没有同时用毒')

    resetNight(state, 'witch', 2)
    state.night.victim = 6
    const second = chooseBotAction(state, witchSeat)
    eq(second?.kind, 'witch', '第二夜女巫也有决定')
    eq(second?.choice?.poisonTarget ?? null, null, '第二夜不用毒（保守）')
    eq(second?.choice?.heal ?? false, false, '第二夜不救人（没触发救人条件）')
  }

  // ==========================================================================
  console.log('\n【猎人 bot 开枪带走票数最高的人】')
  {
    const state = makeBotState(ROLES9)
    const hunterSeat = 5
    state.phase = 'hunter'
    state.pending = { seat: hunterSeat, after: 'day-announce' }
    state.alive[hunterSeat] = false
    state.deadline = 1e9
    state.lastVote = { executed: 0, tally: [{ target: 8, count: 1 }, { target: 7, count: 3 }] }
    const action = chooseBotAction(state, hunterSeat)
    eq(action?.kind, 'shoot', '猎人决定开枪')
    eq(action?.target, 7, '带走票数最高的 7 号')
    if (action && action.kind === 'shoot') applyHunterShot(state, hunterSeat, action.target, 0)
    eq(state.alive[7], false, '7 号真的被带走了')
  }

  // ==========================================================================
  // 隐藏信息红线：好人 bot 只许用公开信息 + 自己的查验记录。
  // 同一局面只改**别人**的身份，好人 bot 的投票目标必须一个字都不变。
  console.log('\n【好人 bot 的决策不依赖别人的身份】')
  {
    function voteSetup(targetRole) {
      const roles = [...ROLES9]
      roles[6] = targetRole
      const state = makeBotState(roles)
      state.phase = 'day-vote'
      state.deadline = 1e9
      state.votes = {}
      // 0~5 号都说过话，6/7/8 一言不发 → "最沉默"是 6 号
      state.messages = []
      for (let seat = 0; seat < 6; seat += 1) {
        for (let n = 0; n < 2; n += 1) {
          state.messages.push({
            id: `m${seat}-${n}`,
            seat,
            name: `${seat + 1}号`,
            text: '我是好人',
            scope: 'public',
            day: 1,
            at: 0,
          })
        }
      }
      return state
    }

    const asVillager = voteSetup('villager')
    const asWolf = voteSetup('wolf')
    const voteA = chooseBotAction(asVillager, 8)
    const voteB = chooseBotAction(asWolf, 8)
    eq(voteA?.kind, 'vote', '村民 bot 在白天投票')
    eq(voteA?.target, 6, '投发言最少的 6 号')
    eq(voteB?.target, voteA?.target, '把 6 号改成狼人后，好人 bot 的投票目标没有变')

    // 反向：狼 bot 是会看 roles 的（识别队友），所以同样一改它就该换目标
    const wolfRoles = [...ROLES9]
    const wolfState = makeBotState(wolfRoles)
    wolfState.phase = 'day-vote'
    wolfState.deadline = 1e9
    wolfState.votes = {}
    const wolfAction = chooseBotAction(wolfState, 0)
    eq(wolfAction?.kind, 'vote', '狼 bot 在白天投票')
    assert(
      wolfAction && wolfState.roles[wolfAction.target] !== 'wolf',
      '狼 bot 不投队友（它会读 roles，这是规则允许的）',
      JSON.stringify(wolfAction),
    )
  }

  // ==========================================================================
  console.log('\n【全电脑玩家局能自己跑完（纯引擎层）】')
  {
    const roles = ['wolf', 'wolf', 'seer', 'witch', 'villager', 'villager']
    const state = makeBotState(roles, 'room-pure')
    let nowMs = 0
    let actions = 0
    let rounds = 0
    while (state.phase !== 'finished' && rounds < 500) {
      rounds += 1
      // 和房间层一样：先让状态机把"该超时散场"的推进掉，再让电脑行动。
      advance(state, nowMs)
      actions += runBotTurns(state, nowMs)
      nowMs += 10 * 60 * 1000
    }
    eq(state.phase, 'finished', '6 个电脑玩家把一局跑到分出胜负')
    assert(actions > 0, '过程中执行了若干 bot 动作', `${actions} 个`)
    assert(state.winner === 'wolf' || state.winner === 'good', '有明确的获胜阵营', String(state.winner))
  }

  // ==========================================================================
  console.log('\n【房间层：补电脑玩家】')
  const roomsMod = await import('../server/src/games/werewolf-rooms.ts')
  const { getDb } = await import('../server/src/db.ts')
  const db = getDb()

  function mkUser(i) {
    const id = `wbot_u${i}`
    db.prepare(
      'INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, `wbot_u${i}`, `玩家${i}`, 'x', Date.now())
    return id
  }
  const ids = Array.from({ length: 6 }, (_, i) => mkUser(i))
  const online = new Set(ids)

  // 6 人局：房主 + 5 个电脑玩家 = 立刻开局
  const auto = roomsMod.createWerewolfRoom({
    title: '全电脑玩家局',
    creatorId: ids[0],
    playerCount: 6,
    botCount: 5,
  })
  eq(auto.players.length, 6, '房主 + 5 个电脑玩家 = 6 个座位')
  eq(auto.phase, 'night', '坐满即开局，直接进第一夜')

  // bot 座位的三件套：isBot / 名字 / 恒在线
  const botSeats = auto.players.filter((p) => p.isBot)
  eq(botSeats.length, 5, 'view 里有 5 个 isBot 座位')
  eq(auto.players[0].isBot, false, '房主自己的座位不是电脑')
  eq(botSeats[0].seat, 1, '第一个电脑玩家坐在 1 号座位')
  eq(botSeats[0].name, '电脑2', 'bot 的名字是「电脑N」（N = 座位号 + 1）')
  eq(botSeats[4].name, '电脑6', '最后一个 bot 叫「电脑6」')
  eq(botSeats.every((p) => p.online === true), true, 'bot 座位恒为在线')
  eq(botSeats.every((p) => isBotUserId(p.userId)), true, 'bot 座位的 userId 带 bot: 前缀')
  eq(
    new Set(auto.players.map((p) => p.userId)).size,
    6,
    '六个座位的 userId 互不相同（bot id 稳定且唯一）',
  )
  // 再读一次，确认 id 不变（每天重算随机 id 会让前端整排座位闪）
  const autoAgain = roomsMod.getWerewolfView(auto.id, ids[0], online)
  arrEq(
    autoAgain.players.map((p) => p.userId),
    auto.players.map((p) => p.userId),
    'bot 座位 id 在多次读取之间保持稳定',
  )
  assert(
    roomsMod.werewolfMembers(auto.id).filter((uid) => isBotUserId(uid)).length === 5,
    'werewolfMembers 也把 bot 算作成员（推送是 no-op，不会抛）',
  )
  // 建房时就坐满的话，房间行的 status 必须已经是 playing —— 定时推进只扫
  // status='playing' 的房间，漏了这一步整局全 bot 的对局永远不会自己往下走。
  eq(
    db.prepare('SELECT status FROM game_rooms WHERE id = ?').get(auto.id).status,
    'playing',
    '建房即坐满的房间 status 是 playing（否则定时器扫不到）',
  )

  // 全电脑玩家局：只靠 advanceWerewolfRoom（就是那个 5 秒 tick）一路跑到 finished
  {
    let nowMs = Date.now()
    let ticks = 0
    let view = roomsMod.getWerewolfView(auto.id, ids[0], online)
    while (view.phase !== 'finished' && ticks < 400) {
      ticks += 1
      nowMs += 10 * 60 * 1000
      roomsMod.advanceWerewolfRoom(auto.id, nowMs)
      view = roomsMod.getWerewolfView(auto.id, ids[0], online)
    }
    eq(view.phase, 'finished', `只靠定时推进就能分出胜负（用了 ${ticks} 次 tick）`)
    assert(view.winner === 'wolf' || view.winner === 'good', '房间层也记下了获胜阵营', String(view.winner))
  }

  // ==========================================================================
  console.log('\n【房间层：权限与状态码】')
  const lobby = roomsMod.createWerewolfRoom({ title: '等人局', creatorId: ids[0], playerCount: 6 })
  eq(lobby.phase, 'waiting', '不补电脑玩家时还是等人状态')
  eq(lobby.players.length, 1, '只有房主一个人')
  eq(lobby.players[0].isBot, false, '房主不是 bot')

  throws(() => roomsMod.addWerewolfBots(lobby.id, ids[1], 1, online), '非房主加电脑玩家被拒（403）', 403)
  throws(() => roomsMod.removeWerewolfBot(lobby.id, ids[1], 0, online), '非房主踢电脑玩家被拒（403）', 403)
  throws(
    () => roomsMod.createWerewolfRoom({ title: '越界', creatorId: ids[0], playerCount: 6, botCount: 6 }),
    'botCount 超过 playerCount-1 被拒（400）',
    400,
  )
  throws(
    () => roomsMod.createWerewolfRoom({ title: '负数', creatorId: ids[0], playerCount: 6, botCount: -1 }),
    'botCount 为负数被拒（400）',
    400,
  )
  throws(() => roomsMod.removeWerewolfBot(lobby.id, ids[0], 0, online), '踢房主自己的座位被拒（400）', 400)

  // 加 4 个：还差一个座位，不该开局
  const four = roomsMod.addWerewolfBots(lobby.id, ids[0], 4, online)
  eq(four.players.length, 5, '加了 4 个电脑玩家，共 5 个座位')
  eq(four.phase, 'waiting', '没坐满就继续等人')
  eq(four.players.filter((p) => p.isBot).length, 4, 'view 里标出了 4 个 bot')

  // 踢掉一个再补回来，座位要正确收缩
  const kicked = roomsMod.removeWerewolfBot(lobby.id, ids[0], 1, online)
  eq(kicked.players.length, 4, '踢掉一个电脑玩家后少一个座位')
  eq(kicked.players.filter((p) => p.isBot).length, 3, 'bot 数量随之减少')
  eq(kicked.players[1].name, '电脑2', '座位前移后名字按新座位重算')

  // 正好坐满 → 立即开局
  const filled = roomsMod.addWerewolfBots(lobby.id, ids[0], 2, online)
  eq(filled.players.length, 6, '补到 6 个座位')
  eq(filled.phase, 'night', '加 bot 恰好坐满 → 立刻开局')

  throws(() => roomsMod.addWerewolfBots(lobby.id, ids[0], 1, online), '开局后加电脑玩家被拒（409）', 409)
  throws(() => roomsMod.removeWerewolfBot(lobby.id, ids[0], 1, online), '开局后踢电脑玩家被拒（409）', 409)

  // 座位满了但还在等待阶段：用 12 人房制造"满座仍 waiting"是不可能的（坐满必开局），
  // 所以这里只验上面那条 409 以及下面的非法座位。
  const waiting2 = roomsMod.createWerewolfRoom({ title: '再一局', creatorId: ids[0], playerCount: 6, botCount: 3 })
  eq(waiting2.phase, 'waiting', '3 个 bot 的房还等着真人')
  throws(() => roomsMod.removeWerewolfBot(waiting2.id, ids[0], 9, online), '座位号越界被拒（400）', 400)

  // ==========================================================================
  console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('\x1b[31m测试脚本异常终止：\x1b[0m', err)
  process.exit(1)
})
