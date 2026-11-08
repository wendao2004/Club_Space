/**
 * 灶边（菜谱本）的纯计算：份量换算、计时解析、数字格式化。
 *
 * 为什么单独拆一个文件：这三件事是**纯字符串处理**，跟界面、网络、SQLite
 * 都没有关系，拆出来就能被离线测试直接 import（scripts/recipe-kitchen-test.mjs），
 * 不用起后端。Node 22.18+ 默认剥离类型，测试脚本可以直接吃 .ts。
 *
 * ⚠️ 一条硬规则（原型里就是这么定的）：份量换算**只认 g / kg / ml / L**。
 * 温度（180 ℃）、时长（25 分钟）、个数（2 个、3 瓣）一律不动 ——
 * 半份菜谱上写着"烤 90 秒"是对的，把时间砍一半就烤不熟了。
 * 这条规则靠下面的正则保证，不要为了"更聪明"去扩展它。
 */

/** 数字显示：小于 100 保留一位小数，否则取整。625 → 625，62.45 → 62.5，214.5 → 215。 */
export function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0'
  return String(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10)
}

/** 重量显示：≥ 1000 换成 kg，否则 g。 */
export function fmtWeight(grams: number): string {
  if (!Number.isFinite(grams) || grams <= 0) return '—'
  return grams >= 1000 ? `${fmtNum(grams / 1000)}kg` : `${fmtNum(grams)}g`
}

/**
 * 份量倍数。门店批量菜（bulk）默认半份：那是按门店一次做一锅写的量，
 * 照着原方做会剩下一周。用户手动选过就以用户为准。
 */
export function defaultScale(bulk: boolean): number {
  return bulk ? 0.5 : 1
}

/**
 * 把一句话里的重量/容量按倍数换算，其余原样保留。
 *
 * 单位大小写保持原样（"250 ml" 半份还是 "125 ml"，不会变成 "125ML"），
 * 数字与单位之间的空格也保持原样。
 */
export function scaleText(text: string, factor: number): string {
  if (!text || factor === 1 || !Number.isFinite(factor) || factor <= 0) return text
  return text.replace(/(\d+(?:\.\d+)?)(\s*)(kg|ml|g|l)(?![A-Za-z])/gi, (whole, num: string, gap: string, unit: string) => {
    const value = Number.parseFloat(num)
    if (!Number.isFinite(value)) return whole
    return `${fmtNum(value * factor)}${gap}${unit}`
  })
}

/** 整条步骤数组一起换算。 */
export function scaleSteps(steps: string[], factor: number): string[] {
  if (factor === 1) return steps
  return steps.map((step) => scaleText(step, factor))
}

/**
 * 从步骤文本里找计时：先"X 分 Y 秒"，再"X 分钟"、"X 分"、"X 秒"。
 *
 * 找到返回秒数，找不到返回 null —— 返回 null 而不是 0，因为 0 秒的计时器
 * 是个假按钮，会让"这步没有计时"和"这步正好 0 秒"混在一起。
 */
export function timerSeconds(text: string): number | null {
  if (!text) return null
  const minuteSecond = /(\d+)\s*分\s*(\d+)\s*秒/.exec(text)
  if (minuteSecond) return Number(minuteSecond[1]) * 60 + Number(minuteSecond[2])
  const minutes = /(\d+)\s*分钟/.exec(text) ?? /(\d+)\s*分/.exec(text)
  if (minutes) return Number(minutes[1]) * 60
  const seconds = /(\d+)\s*秒/.exec(text)
  if (seconds) return Number(seconds[1])
  return null
}

/** 倒计时显示：MM:SS，超过 60 分钟就 HH:MM:SS。 */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
}

/** 分类可选档位（份量切换那三个按钮）。 */
export const SCALE_CHOICES: Array<{ label: string; factor: number }> = [
  { label: '原方', factor: 1 },
  { label: '半份', factor: 0.5 },
  { label: '1/3 份', factor: 1 / 3 },
]
