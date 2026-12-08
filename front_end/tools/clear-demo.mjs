/**
 * 清空演示数据
 * ------------------------------------------------------------------
 * 用法：node tools/clear-demo.mjs
 * 作用：按 tools/demo-ids.json 里记录的帖子 ID 精确删除演示数据
 *       （评论与举报随外键 on delete cascade 一起删除）
 */
import { readFile, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ENV_FILE = path.resolve(__dirname, '../.env.local')
const IDS_FILE = path.resolve(__dirname, './demo-ids.json')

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

async function main() {
  const env = await loadEnv()
  const url = env.VITE_SUPABASE_URL
  const key = env.VITE_SUPABASE_ANON_KEY

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  }

  // 读取记录下来的演示帖子 ID
  let ids = []
  try {
    const raw = await readFile(IDS_FILE, 'utf8')
    ids = JSON.parse(raw).ids ?? []
  } catch {
    console.log('没有找到 tools/demo-ids.json，可能没有演示数据')
    return
  }

  if (ids.length === 0) {
    console.log('演示数据为空，无需清理')
    return
  }

  // PostgREST 的 in.() 过滤：id=in.(id1,id2,...)
  const list = ids.map((id) => `"${id}"`).join(',')
  const res = await fetch(`${url}/rest/v1/posts?id=in.(${list})`, {
    method: 'DELETE',
    headers,
  })

  if (!res.ok) {
    console.error('清理失败：', res.status, await res.text())
    process.exit(1)
  }

  const removed = await res.json()
  console.log(`已清理 ${removed?.length ?? 0} 条演示帖子（评论随外键级联删除）`)

  await rm(IDS_FILE, { force: true })
  await writeFile(IDS_FILE, JSON.stringify({ ids: [], createdAt: null }, null, 2), 'utf8')
  console.log('已重置 tools/demo-ids.json')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
