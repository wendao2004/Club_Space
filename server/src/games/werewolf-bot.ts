/**
 * 狼人杀的电脑玩家（bot）。
 *
 * 只有这一件事：**在既定规则下替某个座位做一个"不犯低级错"的决定**。
 * 规则引擎（werewolf.ts）一行不改，bot 只是 legalActions 的一个使用者。
 *
 * 隐藏信息红线（werewolf-bot-test.mjs 第 5 条断言机器化地卡住它）：
 * 好人 bot 只允许用「公开信息 + 自己的查验记录」做决策，**绝不读 state.roles
 * 去判断别人的身份**。否则它就是个开挂的透视者，而这种 bug 在界面上完全看不
 * 出来（bot 只是"总能投对人"）。狼 bot 读 roles 只用于识别队友（不刀/不投自己
 * 人），这条是规则允许的 —— 真实狼人也知道队友是谁。
 */

import { randomUUID } from 'node:crypto'
import {
  advance,
  applyHunterShot,
  applySeerCheck,
  applyVote,
  applyWitch,
  applyWolfKill,
  legalActions,
  type WerewolfState,
  type WitchChoice,
} from './werewolf.ts'

/** bot 座位的 userId 前缀。判定只认前缀，不额外存字段（不改 schema）。 */
export const BOT_ID_PREFIX = 'bot:'

/** 这个 userId 是不是电脑玩家。全仓唯一的判定入口。 */
export function isBotUserId(id: string): boolean {
  return id.startsWith(BOT_ID_PREFIX)
}

/**
 * 造一个 bot 座位 id。
 *
 * 一旦坐进座位就**永不改变**：前端靠它做 key，改一次就整排座位闪一下。
 * 房间内唯一足够 —— 不同房间的 bot 不会相遇（房间状态各自独立）。
 */
export function newBotUserId(roomId: string): string {
  return `${BOT_ID_PREFIX}${roomId}:${randomUUID().slice(0, 8)}`
}

/** bot 的决定。null 表示"此刻不该动/动不了"。 */
export type BotAction =
  | { kind: 'kill'; target: number }
  | { kind: 'check'; target: number }
  | { kind: 'shoot'; target: number }
  | { kind: 'vote'; target: number }
  | { kind: 'witch'; choice: WitchChoice }

/** 一轮 bot 循环的硬上限。超了直接收手 —— 卡住的局面不该变成卡死的请求。 */
const MAX_BOT_ROUNDS = 50

/** 每个座位在公开频道说过几句（白天"谁最沉默"用）。只数 public，狼队夜聊不算。 */
function publicTalkCounts(state: WerewolfState): Map<number, number> {
  const counts = new Map<number, number>()
  for (const message of state.messages) {
    if (message.scope !== 'public') continue
    counts.set(message.seat, (counts.get(message.seat) ?? 0) + 1)
  }
  return counts
}

/** 票型里每个目标各得几票（当前这一轮 state.votes，不是历史 lastVote）。 */
function liveVoteCounts(state: WerewolfState): Map<number, number> {
  const counts = new Map<number, number>()
  for (const target of Object.values(state.votes)) {
    if (typeof target !== 'number' || target < 0) continue
    counts.set(target, (counts.get(target) ?? 0) + 1)
  }
  return counts
}

/** 在候选里挑"发言最少"的那个，并列取座位小的。 */
function quietestSeat(state: WerewolfState, pool: number[]): number | null {
  if (pool.length === 0) return null
  const talks = publicTalkCounts(state)
  const ordered = pool.slice().sort((a, b) => a - b)
  let best = ordered[0]!
  let bestCount = talks.get(best) ?? 0
  for (const seat of ordered) {
    const count = talks.get(seat) ?? 0
    if (count < bestCount) {
      best = seat
      bestCount = count
    }
  }
  return best
}

/**
 * 某个座位此刻该做什么。**纯函数**（不动 state），并且第一件事就是问规则引擎
 * "你现在能动吗" —— bot 绝不能绕过 legalActions 自己去拼动作。
 */
export function chooseBotAction(state: WerewolfState, seat: number): BotAction | null {
  const actions = legalActions(state, seat)
  if (!actions.canAct) return null

  const targets = actions.targets.slice().sort((a, b) => a - b)

  // ---- 狼：夜里刀人。绝不刀队友 ----
  if (actions.kind === 'kill') {
    // legalActions 不拦"已经投过票的狼"（引擎允许改票），这里要自己拦，
    // 否则同一夜会被反复覆盖成同一个目标，等于空转。
    if (state.night.wolfVotes[String(seat)] !== undefined) return null
    // 只有狼看 roles：这是识别队友，不是透视好人。
    const pool = targets.filter((target) => state.roles[target] !== 'wolf')
    if (pool.length === 0) return null
    // 昨天刚被女巫救活的人先放过（救他的人还在，说明他值得保护 —— 也避免
    // "刀了又救、救了又刀"这种一眼假的重复套路）。
    const spared = state.lastNight?.saved === true ? state.lastNight.victim : null
    const ordered = pool.slice().sort((a, b) => {
      const rankA = a === spared ? 1 : 0
      const rankB = b === spared ? 1 : 0
      return rankA - rankB || a - b
    })
    return { kind: 'kill', target: ordered[0]! }
  }

  // ---- 预言家：查没查过的人，别把一手查验浪费在已知结果上 ----
  if (actions.kind === 'check') {
    if (targets.length === 0) return null
    const checked = new Set(
      state.seerChecks.filter((check) => check.seer === seat).map((check) => check.target),
    )
    const fresh = targets.filter((target) => !checked.has(target))
    return { kind: 'check', target: (fresh.length > 0 ? fresh : targets)[0]! }
  }

  // ---- 女巫：第一夜救，其余情况不毒（保守，不乱杀好人）----
  if (actions.kind === 'witch') {
    if (state.day === 1 && actions.canHeal) return { kind: 'witch', choice: { heal: true } }
    return { kind: 'witch', choice: { poisonTarget: null } }
  }

  // ---- 猎人：跟着昨天的票型开枪，带走最多人怀疑的那个 ----
  if (actions.kind === 'shoot') {
    if (targets.length === 0) return null
    const shootable = new Set(targets)
    let best: number | null = null
    let bestCount = -1
    for (const row of state.lastVote?.tally ?? []) {
      if (!shootable.has(row.target)) continue
      if (row.count > bestCount) {
        best = row.target
        bestCount = row.count
      }
    }
    return { kind: 'shoot', target: best ?? targets[0]! }
  }

  // ---- 白天投票 ----
  if (actions.kind === 'vote') {
    if (state.votes[String(seat)] !== undefined) return null
    if (targets.length === 0) return null
    // 自己的身份可以读（这不叫透视）；以下两个分支只碰公开信息。
    const iAmWolf = state.roles[seat] === 'wolf'

    if (iAmWolf) {
      // 1) 场上已经有人被投了 → 顺着票型把票投到最高票的非狼身上（抱团冲人）
      const nonWolf = targets.filter((target) => state.roles[target] !== 'wolf')
      const pool = nonWolf.length > 0 ? nonWolf : []
      const counts = liveVoteCounts(state)
      let leader: number | null = null
      let leaderCount = 0
      for (const target of pool) {
        const count = counts.get(target) ?? 0
        if (count > leaderCount) {
          leader = target
          leaderCount = count
        }
      }
      if (leader !== null) return { kind: 'vote', target: leader }
      // 2) 还没人投票 → 投最沉默的好人（把水搅浑，别咬自己人）
      const quiet = quietestSeat(state, pool)
      if (quiet !== null) return { kind: 'vote', target: quiet }
      return { kind: 'vote', target: targets[0]! }
    }

    // 好人：只信自己的查验记录 + 谁一直不说话。
    const wolfChecked = state.seerChecks
      .filter((check) => check.seer === seat && check.team === 'wolf' && state.alive[check.target] === true)
      .map((check) => check.target)
      .filter((target) => targets.includes(target))
      .sort((a, b) => a - b)
    if (wolfChecked.length > 0) return { kind: 'vote', target: wolfChecked[0]! }
    const quiet = quietestSeat(state, targets)
    return { kind: 'vote', target: quiet ?? targets[0]! }
  }

  return null
}

/** 把决定交给既有的引擎函数执行（bot 不走特殊通道）。 */
function applyBotAction(
  state: WerewolfState,
  seat: number,
  action: BotAction,
  nowMs: number,
): void {
  if (action.kind === 'kill') {
    applyWolfKill(state, seat, action.target)
    return
  }
  if (action.kind === 'check') {
    applySeerCheck(state, seat, action.target)
    return
  }
  if (action.kind === 'witch') {
    applyWitch(state, seat, action.choice)
    return
  }
  if (action.kind === 'vote') {
    applyVote(state, seat, action.target)
    return
  }
  applyHunterShot(state, seat, action.target, nowMs)
}

/** 跑一轮：让所有"此刻能动的 bot"各动一次。返回执行了几个动作。 */
function runOneBotRound(state: WerewolfState, nowMs: number, spent: Set<string>): number {
  let applied = 0
  for (let seat = 0; seat < state.players.length; seat += 1) {
    const userId = state.players[seat]
    if (!userId || !isBotUserId(userId)) continue
    // 同一阶段同一座位只尝试一次：bot 的决定是确定性的，重试只会空转。
    const key = `${state.day}/${state.phase}/${state.night.step}/${seat}`
    if (spent.has(key)) continue
    const action = chooseBotAction(state, seat)
    if (!action) continue
    spent.add(key)
    try {
      applyBotAction(state, seat, action, nowMs)
    } catch {
      // 引擎拒绝（阶段刚好变了之类）就当这个 bot 没动，绝不把异常抛给请求链。
      continue
    }
    applied += 1
  }
  return applied
}

/**
 * 在给定 state 上把能由电脑玩家推进的部分一路推完，返回执行的动作数。
 *
 * 调用约定：先 advance(state, nowMs) 再调本函数 —— advance 只负责"该散的会散了"，
 * 它停在需要真人（或 bot）落子的地方；本函数补上 bot 的那一手，然后重新 advance。
 * 全部由人操作时返回 0，是纯粹的 no-op。
 */
export function runBotTurns(state: WerewolfState, nowMs: number): number {
  let applied = 0
  const spent = new Set<string>()
  for (let round = 0; round < MAX_BOT_ROUNDS; round += 1) {
    const acted = runOneBotRound(state, nowMs, spent)
    applied += acted
    if (state.phase === 'finished' || state.phase === 'waiting') break
    if (acted === 0) break
    advance(state, nowMs)
  }
  return applied
}
