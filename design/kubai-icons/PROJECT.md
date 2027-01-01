# WebLearning 桌面应用 → kubai-icons 分层动态图标映射

设计稿在 `design/kubai-icons/`（展示页 `index.html`，自检输出 `check-out/`）。
动态版依赖 `src/engine.js` 在页面里运行；要落进 Vue 应用时有两个选择：

1. 整包引入：把 `src/engine.js` + `src/icons.js` 作为静态资源加载，
   用 `mountIcon(icon, i, host)` 挂到桌面图标容器上（引擎自动处理悬停）。
2. 只要静态：`node scripts/export.mjs --only 名字 --palette 彩色 --out 目标目录`，
   每个应用导出独立的 `.svg`（无脚本依赖）。

## 映射（27 个桌面应用 + 8 个开始菜单应用）

| 应用 id | 应用名 | 图标 | 来源 |
| --- | --- | --- | --- |
| chat | 聊天 | 聊天 | 范例复用 |
| files | 文件 | 文件夹 | 范例复用 |
| tools | 工具集 | 工具箱 | 新画（掀盖） |
| ledger | 记账 | 图表 | 范例复用 |
| assets | 财物 | 包裹 | 范例复用 |
| games | 象棋 | 棋盘 | 新画（走子） |
| doudizhu | 斗地主 | 扑克牌 | 新画（摊牌） |
| werewolf | 狼人杀 | 眼睛 | 范例复用 |
| deadkill | 死寂 | 靶心 | 新画（飞镖中靶） |
| draw | 你画我猜 | 编辑 | 范例复用 |
| board | 留言板 | 便签 | 范例复用 |
| poll / survey | 投票 / 问卷 | 投票箱 | 新画（选票落入） |
| music | 听歌房 | 音乐 | 范例复用 |
| typing | 打字背单词 | 键盘 | 新画（空格键按下） |
| whiteboard / whiteboard-ported | 白板 / 白板（画布） | 白板 | 新画（笔写一笔） |
| recipe | 灶边 | 炖锅 | 新画（掀盖冒热气） |
| records | 数据表 | 数据库 | 新画（顶层浮起） |
| documents | 文档 | 文档 | 范例复用 |
| notes | 笔记 | 笔记本 | 范例复用 |
| presentation | 演示 | 演示屏 | 新画（柱状图换数据） |
| pdf | PDF | 文档 | 范例复用（红色 tint 区分） |
| spreadsheet-ported | 表格（工作簿） | 表格 | 新画（选中单元格） |
| calendar | 日历 | 日历 | 范例复用 |
| contacts | 通讯录 | 用户 | 范例复用 |
| wiki | 维基 | 书本 | 范例复用 |
| tasks-ported | 任务清单 | 剪贴板 | 范例复用 |
| jobs | 任务 | 时钟 | 范例复用 |
| settings | 设置 | 设置 | 范例复用 |
| admin | 管理 | 盾牌 | 范例复用 |
| ops | 运维 | 终端 | 新画（敲命令） |
| about | 关于本平台 | 帮助 | 范例复用 |
| meetings | 会议 | 视频 | 范例复用 |
| signatures | 签名 | 编辑 | 范例复用 |

每个应用保留 registry 里现有的 `tint` 作为该图标的主色（引擎 `--accent` / palette 单色模式）。

## 状态

- **已接入 Vue 应用**（2026-12-14）：引擎与图标库合并为 `web/src/lib/kubai-dynamic.js`（保留版权头，附 kubai-dynamic.d.ts 类型），
  `web/src/components/AppIcon.vue` 负责挂载与悬停接线（悬停区自动取最近的 [data-icon-motion] 宿主），
  应用映射在 `web/src/lib/app-icon-map.ts`。桌面 40px / 开始菜单 32px / 任务栏 26px；
  开始菜单搜索结果行（18px）与全部窗口内小图标继续用线稿 Icon.vue。
  颜色按「图标名+应用 tint」占调色板槽位，同一图标的两个入口（如白板/白板画布）各用各的 tint。
- 自检（scripts/check.mjs，16 图标对照）：测量全过；唯一遗留 findings 是范例库
  自带的「下载」edgeGap，与本次新画无关。
- 展示页列数已按 78 个图标调整为 6 / 3 / 13。
