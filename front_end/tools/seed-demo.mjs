/**
 * 演示数据同步脚本（幂等）
 * ------------------------------------------------------------------
 * 用法：node tools/seed-demo.mjs
 *
 * 做四件事，顺序固定：
 *   1) 按**内容精确匹配**删掉库里所有演示帖（其评论、举报随外键级联清除）
 *   2) 写入全部演示帖子
 *   3) 按 postIndex 给帖子挂评论
 *   4) 按内容关键词挂举报，并带上正确的状态
 *
 * 为什么必须按内容匹配、而不是按时间筛：
 *   种子帖的 created_at 是**分布在过去一周**的（为了让趋势图好看），
 *   「最近 N 分钟」根本筛不到它们，反而会误删真实访客刚发的内容。
 *
 * 为什么幂等很重要：
 *   演示数据要能随时重置成「同一个样子」，
 *   否则每次操作后线上数据都不一样，截图和文档就对不上了。
 *
 * 清理时可执行：node tools/clear-demo.mjs
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { DEMO_POSTS, DEMO_COMMENTS, DEMO_REPORTS } from './demo-content.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ENV_FILE = path.resolve(__dirname, '../.env.local')
const IDS_FILE = path.resolve(__dirname, './demo-ids.json')

/** 读取 .env.local */
async function loadEnv() {
  const raw = await readFile(ENV_FILE, 'utf8')
  const env = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx === -1) continue
    env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim()
  }
  return env
}

/** 生成几分钟前的 ISO 时间 */
function minutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60_000).toISOString()
}

async function main() {
  const env = await loadEnv()
  const url = env.VITE_SUPABASE_URL
  const key = env.VITE_SUPABASE_ANON_KEY

  if (!url || !key) {
    console.error('缺少 .env.local 配置')
    process.exit(1)
  }

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  }

  /* ---------- 1) 按内容精确删除旧的演示帖 ---------- */
  console.log('清理旧的演示内容…')
  const existing = await (
    await fetch(`${url}/rest/v1/posts?select=id,content`, { headers })
  ).json()

  const wanted = new Set(DEMO_POSTS.map((p) => p.content))
  const stale = (existing || []).filter((row) => wanted.has(row.content))

  if (stale.length) {
    const list = stale.map((row) => `"${row.id}"`).join(',')
    const del = await fetch(`${url}/rest/v1/posts?id=in.(${list})`, {
      method: 'DELETE',
      headers,
    })
    if (!del.ok) {
      console.error('清理失败：', del.status, await del.text())
      process.exit(1)
    }
    console.log(`  已删除 ${stale.length} 条旧演示帖（评论与举报已级联清除）`)
  } else {
    console.log('  没有旧的演示内容')
  }

  /* ---------- 2) 写入演示帖子 ---------- */
  console.log(`写入 ${DEMO_POSTS.length} 条演示帖子…`)
  const rows = DEMO_POSTS.map((item) => ({
    content: item.content,
    image_url: item.imageUrl ?? null,
    created_at: minutesAgo(item.ago),
  }))

  const created = await fetch(`${url}/rest/v1/posts`, {
    method: 'POST',
    headers,
    body: JSON.stringify(rows),
  })
  if (!created.ok) {
    console.error('写入失败：', created.status, await created.text())
    process.exit(1)
  }
  const posts = await created.json()
  console.log(`  ✅ 已写入 ${posts.length} 条`)

  // 帖子内容 → 新 id 的映射
  const idByContent = new Map()
  posts.forEach((post, i) => {
    idByContent.set(DEMO_POSTS[i].content, post.id)
  })

  /* ---------- 3) 写评论 ---------- */
  console.log(`写入 ${DEMO_COMMENTS.length} 条演示评论…`)
  const commentRows = []
  for (const item of DEMO_COMMENTS) {
    const source = DEMO_POSTS[item.postIndex ?? 0]
    const postId = source ? idByContent.get(source.content) : null
    if (!postId) {
      console.warn(`  ⚠ 找不到第 ${item.postIndex ?? 0} 条帖子，跳过「${item.content}」`)
      continue
    }
    commentRows.push({
      post_id: postId,
      content: item.content,
      created_at: minutesAgo(item.ago),
    })
  }

  if (commentRows.length) {
    const res = await fetch(`${url}/rest/v1/comments`, {
      method: 'POST',
      headers,
      body: JSON.stringify(commentRows),
    })
    if (!res.ok) {
      console.error('评论写入失败：', res.status, await res.text())
    } else {
      console.log(`  ✅ 已写入 ${commentRows.length} 条`)
    }
  }

  /* ---------- 4) 写举报 ---------- */
  console.log(`写入 ${DEMO_REPORTS.length} 条演示举报…`)
  const reportRows = []
  for (const item of DEMO_REPORTS) {
    const target = posts.find((post) => post.content.includes(item.match))
    if (!target) {
      console.warn(`  ⚠ 找不到含「${item.match}」的帖子，跳过这条举报`)
      continue
    }
    reportRows.push({
      post_id: target.id,
      reason: item.reason,
      status: item.status,
      created_at: minutesAgo(item.ago),
      handled_at: item.status === 'open' ? null : minutesAgo(item.ago - 30),
      handled_by: item.status === 'open' ? null : 'admin',
    })
  }

  if (reportRows.length) {
    const res = await fetch(`${url}/rest/v1/reports`, {
      method: 'POST',
      headers,
      body: JSON.stringify(reportRows),
    })
    if (!res.ok) {
      console.error('举报写入失败：', res.status, await res.text())
    } else {
      console.log(`  ✅ 已写入 ${reportRows.length} 条`)
    }
  }

  /* ---------- 5) 记录 ID，供清理脚本使用 ---------- */
  await writeFile(
    IDS_FILE,
    JSON.stringify(
      { ids: posts.map((p) => p.id), createdAt: new Date().toISOString() },
      null,
      2,
    ),
    'utf8',
  )
  console.log(`\n✅ 演示数据同步完成，已记录 ${posts.length} 个帖子 ID`)
  console.log('   完整清空可执行：node tools/clear-demo.mjs')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
