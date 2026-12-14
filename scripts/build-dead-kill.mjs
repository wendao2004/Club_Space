/**
 * 把 dead_kill 游戏产物同步进宿主仓库（WebLearning）。
 *
 * 为什么需要这个脚本（而不是直接相对路径 import）：
 * 游戏本体在 E: 盘、宿主在 D: 盘，跨盘的物理相对路径 import 在 Windows 上
 * 不存在（'../dead_kill/...' 从 D: 出发只会解析到 D:/dead_kill）。所以游戏
 * 服务端用 esbuild 打成单文件放进来（server/vendor/dead-kill/game.mjs），
 * 前端产物直接复制到 server/public/dead-kill/。
 *
 * 三步：
 *   1. 构建客户端（不传 --base：vite.config.ts 里 base 是 './'，产物是相对路径，
 *      放到任意子前缀下都能用）
 *   2. dist -> server/public/dead-kill/
 *   3. server/src/game.ts -> server/vendor/dead-kill/game.mjs（rapier 保持外部依赖）
 *
 * 用法: node scripts/build-dead-kill.mjs
 * 环境变量: DK_SRC  游戏仓库路径（默认 E:/GithubProject/dead_kill）
 */
import { spawnSync } from 'node:child_process'
import { cp, rm, mkdir, readdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOST_ROOT = resolve(HERE, '..')
const DK_ROOT = resolve(process.env.DK_SRC ?? 'E:/GithubProject/dead_kill')

const CLIENT_DIR = join(DK_ROOT, 'client')
const CLIENT_DIST = join(CLIENT_DIR, 'dist')
const PUBLIC_DIR = join(HOST_ROOT, 'server', 'public', 'dead-kill')
const VENDOR_DIR = join(HOST_ROOT, 'server', 'vendor', 'dead-kill')

console.log('game source :', DK_ROOT)

// --- 1. 构建客户端 -------------------------------------------------------
const viteBin = join(CLIENT_DIR, 'node_modules', 'vite', 'bin', 'vite.js')
console.log('\n[1/3] vite build')
const vite = spawnSync(process.execPath, [viteBin, 'build'], {
  cwd: CLIENT_DIR,
  stdio: 'inherit',
})
if (vite.status !== 0) {
  console.error('vite build 失败，退出码', vite.status)
  process.exit(1)
}

// --- 2. 复制静态产物 -----------------------------------------------------
console.log('\n[2/3] copy', CLIENT_DIST, '->', PUBLIC_DIR)
await rm(PUBLIC_DIR, { recursive: true, force: true })
await mkdir(PUBLIC_DIR, { recursive: true })
await cp(CLIENT_DIST, PUBLIC_DIR, { recursive: true })
// sourcemap 有几 MB，静态服务用不到，别塞进部署产物里。
for (const file of await readdir(PUBLIC_DIR, { recursive: true })) {
  if (file.endsWith('.map')) await rm(join(PUBLIC_DIR, file), { force: true })
}

// 自检：资源必须是相对路径（vite base: './'）。绝对路径只会在根路径部署下正确，
// 放到 /dead-kill/ 下就 404 一片。
const html = await readFile(join(PUBLIC_DIR, 'index.html'), 'utf8')
const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1])
const absolute = refs.filter((u) => u.startsWith('/'))
if (absolute.length > 0) {
  console.error('index.html 里有绝对路径资源（会导致 /dead-kill/ 下 404）:', absolute)
  process.exit(1)
}
console.log('      资源引用', refs.length, '条，全部相对路径')

// --- 3. 打包游戏服务端 ---------------------------------------------------
console.log('\n[3/3] esbuild', join(DK_ROOT, 'server', 'src', 'game.ts'))
await mkdir(VENDOR_DIR, { recursive: true })
await build({
  entryPoints: [join(DK_ROOT, 'server', 'src', 'game.ts')],
  outfile: join(VENDOR_DIR, 'game.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  // rapier 自带 wasm，留在宿主 node_modules 里（server/package.json 有同名依赖），
  // 打进 bundle 只会得到一个几 MB 的 base64 blob，加载还更慢。
  external: ['@dimforge/rapier3d-compat'],
  legalComments: 'none',
  logLevel: 'warning',
})
console.log('      完成 -> server/vendor/dead-kill/game.mjs')
