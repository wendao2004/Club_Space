/**
 * TV 遥控器的空间焦点导航。
 *
 * Android TV 遥控器只给我们四个方向键 + OK + 返回。WebView 自带的
 * 「按 Tab 顺序/箭头移动焦点」在列表、横向页签、底栏混排的界面里完全不可用：
 * 方向不可预测，而且经常把焦点丢到看不见的地方。所以 TV 页面不用原生
 * 焦点顺序，而是自己按**几何位置**找下一个可聚焦元素：
 *
 *   - 所有可聚焦元素都带 `data-tv-focusable` 属性（div 也要 tabindex="-1"，
 *     否则程序化 focus() 不生效）；
 *   - 方向键 → 在当前元素的上/下/左/右找最近的候选，优先「同列/同行重叠」，
 *     其次看主轴距离，避免斜着跳到隔壁列；
 *   - 移动后 scrollIntoView(nearest)，让长列表自动滚动。
 *
 * 只做「找下一个」，不处理按键语义（Enter/返回/媒体键在 useTvKeys 里）。
 */

export type TvDirection = 'up' | 'down' | 'left' | 'right'

const FOCUSABLE_SELECTOR = '[data-tv-focusable]'

function isVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false
  if (el.closest('[hidden]')) return false
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const style = window.getComputedStyle(el)
  return style.visibility !== 'hidden' && style.display !== 'none'
}

/** 当前可见、可聚焦的元素（按 DOM 顺序）。 */
export function tvFocusables(root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisible)
}

/** 当前真正持有焦点的可聚焦元素（没聚焦在任何元素上时返回 null）。 */
export function tvCurrent(): HTMLElement | null {
  const active = document.activeElement
  return active instanceof HTMLElement && active.matches(FOCUSABLE_SELECTOR) ? active : null
}

export function tvFocus(el: HTMLElement | null | undefined, opts: { scroll?: boolean } = {}): void {
  if (!el) return
  el.focus({ preventScroll: true })
  if (opts.scroll !== false) {
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    } catch {
      // 老 WebView 不支持 options 对象，退回无参调用
      el.scrollIntoView()
    }
  }
}

/** 若焦点掉了（DOM 被重建），尽量把它放回可聚焦元素上。 */
export function tvEnsureFocus(preferred?: HTMLElement | null): boolean {
  const cur = tvCurrent()
  if (cur) return true
  if (preferred && preferred.isConnected && isVisible(preferred)) {
    tvFocus(preferred)
    return true
  }
  const list = tvFocusables()
  if (list.length > 0) {
    tvFocus(list[0])
    return true
  }
  return false
}

interface Rect {
  left: number
  top: number
  right: number
  bottom: number
  cx: number
  cy: number
}

function toRect(el: HTMLElement): Rect {
  const r = el.getBoundingClientRect()
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    cx: r.left + r.width / 2,
    cy: r.top + r.height / 2,
  }
}

/** 两个区间之间的间隙（重叠时为 0）。 */
function intervalGap(a1: number, a2: number, b1: number, b2: number): number {
  if (a2 < b1) return b1 - a2
  if (b2 < a1) return a1 - b2
  return 0
}

/**
 * 从 `from`（默认当前焦点）向某个方向移动焦点。
 * 返回 true 表示焦点动了（或本来没焦点、已落到第一个元素上）。
 */
export function tvMove(dir: TvDirection, from?: HTMLElement | null): boolean {
  const cur = from ?? tvCurrent()
  const list = tvFocusables()
  if (list.length === 0) return false
  if (!cur) {
    tvFocus(list[0])
    return true
  }
  const cr = toRect(cur)
  let best: HTMLElement | null = null
  let bestScore = Number.POSITIVE_INFINITY

  for (const el of list) {
    if (el === cur || cur.contains(el) || el.contains(cur)) continue
    const r = toRect(el)
    let primary: number
    let ortho: number
    let cross: number

    if (dir === 'down' || dir === 'up') {
      if (dir === 'down' && r.cy <= cr.cy + 4) continue
      if (dir === 'up' && r.cy >= cr.cy - 4) continue
      primary = dir === 'down' ? Math.max(0, r.top - cr.bottom) : Math.max(0, cr.top - r.bottom)
      ortho = intervalGap(cr.left, cr.right, r.left, r.right)
      cross = Math.abs(r.cx - cr.cx)
    } else {
      if (dir === 'right' && r.cx <= cr.cx + 4) continue
      if (dir === 'left' && r.cx >= cr.cx - 4) continue
      primary = dir === 'right' ? Math.max(0, r.left - cr.right) : Math.max(0, cr.left - r.right)
      ortho = intervalGap(cr.top, cr.bottom, r.top, r.bottom)
      cross = Math.abs(r.cy - cr.cy)
    }

    // 主轴距离权重最高；垂直方向偏离（不在同一列/行）罚得更重；中心对齐度只做轻微修正
    const score = primary + ortho * 1.8 + cross * 0.12
    if (score < bestScore) {
      bestScore = score
      best = el
    }
  }

  if (!best) return false
  tvFocus(best)
  return true
}

/** 聚焦某个容器里的第一个可聚焦元素（没有就返回 false）。 */
export function tvFocusFirst(root: ParentNode = document): boolean {
  const list = tvFocusables(root)
  if (list.length === 0) return false
  tvFocus(list[0])
  return true
}
