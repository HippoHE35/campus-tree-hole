/**
 * 哈希口令路径自测
 * ------------------------------------------------------------------
 * 用法：node tools/test-password-hash.mjs
 *
 * 背景：线上会用 ADMIN_PASSWORD_HASH（PBKDF2 哈希）而不是明文口令。
 *      这条路径在部署前的 dry-run 里暴露过一个「给 const 重新赋值」的
 *      硬错误，本脚本把它固化成回归用例，避免以后再犯。
 */
import { hashPassword, verifyPassword } from '../src/auth.js'
import { createHandler } from '../src/handler.js'

let passed = 0
let failed = 0

function check(name, ok, detail = '') {
  if (ok) {
    passed += 1
    console.log(`  \u2713 ${name}`)
  } else {
    failed += 1
    console.log(`  \u2717 ${name}${detail ? ` \u2192 ${detail}` : ''}`)
  }
}

const REAL_PASSWORD = 'new-strong-password-2026'

async function main() {
  console.log('\n哈希口令路径自检\n')

  // 1) 生成哈希
  const hashed = await hashPassword(REAL_PASSWORD)
  console.log(`  生成的哈希：${hashed.slice(0, 38)}...`)
  check('哈希格式为 pbkdf2$迭代$salt$hash', /^pbkdf2\$\d+\$[^$]+\$[^$]+$/.test(hashed))

  // 2) 基础校验函数
  check('正确口令校验通过', await verifyPassword(REAL_PASSWORD, hashed))
  check('错误口令校验失败', !(await verifyPassword('wrong-password', hashed)))

  // 3) 用「只配了哈希」的环境起一个 handler
  const handler = createHandler({
    SUPABASE_URL: 'https://nhxgiyxxotcgrdpeiqrl.supabase.co',
    SUPABASE_KEY: 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS',
    ADMIN_PASSWORD_HASH: hashed,
    // 明文故意填一个错的，确认配了哈希之后明文不再被接受
    ADMIN_PASSWORD: 'stale-plain-password',
    JWT_SECRET: 'test-secret-for-hash-path',
  })

  const login = async (password) => {
    // createHandler 直接返回处理函数，签名是 (Request) => Response
    const response = await handler(
      new Request('http://local/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      }),
    )
    return { status: response.status, body: await response.json() }
  }

  // 4) 关键用例：之前就是这里 500
  const good = await login(REAL_PASSWORD)
  check('用哈希对应的口令登录成功', good.status === 200 && Boolean(good.body?.data?.token),
    `HTTP ${good.status} ${JSON.stringify(good.body)}`)

  const stale = await login('stale-plain-password')
  check('配了哈希后，旧明文口令不再被接受', stale.status === 401,
    `HTTP ${stale.status}`)

  const wrong = await login('totally-wrong')
  check('错误口令被拒绝', wrong.status === 401, `HTTP ${wrong.status}`)

  // 5) 改口令接口也要能用哈希路径
  const token = good.body?.data?.token
  if (token) {
    const change = await handler(
      new Request('http://local/api/admin/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ oldPassword: REAL_PASSWORD, newPassword: 'another-strong-pw' }),
      }),
    )
    const body = await change.json()
    check('改口令接口在哈希模式下可用', change.status === 200 && Boolean(body?.data?.passwordHash),
      `HTTP ${change.status} ${JSON.stringify(body)}`)
  }

  console.log(`\n通过 ${passed} 项，失败 ${failed} 项\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
