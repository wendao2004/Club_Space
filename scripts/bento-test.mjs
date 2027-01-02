/**
 * 在线协作PPT（/bento/，Bento Slides 单文件）静态应用冒烟测试。
 *
 * 它没有自己的服务端 API：验证服务端正确托管单文件产物、产物完整（内嵌运行时 /
 * 数据块 / 许可声明齐全）、不引用外网脚本，并且 /bento/ 的 CSP 例外只开给这一条路径。
 * 真正的编辑器启动由浏览器测试 / 人工验证覆盖（本套件只做静态与 HTTP 层检查）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = process.env.WL_TEST_BASE ?? 'http://127.0.0.1:3000'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

let passed = 0
let failed = 0
const ok = (name, extra = '') => { passed++; console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? `  \x1b[90m${extra}` : ''}`) }
const bad = (name, detail) => { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n      \x1b[31m${detail}\x1b[0m`) }
const assert = (cond, name, detail = '') => (cond ? ok(name, detail) : bad(name, detail || '断言失败'))

async function get(path) {
  return fetch(`${BASE}${path}`)
}

console.log('\n【在线协作PPT（Bento Slides）静态应用】')

{
  const redirect = await fetch(`${BASE}/bento`, { redirect: 'manual' })
  assert(redirect.status === 301 || redirect.status === 302, '不带斜杠时重定向', String(redirect.status))

  const res = await get('/bento/')
  const html = await res.text()
  assert(res.status === 200, '页面可访问：/bento/', String(res.status))
  assert(/text\/html/i.test(res.headers.get('content-type') ?? ''), 'Content-Type 是 text/html', res.headers.get('content-type') ?? '')
  assert(html.length > 800_000, '单文件产物体积完整（约 866 KB）', `${html.length} 字节`)
  assert(html.includes('id="bento-doc"'), '带文档数据块 #bento-doc')
  assert(html.includes('id="bento-rt"') && html.includes('type="bento/lzma-b91"'), '内嵌压缩运行时（bento/lzma-b91）')
  assert(html.includes('bento/slides') && html.includes('NOTICE — bento/slides'), '标题与许可声明块存在')
  assert(!/(?:src|href)\s*=\s*["']https?:[/][/]/i.test(html), '不引用外网脚本/样式/图片/CSS 资源')
  assert(!/\son[a-z]+\s*=\s*["']/i.test(html), '无内联事件属性')
  // 单文件靠一段内联引导脚本解压内嵌运行时 —— 这是 /bento/ 需要 CSP 例外的原因，必须如实断言
  assert(/<script(?![^>]*\b(?:src|type)=)[^>]*>[\s\S]*?<\/script>/i.test(html), '包含内联引导脚本（对应 /bento/ 的 CSP 例外）')

  const head = await fetch(`${BASE}/bento/index.html`)
  const headHtml = await head.text()
  assert(head.status === 200 && headHtml === html, '/bento/index.html 与首页一致', String(head.status))

  const api = await get('/api/bento/space')
  assert(api.status === 404, '不注册多余的 /api/bento/* 存储接口', String(api.status))

  // CSP：例外只给 /bento/，默认策略仍然严格
  const caddyPath = join(ROOT, 'deploy', 'Caddyfile')
  if (existsSync(caddyPath)) {
    const caddy = readFileSync(caddyPath, 'utf8')
    assert(caddy.includes('@bento path /bento /bento/*'), 'Caddyfile 为 /bento/ 定义了专用 CSP 匹配器')
    const bentoCsp = caddy.match(/header @bento Content-Security-Policy "([^"]+)"/)?.[1] ?? ''
    const defaultCsp = caddy.match(/header @notBento Content-Security-Policy "([^"]+)"/)?.[1] ?? ''
    assert(/script-src [^;]*'unsafe-inline'/.test(bentoCsp), '/bento/ 的 CSP 放开内联脚本（单文件引导脚本需要）')
    const connectSrc = bentoCsp.match(/connect-src ([^;]+)/)?.[1] ?? ''
    assert(connectSrc.includes('wss://sync.bento.page') && connectSrc.includes('https://sync.bento.page'), '/bento/ 的 CSP 允许协作中继同步域', connectSrc)
    assert(defaultCsp.length > 0 && !/script-src [^;]*'unsafe-inline'/.test(defaultCsp), '默认 CSP 的 script-src 仍是严格策略（未全局放开）')
  } else {
    assert(false, '找到 deploy/Caddyfile')
  }
}

console.log(`\n\x1b[1m结果\x1b[0m  通过 \x1b[32m${passed}\x1b[0m  失败 \x1b[31m${failed}\x1b[0m\n`)
if (failed > 0) process.exit(1)
