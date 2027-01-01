/**
 * TV 页面 ↔ Android 壳子的桥。
 *
 * 壳子（MainActivity）不会把所有按键都交给 WebView 自己猜：
 *   - 返回键：壳子调 `window.__wlTvBack()`，页面返回 true 表示"我处理了"
 *     （比如从歌单详情退回列表、从在线曲库退回正在播放），false 表示已经在根界面，
 *     壳子可以退出应用；
 *   - 媒体键（播放/暂停、上一首/下一首、快进/快退）和频道键（当音量用）在
 *     Android 上经常被系统先吃掉、不会作为 DOM keydown 进来，所以壳子在
 *     dispatchKeyEvent 里拦下来，直接调 `window.__wlTvKey(action)`。
 *
 * 在普通浏览器里没有壳子，这些函数只是摆设；页面自己也会处理 DOM keydown，
 * 所以桌面 Chrome 里也能用键盘测试。
 */

export type TvKeyAction =
  | 'playpause'
  | 'next'
  | 'prev'
  | 'forward'
  | 'rewind'
  | 'channelup'
  | 'channeldown'
  | 'mute'

type BackHandler = () => boolean
type KeyHandler = (action: TvKeyAction) => boolean

let backHandler: BackHandler | null = null
let keyHandler: KeyHandler | null = null

export function setTvBackHandler(fn: BackHandler | null): void {
  backHandler = fn
}

export function setTvKeyHandler(fn: KeyHandler | null): void {
  keyHandler = fn
}

declare global {
  interface Window {
    __wlTvBack?: () => boolean
    __wlTvKey?: (action: string) => boolean
  }
}

// 模块加载时就把入口挂到 window 上（幂等）：壳子注入的 evaluateJavascript 随时可能调到。
if (typeof window !== 'undefined') {
  window.__wlTvBack = (): boolean => (backHandler ? backHandler() : false)
  window.__wlTvKey = (action: string): boolean =>
    keyHandler ? keyHandler(action as TvKeyAction) : false
}

/** 把 KeyboardEvent.key 映射成媒体键动作（浏览器测试 / 部分遥控器会直接发 keydown）。 */
export function mediaActionFromKey(key: string): TvKeyAction | null {
  switch (key) {
    case 'MediaPlayPause':
    case 'MediaPlay':
    case 'MediaPause':
      return 'playpause'
    case 'MediaTrackNext':
      return 'next'
    case 'MediaTrackPrevious':
      return 'prev'
    case 'MediaFastForward':
      return 'forward'
    case 'MediaRewind':
      return 'rewind'
    case 'ChannelUp':
    case 'PageUp':
      return 'channelup'
    case 'ChannelDown':
    case 'PageDown':
      return 'channeldown'
    case 'AudioVolumeMute':
      return 'mute'
    default:
      return null
  }
}
