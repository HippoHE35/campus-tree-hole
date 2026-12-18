/**
 * 前后台闭环验收
 * ------------------------------------------------------------------
 * 用法：node tools/check-closed-loop.mjs
 *
 * 完整跑一遍业务闭环：
 *   1. 前台调 Supabase 发一条测试帖子（匿名用户视角）
 *   2. 后台接口能搜到这条帖子
 *   3. 后台接口删除它
 *   4. 前台再查，这条帖子不见了
 *
 * 这条链路证明「前台发的 → 后台看得到 → 后台删了 → 前台没了」，
 * 是答辩时最能说明「三层真的连通」的一步。
 *
 * 测试数据用完即删，不会污染演示数据。
 */
import { readAdminPassword } from './lib/credentials.mjs'
const FRONT = process.argv[2] || 'https://campus-tree-hole.pages.dev'
const API = (process.argv[3] || 'https://campus-tree-hole-api.pages.dev').replace(/\/$/, '')
const SB_URL = 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const SB_KEY = 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'
const PASSWORD = process.argv[4] || (await readAdminPassword())

const MARK = '【闭环验收测试帖】'
let pass = 0
let fail = 0
const ok = (n, e = '') => { pass += 1; console.log(`  ✓ ${n}${e ? '  ' + e : ''}`) }
const bad = (n, e = '') => { fail += 1; console.log(`  ✗ ${n}${e ? '  ' + e : ''}`) }

const sbHeaders = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' }

console.log('【1】前台发一条测试帖子')
let postId = null
try {
  const content = `${MARK}${Date.now()} 这条会被后台删掉，用来验证前后台闭环。`
  const res = await fetch(`${SB_URL}/rest/v1/posts?select=id`, {
    method: 'POST',
    headers: { ...sbHeaders, Prefer: 'return=representation' },
    body: JSON.stringify({ content, image_url: null }),
  })
  const rows = await res.json()
  if (res.ok && rows?.[0]?.id) {
    postId = rows[0].id
    ok('发帖成功', postId.slice(0, 8))
  } else {
    bad('发帖失败', `HTTP ${res.status} ${JSON.stringify(rows).slice(0, 200)}`)
  }
} catch (e) {
  bad('发帖请求失败', e.message)
}

if (!postId) {
  console.log('\n发不了帖，后续步骤跳过')
  process.exit(1)
}

console.log('\n【2】后台登录并搜索这条帖子')
let token = null
try {
  const res = await fetch(`${API}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })
  const body = await res.json()
  token = body?.data?.token || null
  if (token) ok('后台登录成功')
  else bad('后台登录失败', `HTTP ${res.status}`)
} catch (e) {
  bad('登录请求失败', e.message)
}

if (token) {
  const h = { Authorization: `Bearer ${token}` }

  let found = false
  try {
    const res = await fetch(`${API}/api/admin/posts?page=1&size=20&keyword=${encodeURIComponent(MARK)}`, { headers: h })
    const body = await res.json()
    found = body?.data?.items?.some((p) => p.id === postId)
    if (found) ok('后台能搜到这条帖子')
    else bad('后台搜不到这条帖子', `返回 ${body?.data?.total ?? 0} 条`)
  } catch (e) {
    bad('后台搜索失败', e.message)
  }

  console.log('\n【3】后台删除它')
  if (found) {
    try {
      const res = await fetch(`${API}/api/admin/posts/${postId}`, { method: 'DELETE', headers: h })
      if (res.ok) ok('后台删除成功')
      else bad('后台删除失败', `HTTP ${res.status}`)
    } catch (e) {
      bad('删除请求失败', e.message)
    }
  }

  console.log('\n【4】前台再查，这条应该不见了')
  try {
    const res = await fetch(`${SB_URL}/rest/v1/posts?id=eq.${postId}&select=id`, { headers: sbHeaders })
    const rows = await res.json()
    if (Array.isArray(rows) && rows.length === 0) ok('前台已查不到 → 闭环成立 ✅')
    else bad('前台还能查到这条帖子', `还剩 ${rows?.length ?? '?'} 条`)
  } catch (e) {
    bad('前台查询失败', e.message)
  }

  console.log('\n【5】兜底清理（万一上面没删掉）')
  try {
    await fetch(`${SB_URL}/rest/v1/posts?id=eq.${postId}`, {
      method: 'DELETE',
      headers: sbHeaders,
    })
    ok('清理完成')
  } catch (e) {
    bad('清理失败', e.message)
  }
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
console.log(fail === 0 ? '✅ 前后台闭环验证通过' : '❌ 闭环验证未通过')
process.exit(fail === 0 ? 0 : 1)
