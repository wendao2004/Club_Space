/**
 * 「这个文件该用哪个内置应用打开」—— 双击、右键「打开方式」、拖到应用窗口上，
 * 三条入口共用同一张表。
 *
 * 为什么要有这一层：修复前，文件管理器里写的是两个 `if`（`editableKind` 只认
 * .xlsx/.docx，PDF 再单独判一下），加一个演示就得多写一处，而漏写的那一处表现
 * 是"双击没反应/打开成预览" —— 用户完全看不出原因。集中成一张表之后，加应用
 * 只改这里。
 *
 * 判定顺序有意为之：
 *   1. **先看内容类型**（服务端按字节嗅探出来的 mime）。一个叫 `报表.pdf` 的
 *      HTML 文件在下载时不会被当成 PDF 内联，在这里也不该被当成 PDF 打开。
 *   2. **认不出来才退回扩展名**。mime 有真实的漏网：OOXML 是 zip 容器，嗅探
 *      只看前若干字节里的 `word/` `xl/` `ppt/` 条目名，首条目特别大时会落到
 *      `application/zip`。那种文件双击必须仍然能打开 —— 它就在用户的目录里，
 *      扩展名是唯一剩下的线索（这里只影响"用哪个应用打开"，不参与任何安全判定，
 *      所以采信扩展名没有代价）。
 */

import type { FileEntry } from '@/api'

/** 内置应用（都是移植进来的独立产物，按 /<id>/ 托管在一个 iframe 里）。 */
export interface BuiltinApp {
  appId: string
  name: string
  icon: string
  tint: string
  /** 「打开方式」对话框里的一行说明。 */
  note: string
  /** 能打开哪些扩展名（小写、不带点）。 */
  accepts: readonly string[]
  size: { w: number; h: number; minW: number; minH: number }
}

/**
 * 表里的顺序就是「打开方式」对话框的顺序：**按常用度排**，不按字母。
 *
 * 只列真能吃下这个扩展名的：`.doc`（OLE2 老格式）不在这里 —— 文档应用读不了
 * 它，硬指过去只会得到一句"这不是支持的 DOCX"；它仍然走「预览」窗口的
 * 「转为 PDF 查看」。给一个会失败的入口比不给入口更糟。
 */
export const BUILTIN_APPS: readonly BuiltinApp[] = [
  {
    appId: 'documents',
    name: '文档',
    icon: 'notebook-text',
    tint: '#375f91',
    note: '完整排版：分页、样式、表格、页眉页脚',
    accepts: ['docx'],
    size: { w: 1180, h: 760, minW: 720, minH: 480 },
  },
  {
    appId: 'spreadsheet-ported',
    name: '表格（工作簿）',
    icon: 'grid',
    tint: '#356d49',
    note: '真实工作簿：公式、格式、透视表、图表',
    accepts: ['xlsx', 'xls', 'csv', 'tsv', 'ods'],
    size: { w: 1280, h: 820, minW: 720, minH: 480 },
  },
  {
    appId: 'pdf',
    name: 'PDF',
    icon: 'pdf',
    tint: '#bf3f3f',
    note: '阅读、批注、填表单、签名、离线 OCR',
    accepts: ['pdf'],
    size: { w: 1240, h: 800, minW: 720, minH: 480 },
  },
  {
    appId: 'presentation',
    name: '演示',
    icon: 'slide',
    tint: '#c2410c',
    note: '真实 .pptx：幻灯片、动画、图表、母版',
    accepts: ['pptx'],
    size: { w: 1200, h: 780, minW: 720, minH: 480 },
  },
  {
    appId: 'notes',
    name: '笔记',
    icon: 'file',
    tint: '#b8860b',
    note: 'Markdown / 纯文本，按笔记存进来',
    accepts: ['md', 'markdown', 'txt'],
    size: { w: 1120, h: 720, minW: 640, minH: 440 },
  },
]

/**
 * mime → 应用。只列**双击就该进应用**的那几种。
 *
 * `text/csv`、`text/markdown`、`text/plain` 刻意不在表里：它们一直以来
 * 双击的行为是「预览」（能翻能搜，不改内容），贸然改成进应用是行为回归。
 * 想用工作簿 / 笔记打开它们，走右键「打开方式」或拖到应用窗口上 ——
 * 这两条入口看的是 `accepts`，不在 `BY_MIME` 里。
 */
const BY_MIME: Record<string, string> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'documents',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'spreadsheet-ported',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'presentation',
  'application/pdf': 'pdf',
}

/**
 * mime 判不出所以然的类型 —— 这时扩展名是唯一线索，按它兜底。
 *
 * 注意 `application/zip` 在列：OOXML 是 zip 容器，首条目特别大时嗅探会落到
 * 这里（线上真实出现过一份这样的 docx）。反过来，mime 明确给出**别的**类型
 * （比如 text/csv）时绝不看扩展名 —— 名字叫 `报表.pdf` 的 HTML 文件必须
 * 继续被当成它真实的样子对待。
 */
const GENERIC_MIMES = new Set([
  '',
  'application/octet-stream',
  'application/zip',
  'application/x-ole-storage',
])

/** 文件名的小写扩展名（不带点）。没有扩展名返回空串。 */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

export function findBuiltinApp(appId: string): BuiltinApp | null {
  return BUILTIN_APPS.find((app) => app.appId === appId) ?? null
}

/** 这个应用能不能打开这个文件（只看扩展名，见文件头关于扩展名的说明）。 */
export function appAccepts(app: BuiltinApp, entry: Pick<FileEntry, 'name'>): boolean {
  const ext = extensionOf(entry.name)
  return !!ext && app.accepts.includes(ext)
}

/**
 * 默认用什么打开。null 表示"双击还是走预览 / 下载"。
 *
 * 顺序：先按 mime（内容说了算）；mime 明确但不在表里就到此为止；
 * 只有 mime 含糊时才退回扩展名。
 */
export function defaultAppFor(entry: Pick<FileEntry, 'name' | 'mime'>): BuiltinApp | null {
  const byMime = entry.mime ? BY_MIME[entry.mime] : undefined
  if (byMime) return findBuiltinApp(byMime)
  if (!GENERIC_MIMES.has(entry.mime ?? '')) return null
  const ext = extensionOf(entry.name)
  return BUILTIN_APPS.find((app) => app.accepts.includes(ext)) ?? null
}

/**
 * 「打开方式」对话框的候选：全部应用，附"能不能打开"。
 *
 * 不能打开的那些**也列出来但置灰**，而不是从列表里删掉：用户右键一个 .pdf 时
 * 看到「文档」灰着，立刻知道"这个应用不支持这种文件"；列表里只剩一个应用时，
 * 他会以为菜单坏了。
 */
export function openWithCandidates(
  entry: Pick<FileEntry, 'name' | 'mime'>,
): { app: BuiltinApp; compatible: boolean; isDefault: boolean }[] {
  const fallback = defaultAppFor(entry)
  return BUILTIN_APPS.map((app) => ({
    app,
    compatible: appAccepts(app, entry),
    isDefault: fallback?.appId === app.appId,
  }))
}

/** 拖到窗口上时用：那个窗口的应用认得这个文件吗。 */
export function appCanOpenFile(appId: string, entry: Pick<FileEntry, 'name'>): boolean {
  const app = findBuiltinApp(appId)
  return !!app && appAccepts(app, entry)
}
