#!/usr/bin/env node
/**
 * 让 Nuxt 静态产物适配生产 Caddy CSP（script-src 'self' 'wasm-unsafe-eval'）：
 *  1. 把 importmap 中的 `#entry` 说明符直接改写为相对入口 chunk 路径，并移除内联 importmap；
 *  2. 把内联的 `window.__NUXT__ = ...` 等可执行 <script> 抽成同源外部脚本；
 *  3. 保留 type="application/json" 数据块（不执行，无需 CSP 放行）。
 * 用法：node scripts/postprocess-static.mjs .output/public /typewords/
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const root = path.resolve(process.argv[2] || '.output/public')
const base = '/typewords/'
const assetsUrl = `${base}_nuxt/`
const assetsDir = path.join(root, '_nuxt')

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const htmlFiles = walk(root).filter((f) => f.endsWith('.html'))
let entryFile = null
for (const f of htmlFiles) {
  const html = fs.readFileSync(f, 'utf8')
  const m = html.match(/<script[^>]+type=["']module["'][^>]+src=["']([^"']*\/_nuxt\/[^"']+)["']/)
  if (m) {
    entryFile = m[1].slice(m[1].lastIndexOf('/') + 1)
    break
  }
}
if (!entryFile) throw new Error('postprocess: cannot find module entry chunk')

let patchedJs = 0
for (const f of walk(assetsDir).filter((f) => f.endsWith('.js') || f.endsWith('.mjs'))) {
  const src = fs.readFileSync(f, 'utf8')
  if (!src.includes('#entry')) continue
  const next = src.replace(/(["'])#entry\1/g, (_, q) => `${q}./${entryFile}${q}`)
  if (next !== src) {
    fs.writeFileSync(f, next)
    patchedJs++
  }
}

let extracted = 0
let removedImportmaps = 0
for (const f of htmlFiles) {
  let html = fs.readFileSync(f, 'utf8')
  html = html.replace(/<script\b[^>]*\btype=["']importmap["'][^>]*>[\s\S]*?<\/script>/gi, () => {
    removedImportmaps++
    return ''
  })
  html = html.replace(/<script([^>]*)>([\s\S]*?)<\/script>/gi, (match, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs)) return match
    if (/\btype\s*=\s*["']application\/json["']/i.test(attrs)) return match
    if (!body.trim()) return ''
    const type = /\btype\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]
    const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12)
    const name = `inline-${hash}.js`
    const outPath = path.join(assetsDir, name)
    if (!fs.existsSync(outPath)) fs.writeFileSync(outPath, body)
    extracted++
    return `<script${type ? ` type="${type}"` : ''} src="${assetsUrl}${name}"></script>`
  })
  fs.writeFileSync(f, html)
}

// 校验：不再有内联可执行脚本 / importmap / #entry 引用
const leftovers = []
for (const f of htmlFiles) {
  const html = fs.readFileSync(f, 'utf8')
  if (/<script(?![^>]*\bsrc=)(?![^>]*application\/json)[^>]*>/i.test(html)) leftovers.push(path.relative(root, f))
  if (/from\s*["']#entry["']/.test(html)) leftovers.push(path.relative(root, f) + ' (#entry)')
}
if (leftovers.length) throw new Error(`postprocess: inline script remains in ${leftovers.slice(0, 5).join(', ')}`)
console.log(`postprocess: patched ${patchedJs} js chunks, removed ${removedImportmaps} importmaps, extracted ${extracted} inline scripts, entry=${entryFile}`)
