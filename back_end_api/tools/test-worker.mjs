/**
 * Worker 入口本地自测
 * ------------------------------------------------------------------
 * 用法：node --env-file-if-exists=.env tools/test-worker.mjs
 *
 * 作用：在不部署到 Cloudflare 的前提下，验证 src/worker.js 的
 *      fetch 签名、env 读取、鉴权链路都能正常工作。
 *      部署后如果出，先用这个脚本排除代码问题。
 */
import worker from '../src/worker.js'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

const BASE = process.env.API_BASE || 'http://127.0.0.1:4100'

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

/** 用 Worker 的方式发一次请求 */
async function call(path, options = {}) {
  const response = await worker.fetch(
    new Request(`${BASE}${path}`, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    }),
    process.env, // Workers 里这里换成 env（vars + secrets）
    {},
  )
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

async function main() {
  console.log(`\nWorker 入口自检 —— 模拟 Cloudflare fetch 签名\n`)

  const health = await call('/api/health')
  check('GET /api/health 返回 ok', health.status === 200 && health.body?.data?.ok === true)

  const noAuth = await call('/api/admin/overview')
  check('未带 token 返回 401', noAuth.status === 401)

  const login = await call('/api/admin/login', {
    method: 'POST',
    body: { password: await readAdminPassword() },
  })
  const token = login.body?.data?.token
  check('登录能换取 token', login.status === 200 && Boolean(token))

  if (token) {
    const overview = await call('/api/admin/overview?days=7', {
      headers: { Authorization: `Bearer ${token}` },
    })
    check(
      '带 token 能取到看板统计',
      overview.status === 200 && typeof overview.body?.data?.totals?.posts === 'number',
      JSON.stringify(overview.body),
    )
  }

  console.log(`\n通过 ${passed} 项，失败 ${failed} 项\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
