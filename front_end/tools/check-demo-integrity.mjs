/**
 * 演示数据一致性体检
 * ------------------------------------------------------------------
 * 用法：node tools/check-demo-integrity.mjs
 *
 * 干什么：
 *   1) 数据库里的帖子逐条对比 demo-content.mjs 的演示内容
 *   2) 找出「演示帖缺失」「多出来的帖子」「内容对不上的帖子」
 *   3) 逐码点定位差异（不靠肉眼看，避免控制台编码干扰）
 *
 * ⚠️ 结果写到同目录的 demo-integrity.json 再读出来，
 *    因为 PowerShell 控制台默认 GBK，直接打印中文会被解码成乱码，
 *    肉眼看不出是「库里坏了」还是「显示坏了」——
 *    这个坑踩过一次，误把显示问题当成数据问题。
 */
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { DEMO_POSTS, DEMO_COMMENTS } from './demo-content.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const SUPABASE_KEY =
  process.env.SUPABASE_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'

async function get(table) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=*`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  })
  if (!res.ok) throw new Error(`${table}: HTTP ${res.status} ${await res.text()}`)
  return res.json()
}

/** 找出两段文本第一个不同的位置，并给出两边的码点 */
function firstDiff(a, b) {
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i += 1) {
    if (a[i] !== b[i]) {
      return {
        index: i,
        a: a[i],
        aCode: 'U+' + a.codePointAt(i).toString(16).toUpperCase().padStart(4, '0'),
        b: b[i],
        bCode: 'U+' + b.codePointAt(i).toString(16).toUpperCase().padStart(4, '0'),
      }
    }
  }
  if (a.length !== b.length) {
    const i = len
    const ch = a.length > b.length ? a[i] : b[i]
    return {
      index: i,
      a: a.length > b.length ? ch : '(没有)',
      aCode:
        a.length > b.length ? 'U+' + a.codePointAt(i).toString(16).toUpperCase() : '-',
      b: b.length > a.length ? ch : '(没有)',
      bCode:
        b.length > a.length ? 'U+' + b.codePointAt(i).toString(16).toUpperCase() : '-',
    }
  }
  return null
}

/** 找出文本里的坏字符（U+FFFD 替换符）位置 */
function badChars(text) {
  const out = []
  for (let i = 0; i < text.length; i += 1) {
    if (text.codePointAt(i) === 0xfffd) out.push(i)
  }
  return out
}

const posts = await get('posts')
const comments = await get('comments')
const reports = await get('reports')

const demoContents = DEMO_POSTS.map((p) => p.content)
const byContent = new Map(posts.map((p) => [p.content, p]))

const missing = demoContents.filter((c) => !byContent.has(c))
const demoSet = new Set(demoContents)
const extra = posts.filter((p) => !demoSet.has(p.content))

/** 演示帖存在但内容对不上（近似匹配 + 码点定位） */
const mismatched = []
for (const extraPost of extra) {
  const near = demoContents.find(
    (c) => c !== extraPost.content && firstDiff(c, extraPost.content),
  )
  if (near) {
    mismatched.push({
      id: extraPost.id,
      db: extraPost.content,
      demo: near,
      diff: firstDiff(near, extraPost.content),
    })
  }
}

const postsWithBadChars = posts
  .filter((p) => badChars(p.content).length > 0)
  .map((p) => ({ id: p.id, positions: badChars(p.content) }))

const commentsWithBadChars = comments
  .filter((c) => badChars(c.content).length > 0)
  .map((c) => ({ id: c.id, positions: badChars(c.content) }))

const demoCommentContents = new Set(DEMO_COMMENTS.map((c) => c.content))
const orphanComments = comments.filter((c) => !demoCommentContents.has(c.content))

const result = {
  counts: {
    posts: posts.length,
    comments: comments.length,
    reports: reports.length,
    demoPosts: DEMO_POSTS.length,
    demoComments: DEMO_COMMENTS.length,
    reportsByStatus: reports.reduce((acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1
      return acc
    }, {}),
  },
  missingDemoPosts: missing,
  extraPosts: extra.map((p) => ({ id: p.id, content: p.content })),
  mismatched,
  postsWithBadChars,
  commentsWithBadChars,
  orphanComments: orphanComments.map((c) => ({ id: c.id, content: c.content })),
}

const out = path.join(__dirname, 'demo-integrity.json')
await writeFile(out, JSON.stringify(result, null, 2), 'utf8')
console.log('结果已写入', out)
