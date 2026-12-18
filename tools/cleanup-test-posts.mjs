/**
 * 清理验收脚本留下的测试帖子
 * ------------------------------------------------------------------
 * 用法：node tools/cleanup-test-posts.mjs
 *
 * 为什么需要这个脚本：
 *   数据库权限收紧之后（posts 的删除只认「本人」或后台特权通道），
 *   验收脚本再用「不带身份头的裸 REST 请求」去删测试帖就删不掉了 ——
 *   请求会返回 204（看起来成功），但实际一行都没删。
 *   结果就是测试帖残留在库里，线上数据对不上文档里的数字。
 *
 *   所以清理要走后台特权通道（接口层带 ADMIN_DELETE_KEY），
 *   或者带上正确的 x-owner-id。这里走后台通道 —— 身份串是一次性的，
 *   事后拿不到了。
 *
 * ⚠️ 只删内容里带「验收」两个字的帖子，绝不碰真实内容。
 */
import fs from 'node:fs'
import path from 'node:path'
import { readAdminPassword } from './lib/credentials.mjs'

const SUPABASE_URL = 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'
const API = 'https://campus-tree-hole-api.pages.dev'
const ADMIN_PASSWORD = await readAdminPassword()

/** 只删带这些标记的测试内容 */
const MARKERS = ['验收', '测试帖', '找回验收', '链接验收', '删除功能验收']

async function rest(pathname, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    ...init,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: res.status, data }
}

/** 管理员登录 */
async function login() {
  const res = await fetch(`${API}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: ADMIN_PASSWORD }),
  })
  const json = await res.json()
  return json?.data?.token || json?.token || null
}

const loginRes = await fetch(`${API}/api/admin/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: ADMIN_PASSWORD }),
})
const loginJson = await loginRes.json()
const token = loginJson?.data?.token || loginJson?.token

if (!token) {
  console.error('❌ 管理员登录失败，拿不到令牌')
  process.exit(1)
}
console.log('✅ 已登录后台')

/** 找出所有带测试标记的帖子 */
const { data: posts } = await rest('posts?select=id,content')
const targets = (posts || []).filter((p) => MARKERS.some((m) => p.content.includes(m)))

if (!targets.length) {
  console.log('✅ 没有测试残留')
  process.exit(0)
}

console.log(`发现 ${targets.length} 条测试残留：`)
for (const t of targets) {
  // 走后台特权通道删除（接口层带 ADMIN_DELETE_KEY）
  const res = await fetch(`${API}/api/admin/posts/${t.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  })
  const body = await res.text()
  console.log(`  ${res.status === 200 ? '✅' : '❌'} ${t.id.slice(0, 8)}… ${t.content.slice(0, 30)}`)
  if (res.status !== 200) console.log('     ', body.slice(0, 160))
}

/** 复核 */
const { data: after } = await rest('posts?select=id,content')
const left = (after || []).filter((p) => MARKERS.some((m) => p.content.includes(m)))
console.log('')
console.log(left.length === 0 ? '✅ 已清干净' : `❌ 还剩 ${left.length} 条`)

const out = path.resolve(import.meta.dirname, '../_cleanup-result.json')
fs.writeFileSync(out, JSON.stringify({ removed: targets.length, left: left.length }, null, 2), 'utf8')

process.exit(left.length === 0 ? 0 : 1)
