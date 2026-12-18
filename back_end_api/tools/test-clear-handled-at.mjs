/**
 * 验证「状态退回待处理 → 处理时间被清空」
 * ------------------------------------------------------------------
 * 用法：node tools/test-clear-handled-at.mjs
 *
 * 背景：updateReport 以前只在 status 变化时写 handled_at，
 * 从「已处理」退回「待处理」时旧的 handled_at 会留在库里，
 * 导致一条 status=open 的举报却带着处理时间，语义自相矛盾。
 */
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

/** 后台管理员口令：环境变量 → .admin-password.txt → 开发默认值 */
const PASSWORD = await readAdminPassword()
const API = 'https://campus-tree-hole-api.pages.dev'

let fail = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) fail += 1
}

const login = await (
  await fetch(`${API}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })
).json()
const token = login.data.token
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
console.log('管理员登录成功\n')

const list = await (await fetch(`${API}/api/admin/reports?status=all`, { headers: H })).json()
const rows = list.data.items
const target = rows.find((r) => r.status === 'open')
if (!target) {
  console.error('没有 status=open 的举报，无法测试')
  process.exit(1)
}
console.log(`测试对象：${target.id.slice(0, 8)}  reason=${target.reason}`)

const patch = async (id, status) =>
  (
    await fetch(`${API}/api/admin/reports/${id}`, {
      method: 'PATCH',
      headers: H,
      body: JSON.stringify({ status }),
    })
  ).json()

// 无论中途哪一步失败，最后都要把这条举报还原成测试前的状态，
// 不能让验收脚本在演示数据里留下痕迹。
try {
  console.log('\n【1】置为「已处理」')
  const r1 = await patch(target.id, 'handled')
  const after1 = r1.data
  ok(after1.status === 'handled', `status = ${after1.status}`)
  ok(!!after1.handledAt, `handledAt 已写入 = ${after1.handledAt}`)

  console.log('\n【2】退回「待处理」')
  const r2 = await patch(target.id, 'open')
  const after2 = r2.data
  ok(after2.status === 'open', `status = ${after2.status}`)
  ok(after2.handledAt === null, `handledAt 已清空（实际 ${JSON.stringify(after2.handledAt)}）`)

  console.log('\n【3】数据库里确认真的清掉了')
  const re = await (await fetch(`${API}/api/admin/reports?status=all`, { headers: H })).json()
  const row = re.data.items.find((r) => r.id === target.id)
  ok(row.handledAt === null, `列表接口返回 handledAt = ${JSON.stringify(row.handledAt)}`)

  console.log('\n【4】收尾：状态与初始一致')
  ok(row.status === 'open', `status 回到 open（实际 ${row.status}）`)
} finally {
  await patch(target.id, target.status)
  const re = await (await fetch(`${API}/api/admin/reports?status=all`, { headers: H })).json()
  const row = re.data.items.find((r) => r.id === target.id)
  console.log(
    `\n【收尾】已还原：status=${row.status}  handledAt=${JSON.stringify(row.handledAt)}`,
  )
}

console.log(fail === 0 ? '\n✅ 通过' : `\n✗ ${fail} 项未通过`)
process.exit(fail === 0 ? 0 : 1)
