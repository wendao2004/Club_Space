/**
 * Ohmwork 的「构建」：上游是 React 19 + Vite 的多页 SPA（64 节课的 MDX、交互组件、
 * three.js 立体板子与 64 段配音，依赖很多且带一个 GitHub release 的 jim-learn 包）。
 * 为避免在 NAS / Docker 里重复安装这一大堆依赖，这里直接复制随仓库提交的预构建静态产物
 * `web/` 到 server/public/apps/ohmwork，由服务端按 /ohmwork/ 前缀托管。
 *
 * 重新构建方式见 apps/ohmwork/README.md（在 upstream 源码里打上 upstream.patch 后
 * npm run build，再把 dist/ 覆盖到 web/）。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = join(here, 'web')
const dest = resolve(here, '../../server/public/apps/ohmwork')

const required = [
  'index.html',
  '404.html',
  'theme-init.js',
  'assets',
  'learn/basics/index.html',
  'lesson-source/basics/ohms-law.txt',
]
for (const rel of required) {
  if (!existsSync(join(src, rel))) throw new Error(`[ohmwork] 缺少静态产物：web/${rel}`)
}

rmSync(dest, { recursive: true, force: true })
mkdirSync(dest, { recursive: true })
cpSync(src, dest, { recursive: true })

let files = 0
let bytes = 0
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) walk(p)
    else {
      files++
      bytes += statSync(p).size
    }
  }
}
walk(dest)
console.log(`[ohmwork] 已复制到 server/public/apps/ohmwork（${files} 个文件，${(bytes / 1024 / 1024).toFixed(1)} MB）`)
