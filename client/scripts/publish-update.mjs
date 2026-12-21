/**
 * 把一次签名后的客户端构建整理成 NAS 更新源目录。
 *
 * 前置：
 *   TAURI_SIGNING_PRIVATE_KEY=D:/wl-deploy-scripts/wl-updater.key \
 *   TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npx tauri build
 *
 * 用法：
 *   node scripts/publish-update.mjs --out <目录> [--notes "更新说明"]
 *
 * 产物目录里会得到：
 *   club-space_<version>_x64-setup.exe
 *   manifest.json   （服务端 /api/client/update 读取的清单）
 * 把整个目录内容上传到 NAS 的 /vol1/docker/wl-club/data/updates/ 即可。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const clientRoot = resolve(here, '..')

function arg(name, fallback = '') {
  const idx = process.argv.indexOf(name)
  return idx >= 0 ? (process.argv[idx + 1] ?? fallback) : fallback
}

const conf = JSON.parse(readFileSync(join(clientRoot, 'src-tauri', 'tauri.conf.json'), 'utf8'))
const version = conf.version
const bundleDir = join(clientRoot, 'src-tauri', 'target', 'release', 'bundle', 'nsis')
const sourceExe = join(bundleDir, `社团空间_${version}_x64-setup.exe`)
const sourceSig = `${sourceExe}.sig`

if (!existsSync(sourceExe) || !existsSync(sourceSig)) {
  console.error(`未找到 ${version} 的签名安装包：\n  ${sourceExe}\n  ${sourceSig}\n请先用 TAURI_SIGNING_PRIVATE_KEY 跑 npx tauri build。`)
  process.exit(1)
}

const outDir = resolve(arg('--out', join(clientRoot, 'updates-out')))
const notes = arg('--notes', `社团空间客户端 v${version}`)
const file = `club-space_${version}_x64-setup.exe`
mkdirSync(outDir, { recursive: true })
copyFileSync(sourceExe, join(outDir, file))

const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  file,
  signature: readFileSync(sourceSig, 'utf8').trim(),
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(`已发布清单到 ${outDir}`)
console.log(`  ${file} (${(readFileSync(sourceExe).length / 1024 / 1024).toFixed(2)} MB)`)
console.log(`  version=${version}`)
