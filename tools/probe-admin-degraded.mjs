/**
 * 探针：接口层的树洞列表到底走没走「降级路径」
 * 用法：node tools/probe-admin-degraded.mjs
 *
 * 为什么查这个：
 *   第 6 段 SQL 还没执行，posts 表没有 deleted_at 列。
 *   接口层应该在报错后自动换老字段重查（并标 degraded）。
 *   线上返回的是 200 —— 那到底是降级生效了，还是列其实存在？
 *   看响应里有没有 degraded 标记就知道。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { parseAdminPassword } from './lib/credentials.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const API = (process.argv[2] || 'https://campus-tree-hole-api.pages.dev').replace(/\/$/, '')

const env = await readFile(path.join(ROOT, 'back_end_api', '.env'), 'utf8')
const m = /SUPABASE_KEY=(.*)/.exec(env)
const KEY = m ? m[1].trim() : ''

const password = parseAdminPassword(
  await readFile(path.join(ROOT, 'back_end_api', '.admin-password.txt'), 'utf8'),
)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchWithRetry(url, options = {}, tries = 4) {
  let last = null
  for (let i = 1; i <= tries; i += 1) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(40000) })
    } catch (err) {
      last = err
      if (i < tries) await sleep(2500)
    }
  }
  throw last
}

console.log(`接口：${API}\n`)

/* 1) 先直接问数据库：deleted_at 列到底在不在 */
console.log('【1】直接问数据库：deleted_at 列在不在')
const probe = await fetchWithRetry(
  `${'https://nhxgiyxxotcgrdpeiqrl.supabase.co'}/rest/v1/posts?select=id,deleted_at&limit=1`,
  { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } },
)
const probeText = await probe.text()
console.log(`   HTTP ${probe.status}  ${probeText.slice(0, 160)}`)

/* 2) 登录拿 token */
console.log('\n【2】登录')
const loginRes = await fetchWithRetry(`${API}/api/admin/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password }),
})
const token = JSON.parse(await loginRes.text())?.data?.token
console.log('   token 拿到：', token ? '✅' : '❌')

/* 3) 拉树洞列表，看有没有 degraded 标记 */
if (token) {
  console.log('\n【3】树洞列表接口')
  for (const status of ['active', 'deleted', 'all']) {
    const r = await fetchWithRetry(`${API}/api/admin/posts?page=1&size=3&status=${status}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const body = await r.text()
    let json = null
    try {
      json = JSON.parse(body)
    } catch {
      json = null
    }
    const d = json?.data
    console.log(
      `   status=${status.padEnd(8)} HTTP ${r.status}` +
        `  条数 ${d?.items?.length ?? '-'}` +
        `  degraded ${d?.degraded ?? '(没有这个字段)'}` +
        `  notice ${d?.notice ?? '-'}`,
    )
    if (r.status !== 200) console.log(`     → ${body.slice(0, 200)}`)
  }
}
