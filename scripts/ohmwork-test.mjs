/**
 * 电子电路学堂（/ohmwork/，Ohmwork）静态应用冒烟测试。
 *
 * 它没有自己的服务端 API：验证服务端正确托管预构建产物、托管前缀 /ohmwork/ 生效
 * （资源、深层路由、英文页、助教用的课文原文都可取）、页面不依赖外网脚本/样式、
 * 没有内联脚本与内联事件属性（可通过生产严格 CSP），并且 /ohmwork/* 的 CSP 例外
 * 只放开 DeepSeek 直连、script-src 不比默认策略宽。
 *
 * 真正的课程渲染与交互由浏览器测试 / 人工验证覆盖（本套件只做静态与 HTTP 层检查）。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

let passed = 0
let failed = 0
const ok = (name, extra = '') => { passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}\x1b[0m` : ''}`) }
const bad = (name, detail) => { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`) }
const assert = (cond, name, detail = '') => (cond ? ok(name, detail) : bad(name, detail || '断言失败'))

async function get(path) {
  return fetch(`${BASE}${path}`)
}

/**
 * 是否真的会去外网取资源：script[src]、img[src]、以及 rel 属于加载类的 link[href]。
 * `rel=canonical` / `rel=alternate`（hreflang）与 og:* 是页面元数据，浏览器不请求，不算。
 */
function loadsExternalResource(html) {
  if (/<(?:script|img)[^>]+\bsrc=["']https?:\/\//i.test(html)) return true
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/\bhref=["']https?:\/\//i.test(tag)) continue
    const rel = (tag.match(/\brel=["']([^"']+)["']/i)?.[1] ?? '').toLowerCase()
    if (rel === 'canonical' || rel === 'alternate') continue
    return true
  }
  return false
}

console.log('\n【电子电路学堂（Ohmwork）静态应用】')

{
  const redirect = await fetch(`${BASE}/ohmwork`, { redirect: 'manual' })
  assert(redirect.status === 301 || redirect.status === 302, '不带斜杠时重定向', String(redirect.status))

  const res = await get('/ohmwork/')
  const html = await res.text()
  assert(res.status === 200, '页面可访问：/ohmwork/', String(res.status))
  assert(/text\/html/i.test(res.headers.get('content-type') ?? ''), 'Content-Type 是 text/html', res.headers.get('content-type') ?? '')
  assert(html.includes('<title>Ohmwork · 交互式电子电路学堂</title>'), '首页标题正确')
  assert(html.includes('src="/ohmwork/theme-init.js"'), '主题引导脚本已外置并带 /ohmwork/ 前缀')
  assert(html.includes('href="/ohmwork/favicon.svg"'), '静态资源带 /ohmwork/ 前缀')

  const entry = html.match(/src="(\/ohmwork\/assets\/index-[^"]+\.js)"/)?.[1]
  assert(Boolean(entry), '首页引用了带前缀的入口 bundle', entry ?? '')
  if (entry) {
    const js = await get(entry)
    assert(js.status === 200 && /javascript/i.test(js.headers.get('content-type') ?? ''), '入口 bundle 可取', `${js.status} ${js.headers.get('content-type') ?? ''}`)
  }

  for (const [path, title] of [
    ['/ohmwork/learn/basics', '电的基础 · Ohmwork'],
    ['/ohmwork/learn/basics/', '电的基础 · Ohmwork'],
    ['/ohmwork/learn/basics/ohms-law', '欧姆定律 · Ohmwork'],
    ['/ohmwork/learn/basics/ohms-law/', '欧姆定律 · Ohmwork'],
    ['/ohmwork/tools', 'Ohmwork'],
    ['/ohmwork/circuits', 'Ohmwork'],
    ['/ohmwork/symbols', 'Ohmwork'],
    ['/ohmwork/glossary', 'Ohmwork'],
    ['/ohmwork/en/', 'Ohmwork · Learn electronics by nudging circuits'],
    ['/ohmwork/en/learn/basics/ohms-law', 'Ohmwork'],
  ]) {
    const page = await get(path)
    const body = await page.text()
    assert(page.status === 200 && body.includes(title), `页面可访问：${path}`, `${page.status} ${(body.match(/<title>[^<]*<\/title>/) ?? [''])[0]}`)
    assert(!loadsExternalResource(body), `${path} 不引用外网脚本/样式/图片`)
    assert(!/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i.test(body), `${path} 无内联脚本（可通过生产 CSP）`)
    assert(!/\son[a-z]+\s*=\s*["']/i.test(body), `${path} 无内联事件属性（可通过生产 CSP）`)
  }

  const unknown = await get('/ohmwork/learn/not-a-real-lesson')
  const unknownBody = await unknown.text()
  assert(unknown.status === 200 && unknownBody.includes('id="root"'), '未知深层路径回落到 SPA 首页（由前端路由给 404 页）', String(unknown.status))

  const missing = await get('/ohmwork/assets/not-a-real-chunk.js')
  assert(missing.status === 404, '缺失的带扩展名静态资源返回 404（不回落到 HTML）', String(missing.status))

  const theme = await get('/ohmwork/theme-init.js')
  const themeBody = await theme.text()
  assert(theme.status === 200 && /javascript/i.test(theme.headers.get('content-type') ?? '') && themeBody.includes('appearance'), '外置主题脚本可访问', `${theme.status} ${theme.headers.get('content-type') ?? ''}`)

  const lessonSource = await get('/ohmwork/lesson-source/basics/ohms-law.txt')
  const lessonText = await lessonSource.text()
  assert(lessonSource.status === 200 && /text\/plain/i.test(lessonSource.headers.get('content-type') ?? ''), '助教用的课文原文可访问', `${lessonSource.status} ${lessonSource.headers.get('content-type') ?? ''}`)
  assert(lessonText.length > 200 && /欧姆|电阻|电流/.test(lessonText), '课文原文内容完整', `${lessonText.length} 字符`)
  const lessonSourceEn = await get('/ohmwork/lesson-source/basics/ohms-law.en.txt')
  assert(lessonSourceEn.status === 200 && (await lessonSourceEn.text()).length > 200, '英文课文原文可访问')

  const api = await get('/api/ohmwork/space')
  assert(api.status === 404, '不注册多余的 /api/ohmwork/* 存储接口', String(api.status))
  const apiKv = await get('/api/ohmwork/kv/x')
  assert(apiKv.status === 404, '不注册多余的 /api/ohmwork/kv 接口', String(apiKv.status))

  const caddyPath = join(ROOT, 'deploy', 'Caddyfile')
  let caddy = ''
  try {
    caddy = readFileSync(caddyPath, 'utf8')
  } catch {
    assert(false, '找到 deploy/Caddyfile')
  }
  if (caddy) {
    const defaultCsp = caddy.match(/header @notBento Content-Security-Policy "([^"]+)"/)?.[1] ?? ''
    const bentoCsp = caddy.match(/header @bento Content-Security-Policy "([^"]+)"/)?.[1] ?? ''
    const ohmCsp = caddy.match(/header @ohmwork Content-Security-Policy "([^"]+)"/)?.[1] ?? ''
    const notBento = caddy.match(/@notBento \{\s*not path ([^}]+?)\s*\}/)?.[1] ?? ''
    assert(caddy.includes('@ohmwork path /ohmwork /ohmwork/*'), 'Caddyfile 为 /ohmwork/ 定义了专用 CSP 匹配器')
    assert(notBento.includes('/ohmwork') && notBento.includes('/ohmwork/*'), '默认 CSP 匹配器排除了 /ohmwork/')
    assert(ohmCsp.length > 0, '/ohmwork/ 的 CSP 已声明')
    assert(/connect-src [^;]*https:\/\/api\.deepseek\.com/.test(ohmCsp), '/ohmwork/ 的 CSP 允许助教直连 DeepSeek', (ohmCsp.match(/connect-src ([^;]+)/) ?? [''])[0])
    assert(!/script-src [^;]*'unsafe-inline'/.test(ohmCsp), '/ohmwork/ 的 CSP 不为内联脚本开口子')
    assert(/script-src 'self' 'wasm-unsafe-eval'/.test(ohmCsp), '/ohmwork/ 的 script-src 与默认策略一致')
    assert(defaultCsp.length > 0 && !/script-src [^;]*'unsafe-inline'/.test(defaultCsp), '默认 CSP 的 script-src 仍是严格策略（未全局放开）')
    assert(!/connect-src [^;]*deepseek/.test(defaultCsp), '默认 CSP 未放开 DeepSeek（例外只在 /ohmwork/）')
    assert(bentoCsp.length > 0 && /script-src [^;]*'unsafe-inline'/.test(bentoCsp), 'bento 的既有 CSP 例外保持不变')
  }
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
