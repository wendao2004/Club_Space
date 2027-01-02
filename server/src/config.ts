/**
 * 运行时配置。
 *
 * 设计约束（来自 AI 评审团的结论）：
 *  - NAS 上业务容器只有 2-4GB 预算，所以后端进程要小而可控。
 *  - NAS 无外网，所有依赖必须能离线/内网获取。
 *  - 本机（开发机）没有 Docker，所以默认值必须让后端能直接 `node src/index.ts` 跑起来。
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/** 项目根目录（server/ 的上一级）。 */
const SERVER_DIR = resolve(import.meta.dirname, '..')
export const PROJECT_ROOT = resolve(SERVER_DIR, '..')

function envFlag(name: string, fallback: boolean): boolean {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  return raw === '1' || raw.toLowerCase() === 'true' || raw.toLowerCase() === 'yes'
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) ? n : fallback
}

/** 数据目录：数据库、上传文件、工具产物都放这里，整体不进 git。 */
export const DATA_DIR = process.env.WL_DATA_DIR
  ? resolve(process.env.WL_DATA_DIR)
  : join(PROJECT_ROOT, 'data')

export const DB_PATH = process.env.WL_DB_PATH ?? join(DATA_DIR, 'app.sqlite')
export const STORAGE_DIR = process.env.WL_STORAGE_DIR ?? join(DATA_DIR, 'files')
export const TMP_DIR = process.env.WL_TMP_DIR ?? join(DATA_DIR, 'tmp')

export const PORT = envInt('WL_PORT', 3000)
export const HOST = process.env.WL_HOST ?? '127.0.0.1'

/** 生产环境下前端静态资源目录（web/dist）。 */
export const WEB_DIST = join(PROJECT_ROOT, 'web', 'dist')

/**
 * 数据表（records）的构建产物。
 *
 * 和 dead-kill 一样放在 server/public 下而不是各自包的 dist：这样 Docker 只
 * 需要拷 server 这一棵，构建产物跟着服务端走，不依赖前端包是否存在。
 * 由 apps/records 的 vite 配置直接输出到这里。
 */
export const RECORDS_DIST = join(SERVER_DIR, 'public', 'apps', 'records')

/** 移植应用的静态产物目录，按 URL 前缀索引。 */
export const PORTED_APPS: ReadonlyArray<{ name: string; dist: string }> = [
  { name: 'records', dist: join(SERVER_DIR, 'public', 'apps', 'records') },
  { name: 'documents', dist: join(SERVER_DIR, 'public', 'apps', 'documents') },
  { name: 'notes', dist: join(SERVER_DIR, 'public', 'apps', 'notes') },
  { name: 'presentation', dist: join(SERVER_DIR, 'public', 'apps', 'presentation') },
  { name: 'pdf', dist: join(SERVER_DIR, 'public', 'apps', 'pdf') },
  { name: 'spreadsheet', dist: join(SERVER_DIR, 'public', 'apps', 'spreadsheet') },
  { name: 'whiteboard', dist: join(SERVER_DIR, 'public', 'apps', 'whiteboard') },
  // 管理协作类（上游根 LICENSE 为 MIT，七个应用一并沿用）。
  { name: 'calendar', dist: join(SERVER_DIR, 'public', 'apps', 'calendar') },
  { name: 'contacts', dist: join(SERVER_DIR, 'public', 'apps', 'contacts') },
  { name: 'wiki', dist: join(SERVER_DIR, 'public', 'apps', 'wiki') },
  { name: 'tasks', dist: join(SERVER_DIR, 'public', 'apps', 'tasks') },
  { name: 'meetings', dist: join(SERVER_DIR, 'public', 'apps', 'meetings') },
  { name: 'survey', dist: join(SERVER_DIR, 'public', 'apps', 'survey') },
  { name: 'signatures', dist: join(SERVER_DIR, 'public', 'apps', 'signatures') },
]

/**
 * 纯静态、没有自己存储路由的移植应用（只做 `/<name>/` 静态托管）。
 *
 * esp32sim / typewords 都是独立静态产物：前者是浏览器端 WebAssembly 模拟器，
 * 后者是 Nuxt 预构建 SPA；不需要 `/api/<name>/*` 文件存储接口，所以不放进
 * PORTED_APPS，避免无谓地注册一套用不上的存储路由。
 *
 * `spaFallback`：SPA 深层路由（如 /typewords/practice-words/1）在刷新时由
 * 服务端回落到该 HTML 文件；带静态资源扩展名的请求仍按 404 处理。
 */
export interface ServedStaticApp {
  name: string
  dist: string
  spaFallback?: string
}

export const STATIC_APPS: ReadonlyArray<ServedStaticApp> = [
  { name: 'esp32sim', dist: join(SERVER_DIR, 'public', 'apps', 'esp32sim') },
  { name: 'typewords', dist: join(SERVER_DIR, 'public', 'apps', 'typewords'), spaFallback: '200.html' },
  // 在线协作PPT（Bento Slides）：上游单文件产物，无自己的存储路由。
  { name: 'bento', dist: join(SERVER_DIR, 'public', 'apps', 'bento') },
  // 交互式电子电路学堂（Ohmwork）：上游是多页 SPA，产物里每个页面各有一份 HTML；
  // 未知/深层路径回落到 index.html，由前端路由（basename=/ohmwork）接手。
  { name: 'ohmwork', dist: join(SERVER_DIR, 'public', 'apps', 'ohmwork'), spaFallback: 'index.html' },
]

/** 宿主按 `/<name>/` 托管的所有独立静态应用。 */
export const SERVED_APPS: ReadonlyArray<ServedStaticApp> = [
  ...PORTED_APPS,
  ...STATIC_APPS,
]

export const IS_PROD = process.env.NODE_ENV === 'production'

/**
 * 单文件**硬**上限（字节）。**默认 0 = 不限。**
 *
 * 这个值原来默认 4GiB，用户直接问"上传文件为什么有限制，我不希望有限制"。
 * 它的问题是**该拦的没拦住、不该拦的拦了**：一个 5GB 的活动录像在 878GB 的
 * NAS 上完全放得下却被拒；而"循环上传把盘写满"这件事它根本挡不住 ——
 * 传 4 个大文件就够了。
 *
 * 所以默认关掉它，改由**磁盘余量守卫**（MIN_FREE_BYTES）来保护机器 ——
 * 那个才真的对应"别把盘写满"这个唯一需要保护的东西。
 *
 * 留这个开关是给"我就是想设个上限"的运维用的；设成大于 0 的值才会生效。
 */
export const MAX_UPLOAD_BYTES = envInt('WL_MAX_UPLOAD_BYTES', 0)

/**
 * 在线编辑器单次提交的内容上限（字节）。**默认 32MiB。**
 *
 * 这道上限和上传那边的取舍**不一样**：上传走分片、按磁盘余量守卫（见
 * MIN_FREE_BYTES），没有"单文件多大"这个概念；而在线编辑是一次性把整份文档
 * 从浏览器发回来，必须先落进内存才能算 sha256 再落盘 —— 所以这里需要一个
 * 明确的数字兜住"一个几十 MB 的表格把容器内存吃穿"。
 *
 * ⚠️ 它**不能**超过 index.ts 里 `application/octet-stream` 解析器的
 * bodyLimit（32MiB）：调大这个值却不调 bodyLimit，超限的请求会在解析器那一层
 * 被 Fastify 先拒掉，这里的中文提示根本没机会说出去。
 *
 * 32MiB 对社团文档是宽裕的：一个几千行带样式的 .xlsx 通常在 100KB-2MB。
 */
export const MAX_EDIT_BYTES = envInt('WL_MAX_EDIT_BYTES', 32 * 1024 * 1024)

/**
 * 上传后必须保留的磁盘余量（字节）。**默认 2GiB。**
 *
 * 这是取代"单文件上限"的那道闸门：上传前算一次
 * 「当前可用空间 − 这次要写的字节 ≥ 本值」，不满足就拒绝。
 *
 * 为什么必须留一截而不是"写满为止"：这台 NAS 上还跑着 SQLite、
 * Docker 日志、以及 fnOS 自己。把盘写满的连带后果是**整机级故障**
 * （数据库写不进去、系统服务起不来），不只是这个平台传不了文件。
 *
 * 设成 0 就完全关掉这道闸门 —— 不建议，除非你确知后果。
 */
export const MIN_FREE_BYTES = envInt('WL_MIN_FREE_BYTES', 2 * 1024 * 1024 * 1024)

/**
 * 健康检查判定"磁盘告急"的底线。
 *
 * 与上面的 MIN_FREE_BYTES 刻意分开、而且低得多：那个是"允许开始一次上传"的
 * 门槛（默认 2GB，留足一次大文件上传的空间），这里是"服务已经写不下了"。
 * 用同一个数字会让健康检查在磁盘还有 1.9GB 时就报红 —— 报得太早的红灯，
 * 大家两天就学会忽略了，而那正是健康检查要避免的命运。
 */
export const HEALTH_MIN_FREE_BYTES = envInt('WL_HEALTH_MIN_FREE_BYTES', 256 * 1024 * 1024)

/**
 * TLS 证书路径（用于健康检查算到期天数）。
 *
 * 只挂**对外证书**，不挂 server.key —— 应用容器每天在解析用户上传的文件，
 * 没有理由让它拿到站点私钥。证书本身是公开的（每个成员的设备里都装了一份
 * 签发它的根证书），读它是安全的。
 *
 * 开发机上没有这个文件是正常的：读不到就当"未知"，不判红。
 */
export const TLS_CERT_PATH = process.env.WL_TLS_CERT_PATH ?? '/certs/server.crt'

/**
 * 证书剩多少天开始"提醒"。
 *
 * 30 天不是随手取的：续证书要重跑 gen-certs.sh（根 CA 会复用，但服务器证书
 * 会重签），然后重启 caddy，再让成员重新拉一次 —— 这是需要提前约时间的操作，
 * 而不是"过期了再说"。默认值给了一个月，足够从容。
 */
export const CERT_WARN_DAYS = envInt('WL_CERT_WARN_DAYS', 30)

/** 会话有效期（天）。 */
export const SESSION_DAYS = envInt('WL_SESSION_DAYS', 30)

/** 站点名称，显示在桌面外壳与引导页上。 */
export const SITE_NAME = process.env.WL_SITE_NAME ?? '社团空间'

/** 工具模块总开关。默认开启，但具体工具是否可用取决于外部服务是否配置。 */
export const TOOLS_ENABLED = envFlag('WL_TOOLS_ENABLED', true)

/**
 * 外部重任务服务地址（可选）。
 *
 * 这些服务（LibreOffice 转换、PDF 处理）体积大、内存重，**不在本机跑**，
 * 部署时由 NAS 侧的容器按需拉起。未配置时对应工具在界面上显示为「未启用」，
 * 而不是静默失败 —— 这是评审团反复强调的一条：宁可显式告知，不能假装可用。
 */
export const CONVERT_SERVICE_URL = process.env.WL_CONVERT_SERVICE_URL ?? ''

/**
 * 会话签名密钥。
 *
 * 生产环境必须由 .env 提供（评审把「密钥进 git」列为 blocker，所以这里
 * 绝不硬编码默认值到生产路径）；开发环境若没提供就在数据目录里生成一个
 * 并持久化，保证重启后已登录的会话不会全部失效。
 */
export function loadSessionSecret(): Buffer {
  const fromEnv = process.env.WL_SESSION_SECRET
  if (fromEnv && fromEnv.length >= 32) return Buffer.from(fromEnv, 'utf8')

  if (IS_PROD) {
    // 生产环境拒绝降级：宁可启动失败，也不要用一个随机生成的临时密钥，
    // 否则每次重启都会把所有人踢下线，而且无人会注意到配置缺失。
    throw new Error(
      '生产环境必须设置 WL_SESSION_SECRET（至少 32 字符）。请通过 .env 提供，不要提交进 git。'
    )
  }

  const keyFile = join(DATA_DIR, '.dev-session-secret')
  if (existsSync(keyFile)) return Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'utf8')
  const generated = randomBytes(48).toString('base64url')
  mkdirSync(dirname(keyFile), { recursive: true })
  writeFileSync(keyFile, generated, { mode: 0o600 })
  return Buffer.from(generated, 'utf8')
}

/** 确保所有运行期目录存在。 */
export function ensureDirs(): void {
  for (const dir of [DATA_DIR, STORAGE_DIR, TMP_DIR]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  }
}

/** 把相对存储键解析成绝对路径，并拒绝逃逸出存储根的路径。 */
export function resolveStoragePath(storageKey: string): string {
  const abs = isAbsolute(storageKey) ? storageKey : join(STORAGE_DIR, storageKey)
  const normalized = resolve(abs)
  if (!normalized.startsWith(resolve(STORAGE_DIR))) {
    throw new Error(`存储路径越界: ${storageKey}`)
  }
  return normalized
}
