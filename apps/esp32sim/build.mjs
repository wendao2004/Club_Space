/**
 * esp32sim 的「构建」：它本身就是一套纯静态页面 + 预构建 WASM，不需要 Vite。
 *
 * 这里只做一件事：把 apps/esp32sim/web 快照原样复制到
 * server/public/apps/esp32sim，交给服务端按 /esp32sim/ 前缀托管。
 * 和其它移植应用共用同一个约定（产物落在 server/public/apps/<name>/），
 * 这样 Docker 镜像只需要拷 server 这一棵树。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = join(here, 'web')
const dest = resolve(here, '../../server/public/apps/esp32sim')

const required = [
  'index.html',
  'run.html',
  'emu.js',
  'wasm/worker.js',
  'wasm/esp32sim.wasmfw',
  'wasm/fw/demos.json',
  'wasm/fw/esp32s3_rev0_rom.elf',
  'vendor/xterm/xterm.js',
  'vendor/xterm/xterm.css',
]
for (const rel of required) {
  if (!existsSync(join(src, rel))) {
    throw new Error(`[esp32sim] 缺少运行时资源：web/${rel}`)
  }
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
console.log(`[esp32sim] 已复制到 server/public/apps/esp32sim（${files} 个文件，${(bytes / 1024 / 1024).toFixed(1)} MB）`)
