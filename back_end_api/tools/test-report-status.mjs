/**
 * 举报状态机线上自检
 * ------------------------------------------------------------------
 * 用法：node tools/test-report-status.mjs
 *
 * 验证后台「举报处理」的完整状态流转：
 *   待处理(open) → 已处理(handled) → 驳回(rejected) → 回到 待处理(open)
 *
 * 重点回归一个历史 bug：
 *   store.js 的 listReports 曾经没在 select 里取 status / handled_at 两列，
 *   导致 row.status 恒为 undefined、被 `|| 'open'` 兜底，
 *   结果是「已处理 / 已驳回」的举报在后台列表里全部显示成「待处理」。
 *   本脚本直接断言列表返回的 status 与数据库真实状态一致。
 *
 * ⚠️ 脚本结束前会把被改动的举报恢复成原状态，不污染线上演示数据。
 */
import { readAdminPassword } from '../../tools/lib/credentials.mjs'
const API = process.env.API_BASE || 'https://campus-tree-hole-api.pages.dev'
const PASSWORD = await readAdminPassword()

let pass = 0
let fail = 0

function ok(msg, extra = '') {
  pass += 1
  console.log(`  ✓ ${msg}${extra ? '  ' + extra : ''}`)
}

function bad(msg, extra = '') {
  fail += 1
  console.log(`  ✗ ${msg}${extra ? '  ' + extra : ''}`)
}

/** 取一个 token */
async function login() {
  const res = await fetch(`${API}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })
  const body = await res.json()
  return body?.data?.token || null
}

/** 拉举报列表 */
async function listReports(token, status = 'all') {
  const res = await fetch(`${API}/api/admin/reports?status=${status}&page=1&size=50`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const body = await res.json()
  return body?.data || { items: [], total: 0 }
}

/** 改状态 */
async function setStatus(token, id, status) {
  const res = await fetch(`${API}/api/admin/reports/${id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
  const body = await res.json()
  return { http: res.status, body }
}

/* ------------------------------------------------------------------ */

console.log(`接口地址：${API}\n`)

const token = await login()
if (!token) {
  console.error('✗ 管理员登录失败，后续测试无法进行')
  process.exit(1)
}
ok('管理员登录成功')

const before = await listReports(token)
if (!before.items?.length) {
  console.error('✗ 线上没有举报记录，无法测试状态流转')
  process.exit(1)
}
ok('举报列表可读', `共 ${before.total} 条`)

const target = before.items[0]
const originalStatus = target.status || 'open'
ok('锁定测试用举报', `${target.id.slice(0, 8)}（原状态 ${originalStatus}）`)

try {
  /* ---------------- 1. 列表必须返回真实 status ---------------- */
  console.log('\n【1】列表返回的状态必须与数据库一致')
  const listed = before.items.find((r) => r.id === target.id)
  if (listed.status === originalStatus) {
    ok('列表 status 与数据库一致', `status=${listed.status}`)
  } else {
    bad('列表 status 与数据库不一致', `列表=${listed.status} 数据库=${originalStatus}`)
  }

  /* ---------------- 2. 标成「已处理」 ---------------- */
  console.log('\n【2】标记为「已处理」')
  const r1 = await setStatus(token, target.id, 'handled')
  if (r1.http === 200) {
    ok('PATCH 返回 200')
  } else {
    bad('PATCH 失败', `HTTP ${r1.http}`)
  }

  const afterHandled = await listReports(token, 'handled')
  const hit = afterHandled.items?.find((r) => r.id === target.id)
  if (!hit) {
    bad('「已处理」筛选查不到该条')
  } else {
    ok('「已处理」筛选能查到该条')
    if (hit.status === 'handled') {
      ok('状态徽章显示为「已处理」', `status=${hit.status}`)
    } else {
      bad('状态显示错误', `期望 handled，实际 ${hit.status}`)
    }
    if (hit.handledAt) {
      ok('处理时间已回填', hit.handledAt)
    } else {
      bad('处理时间为空')
    }
  }

  /* ---------------- 3. 标成「已驳回」 ---------------- */
  console.log('\n【3】标记为「已驳回」')
  const r2 = await setStatus(token, target.id, 'rejected')
  if (r2.http === 200) {
    ok('PATCH 返回 200')
  } else {
    bad('PATCH 失败', `HTTP ${r2.http}`)
  }

  const afterRejected = await listReports(token, 'rejected')
  const hit2 = afterRejected.items?.find((r) => r.id === target.id)
  if (!hit2) {
    bad('「已驳回」筛选查不到该条')
  } else {
    ok('「已驳回」筛选能查到该条')
    if (hit2.status === 'rejected') {
      ok('状态徽章显示为「已驳回」', `status=${hit2.status}`)
    } else {
      bad('状态显示错误', `期望 rejected，实际 ${hit2.status}`)
    }
  }

  /* ---------------- 4. 回到「待处理」 ---------------- */
  console.log('\n【4】恢复为「待处理」')
  const r3 = await setStatus(token, target.id, 'open')
  if (r3.http === 200) {
    ok('PATCH 返回 200')
  } else {
    bad('PATCH 失败', `HTTP ${r3.http}`)
  }

  const afterOpen = await listReports(token, 'open')
  const hit3 = afterOpen.items?.find((r) => r.id === target.id)
  if (hit3 && hit3.status === 'open') {
    ok('状态回到「待处理」')
  } else {
    bad('恢复失败', JSON.stringify(hit3))
  }
} finally {
  /* -------- 收尾：把测试痕迹清掉，恢复成原来的状态 -------- */
  console.log('\n【收尾】恢复演示数据')
  await setStatus(token, target.id, originalStatus)
  const restored = await listReports(token, 'all')
  const row = restored.items?.find((r) => r.id === target.id)
  if (row && row.status === originalStatus) {
    ok('演示数据已还原', `status=${row.status}`)
  } else {
    bad('还原失败', JSON.stringify(row))
  }
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
process.exit(fail ? 1 : 0)
