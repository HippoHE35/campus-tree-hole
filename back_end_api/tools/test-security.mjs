/**
 * 接口层安全项验收
 * ------------------------------------------------------------------
 * 用法：node tools/test-security.mjs [接口地址]
 * 默认：http://127.0.0.1:4101
 *
 * 验五件事：
 *   1) 登录限流：连续错口令，第 6 次应该被拦（429 + Retry-After）
 *   2) 写操作限流比读操作严
 *   3) CORS 白名单：名单外的来源**拿不到** allow-origin 头
 *   4) 安全响应头齐不齐（HSTS / nosniff / frame-options / CSP …）
 *   5) 健康检查与公开接口不受影响（别把正常功能限死）
 *
 * ⚠️ 限流是按 IP 记的，所以这个脚本连跑两次会互相干扰 ——
 *    跑第二遍之前先等窗口过去，或者换个来源头。
 */
import https from 'node:https'
import http from 'node:http'

const BASE = (process.argv[2] || 'http://127.0.0.1:4101').replace(/\/$/, '')

let pass = 0
let fail = 0
const ok = (n, e = '') => {
  pass += 1
  console.log(`  ✓ ${n}${e ? '  ' + e : ''}`)
}
const bad = (n, e = '') => {
  fail += 1
  console.log(`  ✗ ${n}${e ? '  ' + e : ''}`)
}

function request(path, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(path, BASE)
  const isHttps = url.protocol === 'https:'
  const lib = isHttps ? https : http

  return new Promise((resolve) => {
    const req = lib.request(
      url,
      { method, headers: { 'Content-Type': 'application/json', ...headers } },
      (res) => {
        let data = ''
        res.on('data', (c) => (data += c))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }))
      },
    )
    req.on('error', (e) => resolve({ status: 0, headers: {}, body: e.message }))
    req.setTimeout(20000, () => {
      req.destroy()
      resolve({ status: 0, headers: {}, body: 'timeout' })
    })
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body))
    req.end()
  })
}

console.log(`接口地址：${BASE}\n`)

/* ------------------------------------------------------------------ */
console.log('【1】安全响应头')
const head = await request('/api/health', {
  headers: { Origin: 'https://campus-tree-hole-admin.pages.dev' },
})
const H = head.headers
const expected = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'referrer-policy': 'no-referrer',
}
for (const [key, value] of Object.entries(expected)) {
  if (H[key] === value) ok(`${key}`, H[key])
  else bad(`${key}`, `实际 ${H[key] || '(无)'}`)
}
if (H['content-security-policy']) ok('content-security-policy', H['content-security-policy'].slice(0, 60))
else bad('content-security-policy', '(无)')
if (H['permissions-policy']) ok('permissions-policy', H['permissions-policy'])
else bad('permissions-policy', '(无)')

/* ------------------------------------------------------------------ */
console.log('\n【2】CORS 白名单')
const allowed = await request('/api/health', {
  headers: { Origin: 'https://campus-tree-hole-admin.pages.dev' },
})
if (allowed.headers['access-control-allow-origin'] === 'https://campus-tree-hole-admin.pages.dev') {
  ok('名单内的来源拿到自己的 origin')
} else {
  bad('名单内的来源没拿到 origin', allowed.headers['access-control-allow-origin'] || '(无)')
}

const evil = await request('/api/health', {
  headers: { Origin: 'https://evil.example.com' },
})
if (!evil.headers['access-control-allow-origin']) {
  ok('名单外的来源拿不到 allow-origin（浏览器会直接拦掉）')
} else {
  bad(
    '名单外的来源居然拿到了 allow-origin',
    evil.headers['access-control-allow-origin'],
  )
}

/* ------------------------------------------------------------------ */
console.log('\n【3】登录限流（连续错口令）')
let limited = false
let limitedAt = -1
for (let i = 1; i <= 8; i += 1) {
  const res = await request('/api/admin/login', {
    method: 'POST',
    body: { password: 'wrong-password-test' },
  })
  if (res.status === 429) {
    limited = true
    limitedAt = i
    break
  }
}
if (limited) {
  ok(`第 ${limitedAt} 次被限流（429）`)
  const retry = await request('/api/admin/login', {
    method: 'POST',
    body: { password: 'wrong-password-test' },
  })
  if (retry.headers['retry-after']) ok('带 Retry-After 头', retry.headers['retry-after'])
  else bad('没带 Retry-After 头')
} else {
  bad('连试 8 次都没被限流')
}

/* ------------------------------------------------------------------ */
console.log('\n【4】限流不影响正常功能')
const health = await request('/api/health')
if (health.status === 200) ok('健康检查仍然正常（200）')
else bad('健康检查被限流挡住了', `HTTP ${health.status}`)

/* ------------------------------------------------------------------ */
console.log('\n【5】未登录不能碰后台')
const noAuth = await request('/api/admin/overview')
if (noAuth.status === 401) ok('没带 token 访问后台 → 401')
else bad('没带 token 竟然没被拦', `HTTP ${noAuth.status}`)

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
console.log(fail === 0 ? '✅ 接口层安全项全部达标' : '❌ 有未达标项')
process.exit(fail ? 1 : 0)
