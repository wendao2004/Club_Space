// kubai-dynamic.js（分层动态图标引擎 + 图标库）的类型声明。
// 源文件是 kubai-icons skill 的 engine.js + icons.js 合并的纯 JS 模块，见 LICENSE。

export interface KubaiInstance {
  icon: KubaiIcon
  i: number
  hover: number
  pin?: boolean
  demo?: boolean
  s: Record<string, unknown>
  raf: number
  cur: Record<string, unknown>
  pal?: unknown
}

export interface KubaiIcon {
  name: string
  svg: (u: any) => string
  target: (hover: boolean, state: Record<string, unknown>) => Record<string, unknown>
  draw: (p: Record<string, unknown>, E: Record<string, SVGElement>, inst?: KubaiInstance) => void
  tap?: boolean
  allow?: Record<string, string>
  by?: string
}

export interface KubaiPalette {
  name?: string
  colors: string[]
  edges?: string[]
  deepMarks?: boolean
}

export declare const ICONS: KubaiIcon[]
export declare function mountIcon(icon: KubaiIcon, i: number, host: HTMLElement): KubaiInstance
export declare function go(inst: KubaiInstance): void
export declare const runtime: { palette: KubaiPalette | null }
