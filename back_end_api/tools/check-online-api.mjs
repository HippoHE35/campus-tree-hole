/**
 * 接口层线上自检
 * ------------------------------------------------------------------
 * 用法：node tools/check-online-api.mjs [接口地址]
 * 默认地址：https://campus-tree-hole-api.pages.dev
 *
 * 依次验证：
 *   1. 健康检查
 *   2. 管理员登录
 *   3. 数据看板
 *   4. 帖子 / 评论 / 举报列表
 *   5. 未授权访问应被拒绝
 *
 * 用 Node 的 fetch 而不是 curl，是为了避开 PowerShell 传参时
 * 把 JSON 里的双引号吃掉的问题（会误报成 MISSING_PASSWORD）。
 */
import { readAdminPassword } from '../../tools/lib/credentials.mjs'
const BASE = (process.argv[2] || 'https://campus-tree-hole-api.pages.dev').replace(/\/$/, '')
const PASSWORD = process.argv[3] || (await readAdminPassword())

let pass = 0
let fail = 0

function ok(name, extra = '') {
  pass += 1
  console.log(`  ✓ ${name}${extra ? '  ' + extra : ''}`)
}
function bad(name, extra = '') {
  fail += 1
  console.log(`  ✗ ${name}${extra ? '  ' + extra : ''}`)
}

console.log(`接口地址：${BASE}\n`)

/* 1. 健康检查 */
console.log('[1] 健康检查')
try {
  const res = await fetch(`${BASE}/api/health`)
  const body = await res.json()
  if (res.ok && body?.data?.ok) {
    ok('健康检查通过', `mode=${body.data.mode}`)
  } else {
    bad('健康检查未通过', `HTTP ${res.status}`)
  }
} catch (e) {
  bad('健康检查请求失败', e.message)
}

/* 2. 登录 */
console.log('\n[2] 管理员登录')
let token = null
try {
  const res = await fetch(`${BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })
  const body = await res.json()
  if (res.ok && body?.data?.token) {
    token = body.data.token
    ok('登录成功', `token ${token.length} 字符`)
  } else {
    bad('登录失败', `HTTP ${res.status} ${JSON.stringify(body)}`)
  }
} catch (e) {
  bad('登录请求失败', e.message)
}

/* 3~5 需要令牌 */
if (token) {
  const h = { Authorization: `Bearer ${token}` }

  console.log('\n[3] 数据看板')
  try {
    const t0 = Date.now()
    const res = await fetch(`${BASE}/api/admin/overview`, { headers: h })
    const body = await res.json()
    const ms = Date.now() - t0
    if (res.ok && body?.data?.totals) {
      ok('看板正常', `${ms}ms  ${JSON.stringify(body.data.totals)}`)
    } else {
      bad('看板异常', `HTTP ${res.status}`)
    }
  } catch (e) {
    bad('看板请求失败', e.message)
  }

  console.log('\n[4] 列表接口')
  for (const [label, path] of [
    ['帖子', '/api/admin/posts?page=1&size=5'],
    ['评论', '/api/admin/comments?page=1&size=5'],
    ['举报', '/api/admin/reports?page=1&size=5&status=all'],
  ]) {
    try {
      const res = await fetch(`${BASE}${path}`, { headers: h })
      const body = await res.json()
      if (res.ok && Array.isArray(body?.data?.items)) {
        ok(`${label}列表正常`, `共 ${body.data.total} 条`)
      } else {
        bad(`${label}列表异常`, `HTTP ${res.status}`)
      }
    } catch (e) {
      bad(`${label}列表请求失败`, e.message)
    }
  }

  console.log('\n[5] 鉴权')
  try {
    const res = await fetch(`${BASE}/api/admin/overview`)
    if (res.status === 401) ok('未带令牌被正确拒绝（401）')
    else bad('鉴权异常', `期望 401，实际 ${res.status}`)
  } catch (e) {
    bad('鉴权检查失败', e.message)
  }
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
process.exit(fail === 0 ? 0 : 1)
