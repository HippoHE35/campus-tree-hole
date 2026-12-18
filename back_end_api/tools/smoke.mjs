/**
 * 接口层端到端自检
 * ------------------------------------------------------------------
 * 用法：node --env-file-if-exists=.env tools/smoke.mjs
 *
 * 覆盖：健康检查、鉴权、越权访问、看板统计、增删改查、
 *       以及「删帖 → 评论级联删除」这条最容易出错的数据一致性链路。
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}`
const PASSWORD = await readAdminPassword()
const SUPABASE_URL = process.env.SUPABASE_URL || ''
const SUPABASE_KEY = process.env.SUPABASE_KEY || ''

let passed = 0
let failed = 0

/** 断言并记录结果 */
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1
    console.log(`  \u2713 ${name}`)
  } else {
    failed += 1
    console.log(`  \u2717 ${name}${detail ? ` \u2192 ${detail}` : ''}`)
  }
}

/** 直连 Supabase（用于准备/校验测试数据） */
async function supabase(table, options = {}) {
  const url = new URL(`${SUPABASE_URL}/rest/v1/${table}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    url.searchParams.set(key, String(value))
  }
  const response = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const text = await response.text()
  return { status: response.status, data: text ? JSON.parse(text) : null }
}

async function main() {
  console.log(`\n接口层自检 —— ${API_BASE}\n`)

  /* ---------------------------- 1. 健康检查 ---------------------------- */
  console.log('[1] 基础可用性')
  const health = await fetch(`${API_BASE}/api/health`)
  const healthBody = await health.json()
  check('GET /api/health 返回 ok', health.status === 200 && healthBody?.data?.ok === true)
  check('健康检查带有服务标识', healthBody?.data?.service === 'campus-treehole-api')

  /* ------------------------------ 2. 鉴权 ------------------------------ */
  console.log('\n[2] 鉴权与越权')
  const badLogin = await fetch(`${API_BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'definitely-wrong' }),
  })
  check('错误口令返回 401', badLogin.status === 401)

  const noToken = await fetch(`${API_BASE}/api/admin/overview`)
  check('未带 token 访问看板返回 401', noToken.status === 401)

  const fakeToken = await fetch(`${API_BASE}/api/admin/overview`, {
    headers: { Authorization: 'Bearer fake.token.value' },
  })
  check('伪造 token 被拒绝', fakeToken.status === 401)

  const login = await fetch(`${API_BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })
  const loginBody = await login.json()
  const token = loginBody?.data?.token
  check('正确口令换取到 token', login.status === 200 && Boolean(token))

  if (!token) {
    console.log('\n登录失败，后续用例无法执行')
    process.exit(1)
  }

  const auth = { Authorization: `Bearer ${token}` }

  const me = await fetch(`${API_BASE}/api/admin/me`, { headers: auth })
  const meBody = await me.json()
  check('GET /api/admin/me 返回管理员身份', me.status === 200 && meBody?.data?.role === 'admin')

  /* ----------------------------- 3. 数据看板 ---------------------------- */
  console.log('\n[3] 数据看板')
  const overview = await fetch(`${API_BASE}/api/admin/overview?days=7`, { headers: auth })
  const overviewBody = await overview.json()
  const totals = overviewBody?.data?.totals
  check('看板返回统计数字', overview.status === 200 && typeof totals?.posts === 'number')
  check('看板返回 7 天趋势', Array.isArray(overviewBody?.data?.trend) && overviewBody.data.trend.length === 7)
  check('趋势每项含 posts / comments', overviewBody?.data?.trend?.[0]?.posts !== undefined)

  /* --------------------------- 4. 列表与分页 --------------------------- */
  console.log('\n[4] 列表与分页')
  const posts = await fetch(`${API_BASE}/api/admin/posts?page=1&size=5`, { headers: auth })
  const postsBody = await posts.json()
  check('帖子列表可读', posts.status === 200 && Array.isArray(postsBody?.data?.items))
  check('帖子列表带总数', typeof postsBody?.data?.total === 'number')

  const comments = await fetch(`${API_BASE}/api/admin/comments?page=1&size=5`, { headers: auth })
  const commentsBody = await comments.json()
  check('评论列表可读', comments.status === 200 && Array.isArray(commentsBody?.data?.items))

  const reports = await fetch(`${API_BASE}/api/admin/reports?page=1&size=5&status=all`, {
    headers: auth,
  })
  const reportsBody = await reports.json()
  check('举报列表可读', reports.status === 200 && Array.isArray(reportsBody?.data?.items))
  if (reportsBody?.data?.degraded) {
    console.log(`    \u2139 ${reportsBody.data.notice}`)
  }

  /* ------------------- 5. 写测试数据 → 后台删除 → 级联校验 ------------------- */
  console.log('\n[5] 删除与级联一致性')

  // 5.1 造一条临时帖子 + 一条临时评论
  const created = await supabase('posts', {
    method: 'POST',
    body: [{ content: '【自检临时数据】这条帖子用于验证删除链路，稍后会被删除', image_url: null }],
  })
  const tempPost = Array.isArray(created.data) ? created.data[0] : null
  check('写入临时帖子成功', Boolean(tempPost?.id))

  if (tempPost?.id) {
    const createdComment = await supabase('comments', {
      method: 'POST',
      body: [{ post_id: tempPost.id, content: '【自检临时数据】临时评论' }],
    })
    const tempComment = Array.isArray(createdComment.data) ? createdComment.data[0] : null
    check('写入临时评论成功', Boolean(tempComment?.id))

    // 5.2 后台列表里应该能看到
    const search = await fetch(
      `${API_BASE}/api/admin/posts?page=1&size=50&keyword=${encodeURIComponent('自检临时数据')}`,
      { headers: auth },
    )
    const searchBody = await search.json()
    check(
      '后台列表能搜到临时帖子',
      (searchBody?.data?.items || []).some((item) => item.id === tempPost.id),
    )

    // 5.3 通过后台接口删除帖子
    const deleted = await fetch(`${API_BASE}/api/admin/posts/${tempPost.id}`, {
      method: 'DELETE',
      headers: auth,
    })
    check('后台删除帖子返回成功', deleted.status === 200)

    // 5.4 帖子没了，评论也应被外键级联删除
    const postCheck = await supabase('posts', { query: { id: `eq.${tempPost.id}` } })
    check('帖子已从数据库删除', Array.isArray(postCheck.data) && postCheck.data.length === 0)

    if (tempComment?.id) {
      const commentCheck = await supabase('comments', { query: { id: `eq.${tempComment.id}` } })
      check('评论随帖子级联删除', Array.isArray(commentCheck.data) && commentCheck.data.length === 0)
    }
  }

  /* ------------------------------ 6. 报错处理 ---------------------------- */
  console.log('\n[6] 异常处理')
  const notFound = await fetch(`${API_BASE}/api/admin/posts/not-a-real-id`, {
    method: 'DELETE',
    headers: auth,
  })
  check('删除不存在的帖子返回 404', notFound.status === 404)

  const badRoute = await fetch(`${API_BASE}/api/not-exist`)
  check('访问不存在的接口返回 404', badRoute.status === 404)

  const badStatus = await fetch(`${API_BASE}/api/admin/reports/00000000-0000-0000-0000-000000000000`, {
    method: 'PATCH',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'not-valid' }),
  })
  check('非法状态值返回 400', badStatus.status === 400)

  /* -------------------------------- 汇总 -------------------------------- */
  console.log(`\n──────────────────────────────`)
  console.log(`通过 ${passed} 项，失败 ${failed} 项`)
  console.log(`──────────────────────────────\n`)

  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('\n自检脚本异常：', err)
  process.exit(1)
})
