/**
 * 移植应用共用的文件存储接口。
 *
 * 移植进来的应用（records、documents）都是「一个人的一棵目录树 + 一堆小文件」，
 * 只是调用方式不同：数据表整块读写 JSON，文字处理器要列目录、改名、避重名。
 * 与其每个应用抄一份几乎一样的路由，不如在这里写一次，按应用名挂两套：
 *
 *   /api/records/...    ->  data/records/<userId>/...
 *   /api/documents/...  ->  data/documents/<userId>/...
 *
 * 客户端那一侧是各自的适配器（apps/records/src/data/club-backend.js 与
 * apps/documents/dev/puter-club.js），它们把各自的平台抽象（Records 的
 * `backend`、Documents 的 `puter.fs`）翻译成下面这几条 HTTP。
 *
 * | 方法 | 路径 | 用途 |
 * | --- | --- | --- |
 * | GET    | `/api/<name>/blob/*`   | 读文件（二进制原样） |
 * | PUT    | `/api/<name>/blob/*`   | 写文件，`?dedupe=1` 自动避重名、`?overwrite=0` 已存在则 409 |
 * | DELETE | `/api/<name>/blob/*`   | 删文件或整棵目录（幂等） |
 * | POST   | `/api/<name>/copy`     | `{ from, to }` 复制文件 |
 * | POST   | `/api/<name>/rename`   | `{ from, name }` 同目录改名 |
 * | GET    | `/api/<name>/list`     | `?path=` 列出目录一层 |
 * | GET    | `/api/<name>/stat`     | `?path=` 一个文件的元信息 |
 * | GET    | `/api/<name>/space`    | 这个人占了多少 |
 * | GET/PUT| `/api/<name>/kv/:key`  | 应用小设置（主题之类） |
 *
 * 三个刻意的取舍：
 *
 *  - **不做内容寻址、不进 nodes 表**。文件区那套是「有权限、可分享、可审计」的
 *    用户文件；应用的内部文件不是用户眼里的文件，混进去只会让文件管理器里
 *    多出一堆看不懂的路径。代价是这部分不参与文件区容量统计，所以单给 `/space`。
 *  - **路径一律服务端重算**。客户端传的是相对路径，服务端把它拼到
 *    `data/<name>/<当前用户>/` 之下并校验前缀；`..`、反斜杠、绝对路径在解析前
 *    就拒掉 —— 只在拼完再判断前缀的话，Windows 上大小写与盘符的差异会留缝隙。
 *  - **没有 uid**。Puter 的文件有跨改名的稳定 id，Documents 用它判断「文件被
 *    改名了，跟过去」。这里不造这个 id：造了也只是路径的哈希，改名就断，反而
 *    让上游以为能跟。上游在 uid 为空时是走「按路径判断」的老路（doc.js 的
 *    `_followMove` 第一行就 return false），行为正确只是少一个便利。
 */
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { roleAtLeast } from '../auth.ts'
import { DATA_DIR } from '../config.ts'
import {
  HttpError,
  assertDiskSpace,
  canRead,
  canWrite,
  deleteNode,
  getNode,
  openNodeStream,
  renameNode,
  replaceNodeContent,
} from '../files.ts'
import { requireUser } from './auth-guard.ts'

/** 单个文件上限。与全局 octet-stream 解析器的 32MB 对齐。 */
const MAX_FILE_BYTES = 32 * 1024 * 1024

/** 一个应用的文件根与 kv 根。kv 单独放，删应用数据不会连设置一起清掉。 */
const filesRoot = (name: string) => join(DATA_DIR, name)
const kvRoot = (name: string) => join(DATA_DIR, `${name}-kv`)

/**
 * 校验客户端给的相对路径。
 *
 * 拒绝一切"能跳出自己那棵树"的写法，且**先校验再拼接**：`resolve()` 之后
 * 再比较前缀，在 Windows 上要额外操心盘符大小写与 8.3 短名，容易漏。
 */
function safeRel(raw: string | undefined): string {
  let rel = raw ?? ''
  try {
    rel = decodeURIComponent(rel)
  } catch {
    throw new HttpError(400, '路径编码不正确')
  }
  if (!rel) throw new HttpError(400, '缺少路径')
  if (rel.includes('\0')) throw new HttpError(400, '路径无效')
  if (rel.startsWith('/') || rel.startsWith('\\')) throw new HttpError(400, '路径无效')
  if (rel.includes('\\')) throw new HttpError(400, '路径无效')
  const parts = rel.split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..') throw new HttpError(400, '路径无效')
  }
  return parts.join('/')
}

/** 拼出绝对路径，并再确认一次确实落在该用户自己的目录里。 */
function userPath(root: string, userId: string, rel: string): string {
  const base = join(root, userId)
  const abs = resolve(base, rel)
  if (abs !== base && !abs.startsWith(base + sep)) throw new HttpError(400, '路径无效')
  return abs
}

/** 元信息。客户端的 `stat` / `write` / `list` 都吃这一种形状。 */
interface Item {
  name: string
  path: string
  size: number
  modified: number
  isDir: boolean
}

function item(rel: string, info: { size: number; mtimeMs: number }, isDir: boolean): Item {
  return { name: basename(rel), path: rel, size: info.size, modified: Math.round(info.mtimeMs), isDir }
}

/**
 * 找一个不撞名的名字：`报告.docx` 已存在时给 `报告 (1).docx`。
 *
 * 在服务端做而不是让客户端先列目录再挑：客户端那套是「列一次、比一次、写一次」，
 * 两个人同时新建同名文档时仍会撞。这里用 `wx` 标志原子创建，撞了就再试下一个。
 */
async function dedupeWrite(abs: string, data: Buffer): Promise<{ abs: string; size: number; modified: number }> {
  const ext = extname(abs)
  const stem = abs.slice(0, abs.length - ext.length)
  for (let n = 0; n < 500; n++) {
    const candidate = n === 0 ? abs : `${stem} (${n})${ext}`
    try {
      await mkdir(dirname(candidate), { recursive: true })
      // wx = 只在不存在时创建，撞名由文件系统判，不靠先查再写。
      await writeFile(candidate, data, { flag: 'wx' })
      const info = await stat(candidate)
      return { abs: candidate, size: info.size, modified: Math.round(info.mtimeMs) }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new HttpError(409, '同名文件过多')
}

/** 递归统计一个人的占用。应用数据是几十上百个小文件，不值得为它建索引表。 */
async function dirSize(dir: string): Promise<number> {
  let total = 0
  let entries: Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const abs = join(dir, entry.name)
    try {
      if (entry.isDirectory()) total += await dirSize(abs)
      else total += (await stat(abs)).size
    } catch {
      /* 统计期间被删掉的文件跳过即可 */
    }
  }
  return total
}

const copySchema = z.object({ from: z.string().min(1), to: z.string().min(1) })
const renameSchema = z.object({ from: z.string().min(1), name: z.string().min(1).max(255) })

/**
 * kv 的键会被拼进文件名，只允许一个保守集合。
 *
 * 比旧版宽了一档：contacts 的键是 `contact:<uuid>`、calendar 是
 * `wk:<id>:handle:<…>`，键里带**冒号**；一些键还带 `@` / `.`（邮件地址、
 * 设置名）。这些字符在 Windows / Linux 的文件名里都合法，唯独要防的是
 * 路径分隔与目录穿越：禁 `/` `\`，禁 `..` 串。
 */
function kvKey(req: FastifyRequest): string {
  const raw = String((req.params as { key?: string }).key ?? '')
  if (raw.length > 150 || !/^[A-Za-z0-9_.:@~-]+$/.test(raw) || raw.includes('..')) {
    throw new HttpError(400, '设置项名称不合法')
  }
  return raw
}

/** 把 `?path=` 读成一个相对路径（list / stat 用查询串，因为路径里可能有斜杠）。 */
function queryPath(req: FastifyRequest): string {
  const raw = (req.query as { path?: string } | undefined)?.path
  if (raw === undefined || raw === '') throw new HttpError(400, '缺少路径')
  return safeRel(raw)
}

const wildcard = (req: FastifyRequest): string => safeRel((req.params as { '*'?: string })['*'])

/**
 * 虚拟前缀：`@node/<文件id>/<名字>` **直通用户文件区的真实文件**。
 *
 * 为什么需要它：文件管理器里双击一份 `报告.docx` 时，用户心里那是**同一个文件**，
 * 不是"导出一份进编辑器"。而移植应用的存储层只认相对路径（`Documents/报告.docx`
 * 落在 `data/documents/<userId>/` 下），那棵树和文件区（内容寻址 + nodes 表 +
 * 权限 + 分享）是两套东西。
 *
 * 两条路都能让"双击能打开"，但代价不同：
 *
 *  - 复制一份进应用目录再打开：文件区里那份**再也不是被编辑的那份**，
 *    用户改完保存，文件管理器里看到的还是老内容 —— 除非再同步回去，而同步
 *    什么时候做、冲突怎么办，会变成第二个协作问题。
 *  - 用 id 直通（这里选的）：应用读写的就是那个 node 本身，保存走
 *    `replaceNodeContent`（原地改写、内容寻址、旧 blob 引用计数归零），
 *    文件管理器里立刻是新内容，名字、位置、权限、分享全都不变。
 *
 * 路径里带名字只是为了 `fs.stat` 有东西可显示 —— **解析只认 id**，
 * 名字改了也不会失联（这正是 Puter 用 uid 而不用路径的原因）。
 */
const NODE_PREFIX = '@node/'

/** 把 `@node/<id>/<名字>` 拆成 id 与剩余部分；不是这种路径就返回 null。 */
function asNodePath(rel: string): { id: string; rest: string } | null {
  if (!rel.startsWith(NODE_PREFIX)) return null
  const tail = rel.slice(NODE_PREFIX.length)
  const slash = tail.indexOf('/')
  const id = slash === -1 ? tail : tail.slice(0, slash)
  if (!id) throw new HttpError(400, '文件标识缺失')
  return { id, rest: slash === -1 ? '' : tail.slice(slash + 1) }
}

/** 直通路径的规范写法。用节点**当前**的名字，改名后客户端能跟着走。 */
const nodeRel = (id: string, name: string): string => `${NODE_PREFIX}${id}/${name}`

/**
 * 给一个应用挂上一整套存储接口。
 *
 * @param name 应用名，同时是 URL 前缀与 `data/` 下的目录名。
 */
export function registerAppStorage(app: FastifyInstance, name: string): void {
  const FILES = filesRoot(name)
  const KV = kvRoot(name)
  const base = `/api/${name}`

  /** 绝对路径 → 相对路径（统一正斜杠，客户端只认这种）。 */
  const relOf = (userId: string, abs: string): string =>
    abs.slice(join(FILES, userId).length + 1).replace(/\\/g, '/')

  /**
   * 读文件。文本与二进制走同一条路：原样返回字节，客户端各自取需要的形态
   * （`res.text()` / `res.blob()`）。`x-modified` / `x-size` 让 `stat` 也能走
   * 同一个路由（HEAD 由 Fastify 自动补，见下面的说明）。
   */
  app.get(`${base}/blob/*`, async (req, reply) => {
    const user = requireUser(req)
    const rel = wildcard(req)

    // 直通用户文件区的真实文件（见 NODE_PREFIX 的说明）。
    const viaNode = asNodePath(rel)
    if (viaNode) {
      const node = getNode(viaNode.id)
      if (!node || node.deleted_at || node.kind !== 'file') {
        return reply.code(404).send({ error: '文件不存在' })
      }
      if (!canRead(node, user.id, roleAtLeast(user.role, 'admin'))) {
        throw new HttpError(403, '没有读取这个文件的权限')
      }
      return reply
        .header('content-type', 'application/octet-stream')
        .header('x-modified', String(node.updated_at))
        .header('x-size', String(node.size))
        .header('cache-control', 'no-store')
        .send(openNodeStream(node))
    }

    const abs = userPath(FILES, user.id, rel)
    let info: Awaited<ReturnType<typeof stat>>
    try {
      info = await stat(abs)
    } catch {
      return reply.code(404).send({ error: '文件不存在' })
    }
    if (!info.isFile()) return reply.code(404).send({ error: '文件不存在' })
    const body = await readFile(abs)
    return reply
      .header('content-type', 'application/octet-stream')
      .header('x-modified', String(Math.round(info.mtimeMs)))
      .header('x-size', String(info.size))
      .header('cache-control', 'no-store')
      .send(body)
  })

  /**
   * HEAD 不单独注册：Fastify 5 会给每个 GET 路由自动补一条 HEAD，再写一条
   * `app.head(...)` 会在启动时抛 FST_ERR_DUPLICATED_ROUTE。上面那条已经带了
   * `x-modified` / `x-size`，够用。
   */

  /**
   * 写文件。
   *
   * `?dedupe=1`：撞名就换一个（Documents 新建文档时用，避免"新建"覆盖旧稿）。
   * `?overwrite=0`：撞名就 409（客户端自己决定怎么办）。
   * 默认：直接覆盖（数据表整块保存的语义）。
   */
  app.put(`${base}/blob/*`, { bodyLimit: MAX_FILE_BYTES }, async (req, reply) => {
    const user = requireUser(req)
    const rel = wildcard(req)
    const body = req.body
    if (!Buffer.isBuffer(body)) throw new HttpError(415, '请以 application/octet-stream 提交内容')
    if (body.byteLength > MAX_FILE_BYTES) throw new HttpError(413, '单个文件超过 32MB')

    // 保存回用户文件区：同一个 node 原地改写（id / 名字 / 位置 / 权限都不变），
    // 所以文件管理器里立刻能看到新内容。`?dedupe` 与 `?overwrite` 在这里无意义：
    // 目标已经由 id 指定，不存在"撞名"这回事。
    const viaNode = asNodePath(rel)
    if (viaNode) {
      const node = getNode(viaNode.id)
      if (!node || node.deleted_at || node.kind !== 'file') {
        return reply.code(404).send({ error: '文件不存在' })
      }
      if (!canWrite(node, user.id, roleAtLeast(user.role, 'admin'))) {
        throw new HttpError(403, '只能修改自己上传的内容')
      }
      // 与上传/编辑保存同一道守卫：写完盘上必须还留有余量。
      await assertDiskSpace(body.byteLength)
      const { node: updated } = await replaceNodeContent(node, body)
      return item(nodeRel(updated.id, updated.name), {
        size: updated.size,
        mtimeMs: updated.updated_at,
      }, false)
    }

    const abs = userPath(FILES, user.id, rel)

    const q = req.query as { dedupe?: string; overwrite?: string } | undefined
    if (q?.dedupe === '1') {
      const written = await dedupeWrite(abs, body)
      // 换名之后路径变了，返回的必须是**实际落盘的那个**：客户端拿它当文件名，
      // 回一个原名会让它在下次保存时把新名字又写回旧名字。
      const actualRel = relOf(user.id, written.abs)
      return {
        name: basename(actualRel),
        path: actualRel,
        size: written.size,
        modified: written.modified,
        isDir: false,
      } satisfies Item
    }

    if (q?.overwrite === '0') {
      try {
        await stat(abs)
        return reply.code(409).send({ error: '同名文件已存在' })
      } catch {
        /* 不存在，继续写 */
      }
    }

    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, body)
    const info = await stat(abs)
    return item(rel, { size: info.size, mtimeMs: info.mtimeMs }, false)
  })

  /** 删文件或整个目录。不存在也算成功（客户端的两处 remove 都是幂等的）。 */
  app.delete(`${base}/blob/*`, async (req, reply) => {
    const user = requireUser(req)
    const rel = wildcard(req)

    // 在应用里删掉一份从文件管理器打开的文件 = 删掉文件区里那份。
    // 这不只是"顺手"：不这么做的话应用会以为自己删成功了，而文件管理器里
    // 那份还在，两边从此各说各话。
    const viaNode = asNodePath(rel)
    if (viaNode) {
      const node = getNode(viaNode.id)
      if (!node || node.deleted_at) return reply.code(204).send()
      if (!canWrite(node, user.id, roleAtLeast(user.role, 'admin'))) {
        throw new HttpError(403, '只能删除自己上传的文件')
      }
      await deleteNode(node.id)
      return reply.code(204).send()
    }

    const abs = userPath(FILES, user.id, rel)
    await rm(abs, { recursive: true, force: true })
    return reply.code(204).send()
  })

  app.post(`${base}/copy`, async (req, reply) => {
    const user = requireUser(req)
    const body = copySchema.parse(req.body ?? {})
    const from = userPath(FILES, user.id, safeRel(body.from))
    const to = userPath(FILES, user.id, safeRel(body.to))
    try {
      await stat(from)
    } catch {
      return reply.code(404).send({ error: '源文件不存在' })
    }
    await mkdir(dirname(to), { recursive: true })
    await copyFile(from, to)
    return reply.code(204).send()
  })

  /** 同目录改名。Documents 的「另存为 / 重命名」用它。 */
  app.post(`${base}/rename`, async (req, reply) => {
    const user = requireUser(req)
    const body = renameSchema.parse(req.body ?? {})
    if (body.name.includes('/') || body.name.includes('\\') || body.name === '.' || body.name === '..') {
      throw new HttpError(400, '文件名不合法')
    }
    const fromRel = safeRel(body.from)

    // 直通路径下的改名 = 改文件区里那个 node 的名字（同目录、不覆盖，
    // 由 renameNode 自己判重名并抛 409）。
    const viaNode = asNodePath(fromRel)
    if (viaNode) {
      const node = getNode(viaNode.id)
      if (!node || node.deleted_at) return reply.code(404).send({ error: '文件不存在' })
      if (!canWrite(node, user.id, roleAtLeast(user.role, 'admin'))) {
        throw new HttpError(403, '只能修改自己上传的文件')
      }
      const updated = renameNode(node.id, body.name)
      return item(nodeRel(updated.id, updated.name), {
        size: updated.size,
        mtimeMs: updated.updated_at,
      }, updated.kind !== 'file')
    }

    const from = userPath(FILES, user.id, fromRel)
    const toRel = fromRel.slice(0, fromRel.length - basename(fromRel).length) + body.name
    const to = userPath(FILES, user.id, toRel)
    try {
      await stat(from)
    } catch {
      return reply.code(404).send({ error: '文件不存在' })
    }
    // 改名不覆盖：目标已存在就 409，让客户端问用户。静默覆盖会丢一份稿子。
    try {
      await stat(to)
      return reply.code(409).send({ error: '同名文件已存在' })
    } catch {
      /* 目标不存在，继续 */
    }
    await rename(from, to)
    const info = await stat(to)
    return item(toRel, { size: info.size, mtimeMs: info.mtimeMs }, info.isDirectory())
  })

  /**
   * 列目录一层。
   *
   * 目录不存在时返回 404 而不是空数组：客户端（Documents 的 `listFiles`）要靠
   * 这个区分"还没建目录"和"目录是空的"，两者对它的处理不同（前者会静默跳过）。
   */
  app.get(`${base}/list`, async (req, reply) => {
    const user = requireUser(req)
    const rel = queryPath(req)
    const abs = userPath(FILES, user.id, rel)
    let entries: Dirent[]
    try {
      entries = await readdir(abs, { withFileTypes: true })
    } catch {
      return reply.code(404).send({ error: '目录不存在' })
    }
    const items: Item[] = []
    for (const entry of entries) {
      try {
        const info = await stat(join(abs, entry.name))
        items.push(item(`${rel}/${entry.name}`, { size: info.size, mtimeMs: info.mtimeMs }, info.isDirectory()))
      } catch {
        /* 列目录期间被删掉的条目跳过 */
      }
    }
    // 目录在前、同类按名字排：客户端还会自己按修改时间排，这里只保证顺序稳定。
    items.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1))
    return { items }
  })

  /** 一个文件的元信息。不存在是 404（客户端的 `stat` 据此返回 null）。 */
  app.get(`${base}/stat`, async (req, reply) => {
    const user = requireUser(req)
    const rel = queryPath(req)

    const viaNode = asNodePath(rel)
    if (viaNode) {
      const node = getNode(viaNode.id)
      if (!node || node.deleted_at) return reply.code(404).send({ error: '文件不存在' })
      if (!canRead(node, user.id, roleAtLeast(user.role, 'admin'))) {
        throw new HttpError(403, '没有读取这个文件的权限')
      }
      return item(nodeRel(node.id, node.name), {
        size: node.size,
        mtimeMs: node.updated_at,
      }, node.kind !== 'file')
    }

    const abs = userPath(FILES, user.id, rel)
    try {
      const info = await stat(abs)
      return item(rel, { size: info.size, mtimeMs: info.mtimeMs }, info.isDirectory())
    } catch {
      return reply.code(404).send({ error: '文件不存在' })
    }
  })

  /** 这个人在这个应用里占了多大。前端只用来显示一行"已用 x MB"。 */
  app.get(`${base}/space`, async (req) => {
    const user = requireUser(req)
    const used = await dirSize(join(FILES, user.id))
    let total: number | null = null
    try {
      const fs = await statfs(DATA_DIR)
      total = Number(fs.blocks) * Number(fs.bsize)
    } catch {
      /* 拿不到磁盘容量就只报已用 */
    }
    return { used, total }
  })

  /**
 * 键 → 落盘文件名。
 *
 * 键里有冒号（`contact:<uuid>`、`wk:<id>:handle:<…>`），而 **Windows 的文件名
 * 不允许冒号** —— 直接 `${key}.json` 在 NTFS 上会变成 ADS 流：写入"成功"、
 * 单键读写都正常，唯独 readdir 列不出它，`kv.list` 就会静默丢数据。
 * encodeURIComponent 不转义 `:`（URI 保留字符），所以这里手动补一刀；
 * `%` 本身先被编码，往返可逆。旧数据（无冒号的键）文件名不变，平滑兼容。
 */
const kvFile = (key: string): string => `${encodeURIComponent(key).replace(/:/g, '%3A')}.json`

/** 小设置：一次一组，整组读写。 */
  app.get(`${base}/kv/:key`, async (req, reply) => {
    const user = requireUser(req)
    const key = kvKey(req)
    try {
      const text = await readFile(join(KV, user.id, kvFile(key)), 'utf8')
      return { value: JSON.parse(text) }
    } catch {
      return reply.code(404).send({ error: '没有这个设置' })
    }
  })

  app.put(`${base}/kv/:key`, async (req) => {
    const user = requireUser(req)
    const key = kvKey(req)
    const body = z.object({ value: z.unknown() }).parse(req.body ?? {})
    const dir = join(KV, user.id)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, kvFile(key)), JSON.stringify(body.value ?? null))
    return { ok: true }
  })

  /**
   * 列出这个人的全部 kv 条目（垫片的 `kv.list(pattern)` 在客户端过滤）。
   *
   * 为什么不做 glob：个人规模是几十到几百条，一次 `readdir` + 读文件就够；
   * 通配符语义留给客户端，服务端只保证"全量、键排序稳定"。值为 null 的
   * 条目不返回 —— 旧版垫片的 del 是"写 null"，升级前的残留不该出现在列表里。
   */
  app.get(`${base}/kv`, async (req) => {
    const user = requireUser(req)
    const dir = join(KV, user.id)
    let names: string[]
    try {
      names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort()
    } catch {
      return { items: [] }
    }
    const items: { key: string; value: unknown }[] = []
    for (const name of names) {
      try {
        const value = JSON.parse(await readFile(join(dir, name), 'utf8'))
        if (value === null) continue
        items.push({ key: decodeURIComponent(name.slice(0, -'.json'.length)), value })
      } catch {
        /* 单条坏了跳过，别让一个烂文件拖死整个列表 */
      }
    }
    return { items }
  })

  /** 删除一条。不存在也算成功（幂等，与 blob 的删除语义一致）。 */
  app.delete(`${base}/kv/:key`, async (req) => {
    const user = requireUser(req)
    const key = kvKey(req)
    await rm(join(KV, user.id, kvFile(key)), { force: true })
    return { ok: true }
  })
}
