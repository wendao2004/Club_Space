/**
 * TypeWords 的「构建」：上游是 Nuxt 4 SPA，依赖很多；为避免在 NAS / Docker 内重复
 * 安装 Nuxt 依赖，这里直接复制随仓库提交的预构建静态产物 `web/` 到
 * server/public/apps/typewords，由服务端按 /typewords/ 前缀托管。
 *
 * 重新构建方式见 apps/typewords/README.md（在 upstream/ 中 pnpm generate +
 * postprocess-static.mjs，再把 .output/public 覆盖到 web/）。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = join(here, 'web')
const dest = resolve(here, '../../server/public/apps/typewords')

const required = ['index.html', '200.html', 'words/index.html', '_nuxt', 'dicts/en/word/CET4_T.json', 'list/word.json']
for (const rel of required) {
  if (!existsSync(join(src, rel))) throw new Error(`[typewords] 缺少静态产物：web/${rel}`)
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
console.log(`[typewords] 已复制到 server/public/apps/typewords（${files} 个文件，${(bytes / 1024 / 1024).toFixed(1)} MB）`)
