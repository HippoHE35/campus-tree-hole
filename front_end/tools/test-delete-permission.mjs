/**
 * 归属机制 · 第二阶段验收（执行 04_post_owner_enforce.sql 之后跑）
 * ------------------------------------------------------------------
 * 用法：node tools/test-delete-permission.mjs
 *
 * 验证五件事：
 *   1. 本人删自己的树洞 → 成功
 *   2. 换个身份串删同一条 → 被数据库拦住（这是本次功能的安全底线）
 *   3. 删帖之后，它下面的评论、举报、归属记录全部自动消失（级联）
 *   4. 后台（接口层）删帖仍然可用 —— 走的是特权通道
 *   5. 后台标记举报「已处理」仍然可用 —— 收紧权限没把后台打坏
 *
 * 全部用完会把测试数据清理干净。
 */
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

/** 后台管理员口令：环境变量 → .admin-password.txt → 开发默认值 */
const PASSWORD = await readAdminPassword()
const SUPABASE_URL = 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const SUPABASE_KEY = 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'
const API = 'https://campus-tree-hole-api.pages.dev'

/** 本次测试用的两个身份串 */
const OWNER_A = 'test_owner_aaaaaaaaaaaaaaaaaaaaaaaa'
const OWNER_B = 'test_owner_bbbbbbbbbbbbbbbbbbbbbbbb'

let fail = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) fail += 1
}

async function rest(path, { method = 'GET', body, owner } = {}) {
  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
  }
  if (owner) headers['x-owner-id'] = owner

  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: res.status, data, raw: text }
}

/** 造一条带评论的测试帖子 */
async function makePost() {
  const created = await rest('rpc/create_post', {
    method: 'POST',
    owner: OWNER_A,
    body: { p_content: `【删除权限验收】${Date.now()}`, p_image_url: null },
  })
  if (created.status !== 200 || !created.data) {
    throw new Error(`create_post 失败：${created.status} ${String(created.raw).slice(0, 200)}`)
  }
  const postId = created.data

  // 挂两条评论
  for (const content of ['第一条评论', '第二条评论']) {
    await rest('comments', {
      method: 'POST',
      owner: OWNER_A,
      body: { post_id: postId, content },
    })
  }

  // 挂一条举报
  await rest('reports', {
    method: 'POST',
    owner: OWNER_A,
    body: { post_id: postId, reason: '验收用举报' },
  })

  return postId
}

console.log('【0】准备测试数据')
let postId
try {
  postId = await makePost()
  console.log(`  测试帖子 ${postId}`)
} catch (err) {
  console.log(`  ✗ ${err.message}`)
  console.log('\n  请先执行 03_post_owner_setup.sql（建表与函数）')
  process.exit(1)
}

console.log('\n【1】本人删自己的树洞 → 应该成功')
const before = await rest(`comments?post_id=eq.${postId}&select=id`)
const reportsBefore = await rest(`reports?post_id=eq.${postId}&select=id`)
// 归属表开了行级安全，只有带对身份串才读得到 —— 不带就永远是 0 条
const ownersBefore = await rest(`post_owners?post_id=eq.${postId}&select=post_id`, {
  owner: OWNER_A,
})
console.log(
  `  删除前：评论 ${before.data?.length ?? 0} 条 / 举报 ${reportsBefore.data?.length ?? 0} 条 / 归属 ${ownersBefore.data?.length ?? 0} 条`,
)

const delMine = await rest(`posts?id=eq.${postId}`, { method: 'DELETE', owner: OWNER_A })
// PostgREST 删成功返回 204（没要返回体）；返回 200 是带了 Prefer: return=representation 的情况
ok(
  delMine.status === 200 || delMine.status === 204,
  `本人删除 → HTTP ${delMine.status}`,
)

const gone = await rest(`posts?id=eq.${postId}&select=id`)
ok(gone.status === 200 && (!gone.data || gone.data.length === 0), '帖子已从库里消失')

console.log('\n【2】级联清理')
const commentsAfter = await rest(`comments?post_id=eq.${postId}&select=id`)
const reportsAfter = await rest(`reports?post_id=eq.${postId}&select=id`)
const ownersAfter = await rest(`post_owners?post_id=eq.${postId}&select=post_id`, {
  owner: OWNER_A,
})
ok(!commentsAfter.data || commentsAfter.data.length === 0, `评论已级联清除（剩 ${commentsAfter.data?.length ?? 0} 条）`)
ok(!reportsAfter.data || reportsAfter.data.length === 0, `举报已级联清除（剩 ${reportsAfter.data?.length ?? 0} 条）`)
ok(!ownersAfter.data || ownersAfter.data.length === 0, `归属记录已级联清除（剩 ${ownersAfter.data?.length ?? 0} 条）`)

console.log('\n【3】换个身份删别人的帖子 → 必须被拦住')
const victim = await makePost()
console.log(`  目标帖子 ${victim}`)

const delOther = await rest(`posts?id=eq.${victim}`, { method: 'DELETE', owner: OWNER_B })
const stillThere = await rest(`posts?id=eq.${victim}&select=id`)
ok(stillThere.status === 200 && stillThere.data?.length === 1, `换了身份也删不掉（HTTP ${delOther.status}，帖子还在）`)

console.log('\n【4】后台通道仍然可用')
const login = await (
  await fetch(`${API}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })
).json()
const token = login.data?.token
ok(Boolean(token), '管理员登录成功')

if (token) {
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  const adminDel = await fetch(`${API}/api/admin/posts/${victim}`, { method: 'DELETE', headers: H })
  const body = await adminDel.text()
  ok(adminDel.status === 200, `后台删帖 → HTTP ${adminDel.status} ${body.slice(0, 120)}`)

  const afterAdmin = await rest(`posts?id=eq.${victim}&select=id`)
  ok(!afterAdmin.data || afterAdmin.data.length === 0, '后台确实把帖子删掉了')
}

console.log('\n【5】后台改举报状态仍然可用')
const victim2 = await makePost()
const list = await (await fetch(`${API}/api/admin/reports?status=all`, { headers: { Authorization: `Bearer ${token}` } })).json()
const target = list.data?.items?.find((r) => r.reason === '验收用举报')
if (target) {
  const patch = await fetch(`${API}/api/admin/reports/${target.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'handled' }),
  })
  const patchBody = await patch.text()
  ok(patch.status === 200, `标记已处理 → HTTP ${patch.status} ${patchBody.slice(0, 120)}`)
} else {
  ok(false, '没找到验收用的举报')
}

console.log('\n【6】清理剩余测试数据')
const left = await rest('posts?select=id&content=like.*验收*')
if (left.data?.length) {
  for (const row of left.data) {
    await rest(`posts?id=eq.${row.id}`, { method: 'DELETE', owner: OWNER_A })
  }
  console.log(`  清理了 ${left.data.length} 条残留`)
} else {
  console.log('  没有残留')
}

console.log(fail === 0 ? '\n✅ 第二阶段全部通过' : `\n✗ ${fail} 项未通过`)
process.exit(fail === 0 ? 0 : 1)
