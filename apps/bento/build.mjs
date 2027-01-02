/**
 * Bento Slides（在线协作PPT）的「构建」：上游产物是一份自包含的单文件 HTML
 * （Bento_Slides.bento.html），不需要 Vite 再打包。
 *
 * 这里只做一件事：把 apps/bento/web 原样复制到 server/public/apps/bento，
 * 交给服务端按 /bento/ 前缀托管（与 esp32sim / typewords 同一个约定）。
 */
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = join(here, 'web')
const dest = resolve(here, '../../server/public/apps/bento')

if (!existsSync(join(src, 'index.html'))) {
  throw new Error('[bento] 缺少产物：web/index.html（上游 Bento_Slides.bento.html）')
}

rmSync(dest, { recursive: true, force: true })
mkdirSync(dest, { recursive: true })
cpSync(src, dest, { recursive: true })

const size = statSync(join(dest, 'index.html')).size
console.log(`[bento] 已复制到 server/public/apps/bento（index.html ${(size / 1024).toFixed(0)} KB）`)
