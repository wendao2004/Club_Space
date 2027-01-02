/**
 * 应用 id → kubai 分层动态图标名（设计稿与映射见 design/kubai-icons/PROJECT.md）。
 * 布局图标（窗口标题栏、工具栏、按钮）继续用线稿 Icon——分层动态在 24px 以下
 * 细节会糊，只放在桌面、开始菜单和任务栏这些「应用图标」的位置上。
 */
export const DYN_ICON: Record<string, string> = {
  chat: '聊天',
  files: '文件夹',
  tools: '工具箱',
  ledger: '图表',
  assets: '包裹',
  games: '棋盘',
  doudizhu: '扑克牌',
  werewolf: '眼睛',
  deadkill: '靶心',
  draw: '编辑',
  board: '便签',
  poll: '投票箱',
  survey: '投票箱',
  music: '音乐',
  drama: '视频',
  screencast: '分屏',
  typing: '键盘',
  whiteboard: '白板',
  'whiteboard-ported': '白板',
  recipe: '炖锅',
  records: '数据库',
  documents: '文档',
  notes: '笔记本',
  presentation: '演示屏',
  bento: '演示屏',
  pdf: '文档',
  'spreadsheet-ported': '表格',
  calendar: '日历',
  contacts: '用户',
  wiki: '书本',
  'tasks-ported': '剪贴板',
  jobs: '时钟',
  settings: '设置',
  admin: '盾牌',
  ops: '终端',
  about: '帮助',
  meetings: '视频',
  signatures: '编辑',
}

/** 有分层动态图标的应用 id，没有就回落到线稿 Icon */
export function dynIcon(appId: string): string | undefined {
  return DYN_ICON[appId]
}
