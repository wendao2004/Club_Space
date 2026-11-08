/**
 * 生成 server/src/recipe-builtin.ts —— 灶边内置菜谱（老乡鸡《菜品溯源报告》）。
 *
 * 数据来源：https://github.com/Gar-b-age/CookLikeHOC（VitePress，按分类目录
 * 放 Markdown，每篇一道菜）。仓库没有 LICENSE，项目 README 明确说明完整数据
 * 不随仓库分发；本脚本只在站点所有者明确要求时运行，产物仅用于这个社团内网
 * 站点。对外分发前请先取得上游作者许可。
 *
 * 用法：node scripts/.build-recipes.mjs
 *
 * 抓取走 jsDelivr（GitHub raw 在部分网络下不稳定）：
 *   1. data.jsdelivr.com 拿完整文件树
 *   2. cdn.jsdelivr.net 逐篇取 Markdown（并发 8）
 *   3. 解析成 recipes 表的形状，写出 TS 模块
 *
 * 不要手改 recipe-builtin.ts —— 重新生成会覆盖。
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const OUT = fileURLToPath(new URL('../server/src/recipe-builtin.ts', import.meta.url))
const REPO = 'Gar-b-age/CookLikeHOC'
const BRANCH = 'main'
const SKIP_DIRS = new Set([
  '.vitepress',
  '.github',
  'docs',
  'docker_support',
  'images',
  'public',
  '配料',
])
const BASE_NOTE = '来源：老乡鸡《菜品溯源报告》，经 CookLikeHOC（github.com/Gar-b-age/CookLikeHOC）整理。'

// ---------------------------------------------------------------- 文件树

const treeRes = await fetch(`https://data.jsdelivr.com/v1/packages/gh/${REPO}@${BRANCH}`)
if (!treeRes.ok) throw new Error(`取文件树失败：HTTP ${treeRes.status}`)
const tree = await treeRes.json()

const all = []
function walk(nodes, prefix) {
  for (const node of nodes) {
    const path = prefix ? `${prefix}/${node.name}` : node.name
    if (node.type === 'directory') walk(node.files || [], path)
    else if (/\.md$/i.test(node.name)) all.push(path)
  }
}
walk(tree.files || [], '')

const dishes = all.filter((path) => {
  const parts = path.split('/')
  if (parts.length < 2) return false
  if (SKIP_DIRS.has(parts[0])) return false
  return parts[parts.length - 1].toLowerCase() !== 'readme.md'
})
console.log('菜品 Markdown:', dishes.length)

// ---------------------------------------------------------------- 抓取

async function fetchText(path) {
  const url = `https://cdn.jsdelivr.net/gh/${REPO}@${BRANCH}/` + encodeURI(path)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return res.text()
}

const texts = new Array(dishes.length)
let cursor = 0
async function worker() {
  while (cursor < dishes.length) {
    const i = cursor++
    texts[i] = await fetchText(dishes[i])
  }
}
await Promise.all(Array.from({ length: 8 }, worker))

// ---------------------------------------------------------------- 解析

const CJK = /[　-鿿＀-￯]/
function joinText(a, b) {
  if (!a) return b
  if (!b) return a
  return CJK.test(a.slice(-1)) || CJK.test(b[0]) ? a + b : `${a} ${b}`
}
function stripMarker(line) {
  return line
    .replace(/^[-*]\s*/, '')
    .replace(/^\d+\s*[.、)）]\s*/, '')
    .replace(/^[①②③④⑤⑥⑦⑧⑨⑩⑪⑫]\s*/, '')
    .trim()
}
function clean(s) {
  return String(s ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/^#{1,6}\s*/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
function noteOf(raw) {
  const extra = clean(raw).replace(BASE_NOTE, '').trim()
  return (extra ? `${BASE_NOTE} ${extra}` : BASE_NOTE).slice(0, 400)
}

function parse(path, text) {
  const cat = path.split('/')[0]
  const lines = text.split(/\r?\n/)
  let title = path.split('/').pop().replace(/\.md$/i, '')
  let section = ''
  const ings = []
  const steps = []
  const nut = {}
  const notes = []
  let cal = null
  let lastIng = -1
  let lastStep = -1

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const h1 = /^#\s+(.+)$/.exec(line)
    if (h1) {
      title = h1[1].trim()
      continue
    }
    const h2 = /^##\s+(.+)$/.exec(line)
    if (h2) {
      section = h2[1].trim()
      lastIng = -1
      lastStep = -1
      continue
    }
    if (line.startsWith('![') || line.startsWith('<')) continue
    const isItem =
      /^[-*]\s+/.test(raw) ||
      /^\d+\s*[.、)）]\s*/.test(line) ||
      /^[①②③④⑤⑥⑦⑧⑨⑩⑪⑫]/.test(line)
    const body = stripMarker(line)

    if (section.includes('配料') || section.includes('食材') || section.includes('原料')) {
      if (!isItem && lastIng >= 0) {
        ings[lastIng].n = joinText(ings[lastIng].n, line)
        continue
      }
      if (!body) continue
      const m = /[（(]([^（）()]*来自[^（）()]*)[）)]\s*$/.exec(body)
      const src = m ? m[1].trim() : ''
      const n = m ? body.slice(0, m.index).trim() : body
      if (n) {
        ings.push({ n, src })
        lastIng = ings.length - 1
      }
    } else if (section.includes('步骤') || section.includes('做法') || section.includes('烹饪')) {
      if (!isItem && lastStep >= 0) {
        steps[lastStep] = joinText(steps[lastStep], line)
        continue
      }
      if (!body) continue
      steps.push(body)
      lastStep = steps.length - 1
    } else if (section.includes('营养')) {
      const m = /^([^:：]+)[:：]\s*(.+)$/.exec(body)
      if (!m) continue
      nut[m[1].trim()] = m[2].trim()
      if (m[1].includes('热量') && cal === null) {
        const num = Number.parseFloat(m[2].replace(/[^\d.]/g, ''))
        if (Number.isFinite(num)) cal = num
      }
    } else if (isItem) {
      notes.push(body)
    } else if (notes.length) {
      notes[notes.length - 1] = joinText(notes[notes.length - 1], line)
    } else {
      notes.push(line)
    }
  }

  return {
    sourceKey: path,
    title: clean(title).slice(0, 40),
    cat: clean(cat).slice(0, 12),
    ings: ings.slice(0, 40).map((x) => ({ n: clean(x.n).slice(0, 80), src: clean(x.src).slice(0, 80) })),
    steps: steps.slice(0, 30).map((s) => clean(s).slice(0, 400)),
    nut,
    cal,
    weight: null,
    bulk: true,
    note: noteOf(notes.join(' ')),
  }
}

const recipes = dishes.map((path, i) => parse(path, texts[i]))
recipes.sort((a, b) => a.sourceKey.localeCompare(b.sourceKey, 'zh-Hans-CN-u-co-pinyin'))

// ---------------------------------------------------------------- 输出

const esc = (s) =>
  clean(s)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\u2028/g, ' ')
    .replace(/\u2029/g, ' ')

const lines = []
lines.push(`/**
 * 灶边内置菜谱：来自老乡鸡《菜品溯源报告》，经 CookLikeHOC 整理。
 *
 * 生成脚本：scripts/.build-recipes.mjs（源仓库 Gar-b-age/CookLikeHOC）。
 * 不要手改本文件 —— 重新生成会覆盖。
 *
 * 数据形状与 recipes 表一致：配料 {n, src}、步骤纯文本（份量换算靠正则读
 * 步骤里的 g/ml，所以步骤必须是人能读的自然语句）。
 *
 * 授权说明：上游仓库没有 LICENSE 文件，项目 README 明确说明完整数据
 * 不随仓库分发。这里的 ${recipes.length} 条菜品是应站点所有者要求接入的内容，
 * 仅用于这个社团内网站点；对外分发前请先取得上游作者许可。
 */`)
lines.push(`export interface BuiltinRecipe {
  /** 稳定键：源仓库里的相对路径，用于幂等入库。 */
  sourceKey: string
  title: string
  cat: string
  ings: Array<{ n: string; src: string }>
  steps: string[]
  nut: Record<string, string>
  cal: number | null
  weight: number | null
  bulk: boolean
  note: string
}`)
lines.push(`export const BUILTIN_RECIPES: BuiltinRecipe[] = [`)
for (const r of recipes) {
  const ings = r.ings.map((i) => `{ n: '${esc(i.n)}', src: '${esc(i.src)}' }`).join(', ')
  const steps = r.steps.map((s) => `      '${esc(s)}',`).join('\n')
  const nut = Object.entries(r.nut || {})
    .map(([k, v]) => `'${esc(k)}': '${esc(v)}'`)
    .join(', ')
  lines.push(`  {
    sourceKey: '${esc(r.sourceKey)}',
    title: '${esc(r.title)}',
    cat: '${esc(r.cat)}',
    ings: [${ings}],
    steps: [
${steps}
    ],
    nut: { ${nut} },
    cal: ${r.cal === null ? 'null' : r.cal},
    weight: null,
    bulk: true,
    note: '${esc(r.note)}',
  },`)
}
lines.push(`]`)
lines.push('')
writeFileSync(OUT, lines.join('\n'))
console.log('写出', OUT, '条目', recipes.length)
