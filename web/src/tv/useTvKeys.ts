/**
 * TV 页面的键盘/遥控器按键语义。
 *
 * 输入是 DOM keydown（桌面 Chrome 测试、部分遥控器）或壳子注入的 __wlTvKey
 * （Android 媒体键/频道键）。这里只做「按键 → 语义」的分发，具体动作由页面给。
 *
 * 约定：
 *   - 输入框里：左右键留给光标，上下键离开输入框去别的控件，Enter 交给表单默认行为；
 *   - 方向键在普通控件上 = 空间导航（spatial.ts）；
 *   - 聚焦在进度条（data-tv-seek）上时左右键 = 快退/快进 10 秒；
 *   - Enter/OK = 激活当前焦点（手动 click，避免 WebView 默认焦点行为捣乱）；
 *   - 返回键（Escape / BrowserBack / Backspace）= 交给页面的 back() 逐级退。
 */
import { onBeforeUnmount } from 'vue'
import { tvCurrent, tvFocus, tvFocusables, tvMove, type TvDirection } from './spatial'
import { mediaActionFromKey, setTvBackHandler, setTvKeyHandler, type TvKeyAction } from './tv-bridge'

export interface TvKeyOptions {
  /** 返回键：返回 true 表示页面处理了（退了一层），false 表示已在根界面。 */
  back: () => boolean
  /** 媒体键/频道键。返回 true 表示已处理。 */
  media?: (action: TvKeyAction) => boolean
  /** 聚焦在进度条上时按左右键。deltaSec 为负=快退。 */
  seek?: (deltaSec: number) => boolean
}

export function useTvKeys(opts: TvKeyOptions): void {
  function onKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented) return
    if (e.altKey || e.ctrlKey || e.metaKey) return

    const target = e.target as HTMLElement | null
    const tag = target?.tagName ?? ''
    const inInput =
      tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target?.isContentEditable
    const key = e.key

    // 媒体键 / 频道键（浏览器里以 keydown 形式到达的情况）
    const media = mediaActionFromKey(key)
    if (media) {
      if (opts.media?.(media)) e.preventDefault()
      return
    }

    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      const dir: TvDirection =
        key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : key === 'ArrowLeft' ? 'left' : 'right'
      if (inInput) {
        if (dir === 'left' || dir === 'right') return
        e.preventDefault()
        const from = target
        target?.blur()
        tvMove(dir, from)
        return
      }
      const cur = tvCurrent()
      if ((dir === 'left' || dir === 'right') && cur?.hasAttribute('data-tv-seek') && opts.seek) {
        e.preventDefault()
        opts.seek(dir === 'left' ? -10 : 10)
        return
      }
      e.preventDefault()
      tvMove(dir)
      return
    }

    if (key === 'Enter') {
      if (inInput) return
      e.preventDefault()
      const cur = tvCurrent()
      if (cur) cur.click()
      else tvFocus(tvFocusables()[0] ?? null)
      return
    }

    if (key === 'Escape' || key === 'BrowserBack' || key === 'GoBack' || (key === 'Backspace' && !inInput)) {
      e.preventDefault()
      opts.back()
    }
  }

  window.addEventListener('keydown', onKeydown)
  setTvBackHandler(opts.back)
  setTvKeyHandler((action) => (opts.media ? opts.media(action) : false))

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown)
    setTvBackHandler(null)
    setTvKeyHandler(null)
  })
}
