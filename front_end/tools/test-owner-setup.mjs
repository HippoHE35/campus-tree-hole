/**
 * 归属机制 · 第一阶段验收（执行 03_post_owner_setup.sql 之后跑）
 * ------------------------------------------------------------------
 * 用法：node tools/test-owner-setup.mjs
 *
 * 验证六件事：
 *   1. 带 x-owner-id 请求头 → 数据库能读到它
 *   2. 不带请求头          → 读不到（说明权限判定不是靠猜的）
 *   3. create_post 能发帖，并且自动写好归属记录
 *   4. 归属表只查得到自己的那一条（RLS 生效）
 *   5. 换个身份串就查不到这条帖子
 *   6. 发出来的帖子正文确实在库里
 *
 * 这一阶段不碰删除权限 —— 收紧权限在 04_post_owner_enforce.sql 之后验证。
 */
const SUPABASE_URL = 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const SUPABASE_KEY = 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'

/** 本次测试用的身份串（和浏览器里生成的是同一套机制） */
const OWNER_A = 'test_owner_aaaaaaaaaaaaaaaaaaaaaaaa'
const OWNER_B = 'test_owner_bbbbbbbbbbbbbbbbbbbbbbbb'

let fail = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) fail += 1
}

/** 直接打 PostgREST，绕开 supabase-js，方便精确控制请求头 */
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

console.log('【1】请求头能不能被数据库读到')
const echoed = await rest('rpc/echo_owner_id', { owner: OWNER_A })
ok(
  echoed.status === 200 && echoed.data === OWNER_A,
  `带 x-owner-id 调用 echo_owner_id → ${echoed.status} ${JSON.stringify(echoed.data)}`,
)

const echoedNone = await rest('rpc/echo_owner_id')
ok(
  echoedNone.status === 200 && echoedNone.data === '',
  `不带请求头调用 echo_owner_id → ${JSON.stringify(echoedNone.data)}`,
)

console.log('\n【2】发帖并写好归属')
const content = `【归属机制验收】${Date.now()} 这条会被自动删除`
const created = await rest('rpc/create_post', {
  method: 'POST',
  owner: OWNER_A,
  body: { p_content: content, p_image_url: null },
})

if (created.status !== 200 || !created.data) {
  console.log(`  ✗ create_post 失败：${created.status} ${created.raw?.slice(0, 200)}`)
  console.log('\n  可能原因：03_post_owner_setup.sql 还没执行，或者 PostgREST 还没刷新函数缓存')
  console.log('  （等 10~30 秒后重试，或到 Supabase 后台 → Data API → 重启一次）')
  process.exit(1)
}

const postId = created.data
ok(true, `create_post 返回帖子 id ${postId}`)

console.log('\n【3】归属记录写进去了')
const owners = await rest('post_owners?post_id=eq.' + postId, { owner: OWNER_A })
ok(owners.status === 200 && Array.isArray(owners.data) && owners.data.length === 1, '本人能查到这条帖子的归属记录')
ok(
  Array.isArray(owners.data) && owners.data[0]?.owner_id === OWNER_A,
  `归属记录里的 owner_id 是本人（${owners.data?.[0]?.owner_id}）`,
)

console.log('\n【4】换个身份就查不到')
const ownersB = await rest('post_owners?post_id=eq.' + postId, { owner: OWNER_B })
ok(
  ownersB.status === 200 && (!ownersB.data || ownersB.data.length === 0),
  `换个身份串查同一张帖子 → 查不到（RLS 生效）`,
)

const ownersNoHeader = await rest('post_owners?post_id=eq.' + postId)
ok(
  ownersNoHeader.status === 200 && (!ownersNoHeader.data || ownersNoHeader.data.length === 0),
  '不带身份串查归属 → 查不到',
)

console.log('\n【5】正文确实写进 posts 了')
const post = await rest('posts?id=eq.' + postId + '&select=id,content', { owner: OWNER_A })
ok(post.status === 200 && Array.isArray(post.data) && post.data.length === 1, 'posts 表里能查到这条帖子')

console.log('\n【6】清理测试数据')
const removed = await rest('posts?id=eq.' + postId, { method: 'DELETE', owner: OWNER_A })
ok(removed.status === 200, `删除测试帖子 → ${removed.status}`)

const gone = await rest('posts?id=eq.' + postId + '&select=id', { owner: OWNER_A })
ok(gone.status === 200 && (!gone.data || gone.data.length === 0), '测试帖子已从库里消失')

console.log(fail === 0 ? '\n✅ 第一阶段全部通过' : `\n✗ ${fail} 项未通过`)
process.exit(fail === 0 ? 0 : 1)
