/**
 * 修复 / 重建演示举报数据
 * ------------------------------------------------------------------
 * 用法：node tools/seed-reports.mjs
 *
 * 为什么要单独一个脚本：PowerShell 5.1 用 Invoke-WebRequest 发中文 JSON 时
 * 默认按 GBK 编码，中文会变成问号。Node 的 fetch 走 UTF-8，才是对的。
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ENV_FILE = path.resolve(__dirname, '../.env')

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

/** 演示举报内容 */
const DEMO_REPORTS = [
  { reason: '垃圾广告：正文里夹带外部链接', ago: 25 },
  { reason: '辱骂攻击：评论区出现人身攻击', ago: 90 },
  { reason: '疑似泄露他人隐私信息', ago: 300 },
]

async function main() {
  const env = await loadEnv()
  const url = env.SUPABASE_URL
  const key = env.SUPABASE_KEY

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json; charset=utf-8',
    Prefer: 'return=representation',
  }

  // 1) 清理旧举报
  const del = await fetch(`${url}/rest/v1/reports?id=not.is.null`, {
    method: 'DELETE',
    headers,
  })
  if (!del.ok) {
    console.error('清理失败：', del.status, await del.text())
    process.exit(1)
  }
  console.log(`已清理旧举报 ${(await del.json()).length} 条`)

  // 2) 取三条帖子
  const postsRes = await fetch(`${url}/rest/v1/posts?select=id&order=created_at.desc&limit=3`, { headers })
  const posts = await postsRes.json()
  if (!Array.isArray(posts) || posts.length < 3) {
    console.error('帖子不足 3 条，无法生成演示举报')
    process.exit(1)
  }

  // 3) 写入（UTF-8）
  const rows = DEMO_REPORTS.map((item, index) => ({
    post_id: posts[index].id,
    reason: item.reason,
    created_at: new Date(Date.now() - item.ago * 60_000).toISOString(),
  }))

  const res = await fetch(`${url}/rest/v1/reports`, {
    method: 'POST',
    headers,
    body: JSON.stringify(rows),
  })
  if (!res.ok) {
    console.error('写入失败：', res.status, await res.text())
    process.exit(1)
  }

  const created = await res.json()
  console.log(`已写入 ${created.length} 条演示举报：`)
  for (const row of created) {
    console.log(`  - ${row.reason}`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
