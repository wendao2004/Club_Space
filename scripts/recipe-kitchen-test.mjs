/**
 * 灶边的纯计算：份量换算与计时识别。
 *
 * 为什么值得单独测：这两件事都是**字符串正则**，写错不会崩、只会安静地
 * 算错数 —— 而算错的是"半份菜放多少盐"和"蒸几分钟"。原型里最要紧的一条
 * 规矩是：份量换算**只认 g / kg / ml / L**，温度与时长一律不动。
 * 半份清蒸鲈鱼仍然是"大火蒸 8 分钟"，把时间砍一半就蒸不熟了。
 *
 * 这里 import 的就是 `web/src/lib/recipe-kitchen.ts` 本体
 * （Node 22.18+ 默认剥离类型），跑的是界面用的那份代码，不是复制品。
 *
 * 用法：node scripts/recipe-kitchen-test.mjs
 */

import {
  defaultScale,
  fmtNum,
  fmtWeight,
  formatClock,
  SCALE_CHOICES,
  scaleSteps,
  scaleText,
  timerSeconds,
} from '../web/src/lib/recipe-kitchen.ts'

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

// ---------------------------------------------------------------- 数字与重量

console.log('【数字与重量】')

eq(fmtNum(625), '625', '整数原样：625 → 625')
eq(fmtNum(62.45), '62.5', '小于 100 保留一位：62.45 → 62.5')
eq(fmtNum(214.5), '215', '过 100 取整：214.5 → 215（半克对一锅菜没有意义）')
eq(fmtNum(0.5), '0.5', '半份的 0.5 不会被抹成 0')
eq(fmtNum(33.333333), '33.3', '循环小数收敛到一位')
eq(fmtNum(Number.NaN), '0', 'NaN 兜底成 0（不让界面上出现 NaN）')

eq(fmtWeight(650), '650g', '不到 1kg 用 g')
eq(fmtWeight(1850), '1.9kg', '过 1kg 换 kg')
eq(fmtWeight(1000), '1kg', '正好 1kg 换 kg')
eq(fmtWeight(0), '—', '0 或负数显示破折号，不显示 0g')

// ---------------------------------------------------------------- 份量换算

console.log('\n【份量换算：只动 g / ml】')

eq(scaleText('番茄 250 g', 0.5), '番茄 125 g', '半份把 250 g 变成 125 g')
eq(scaleText('水 600ml', 0.5), '水 300ml', '无空格写法也认')
eq(scaleText('油 1.5 kg', 0.5), '油 0.8 kg', '一位小数，数字与单位之间的空格原样保留')
eq(scaleText('番茄 250 g', 1), '番茄 250 g', '原方不动')

// 这条是整个模块存在的理由：时间/温度/个数绝不能跟着缩放
eq(scaleText('大火蒸 8 分钟', 0.5), '大火蒸 8 分钟', '★ 时长不换算（半份也要蒸熟）')
eq(scaleText('烤箱 180 ℃ 预热', 0.5), '烤箱 180 ℃ 预热', '★ 温度不换算')
eq(scaleText('鸡蛋 3 个', 0.5), '鸡蛋 3 个', '个数不换算（半个鸡蛋不是可执行指令）')
eq(scaleText('小火煮 25 分钟', 0.333), '小火煮 25 分钟', '★ 1/3 份也不动时间')

eq(scaleText('加 250 克番茄', 0.5), '加 250 克番茄', '中文"克"不在换算范围（原型只认拉丁单位）')
eq(scaleSteps(['番茄 250 g，蒸 8 分钟'], 0.5), ['番茄 125 g，蒸 8 分钟'], '★ 一句话里只换重量、不动时间')
eq(scaleSteps([], 0.5), [], '空步骤数组不炸')

// ---------------------------------------------------------------- 计时识别

console.log('\n【计时识别】')

eq(timerSeconds('大火蒸 8 分钟'), 480, '"8 分钟" → 480 秒')
eq(timerSeconds('转小火煮 25 分钟'), 1500, '"25 分钟" → 1500 秒')
eq(timerSeconds('焖 2 分钟') , 120, '"2 分钟" → 120 秒')
eq(timerSeconds('水开后 3分20秒') , 200, '"3分20秒" → 200 秒')
eq(timerSeconds('焯 90 秒'), 90, '"90 秒" → 90 秒')
eq(timerSeconds('煮 5 分'), 300, '"5 分" 单字也认')
eq(timerSeconds('番茄切块，鸡蛋打散'), null, '★ 没有时间返回 null，不是 0')
eq(timerSeconds(''), null, '空字符串返回 null')
assert(timerSeconds('没有时间') !== 0, 'null 与 0 必须能区分开（0 秒计时器是个假按钮）')

eq(formatClock(480), '08:00', '480 秒 → 08:00')
eq(formatClock(0), '00:00', '0 秒 → 00:00')
eq(formatClock(3661), '1:01:01', '超过 1 小时带小时位')
eq(formatClock(-5), '00:00', '负数夹到 0')

// ---------------------------------------------------------------- 默认份量

console.log('\n【默认份量与档位】')

eq(defaultScale(false), 1, '家常配方默认原方')
eq(defaultScale(true), 0.5, '★ 门店批量配方默认半份（照原方做会剩一周）')
eq(SCALE_CHOICES.map((c) => c.label), ['原方', '半份', '1/3 份'], '三个档位的文案')
assert(Math.abs(SCALE_CHOICES[2].factor - 1 / 3) < 1e-9, '1/3 份是 1/3，不是 0.33')

eq(scaleText('水 900 ml', 1 / 3), '水 300 ml', '1/3 份的 900 ml → 300 ml')

// ---------------------------------------------------------------- 汇总

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
process.exitCode = failed === 0 ? 0 : 1
