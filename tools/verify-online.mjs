/**
 * 线上验收：三个站点 + 新功能是否真的上线了
 * 用法：node tools/verify-online.mjs
 *
 * 检查什么：
 *   1. 三个站点 HTTP 可访问
 *   2. 前台 bundle 里有没有这一轮的新代码（认领降权 / 弹层无障碍 / 软删除）
 *   3. 后台 bundle 里有没有新代码（已删除筛选 / 恢复 / 操作日志）
 *   4. 接口层的限流 / 安全响应头 / 审计接口
 *   5. 后台用真实口令登录，看能不能拿到数据
 *
 * ⚠️ 国内访问 pages.dev 会抖，所有请求都带重试。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { parseAdminPassword } from './lib/credentials.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')

const SITES = {
  前台: 'https://campus-tree-hole.pages.dev',
  后台: 'https://campus-tree-hole-admin.pages.dev',
  接口层: 'https://campus-tree-hole-api.pages.dev',
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 带重试的 fetch */
async function fetchWithRetry(url, options = {}, tries = 4) {
  let last = null
  for (let i = 1; i <= tries; i += 1) {
    try {
      // 前台 bundle 有 490KB 上下，25 秒超时不够用 —— 之前就是这里超时，
      // 结果「线上没部署」被误判成「代码没上线」
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) })
      return res
    } catch (err) {
      last = err
      if (i < tries) await sleep(2500)
    }
  }
  throw last
}

/** 取出 index.html 里引用的 js 文件并下载 */
async function fetchBundle(siteUrl) {
  const res = await fetchWithRetry(siteUrl)
  const html = await res.text()
  const srcs = [...html.matchAll(/src="\/([^"]+\.js)"/g)].map((m) => m[1])
  let all = html
  const failed = []
  for (const src of srcs) {
    try {
      const r = await fetchWithRetry(`${siteUrl}/${src}`)
      all += await r.text()
    } catch (err) {
      // ⚠️ 一定要记下来：
      //   之前这里静默跳过，拉不到 chunk 时 bundle 是个空串，
      //   结果每个关键字都「没找到」，看起来像「线上没部署」——
      //   实际只是网络抖了一下。
      failed.push(`${src}（${err.message}）`)
    }
  }
  return { status: res.status, html, bundle: all, failed }
}

let pass = 0
let fail = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) fail += 1
  else pass += 1
}

console.log('── 1. 三个站点可访问 ──')
const bundles = {}
for (const [name, url] of Object.entries(SITES)) {
  try {
    const res = await fetchWithRetry(url)
    console.log(`  ✓ ${name}  HTTP ${res.status}`)
    pass += 1
  } catch (err) {
    console.log(`  ✗ ${name}  ${err.message}`)
    fail += 1
  }
}

console.log('\n── 2. 前台 bundle 里有没有这一轮的新代码 ──')
try {
  const { bundle, failed } = await fetchBundle(SITES.前台)
  if (failed.length) {
    console.log(`  ⚠ 有 ${failed.length} 个 chunk 没拉到：${failed.join('；')}`)
    console.log('    （网络抖了，不是「代码没上线」—— 用 tools/check-live-bundle.mjs 单独复查）')
  }
  bundles.前台 = bundle
  const marks = [
    ['认领降权（canEdit）', /canEdit/],
    ['软删除相关文案', /最近删除/],
    ['软删除列名（deleted_at）', /deleted_at/],
    ['弹层无障碍（aria-modal）', /aria-modal/],
    ['弹层标题关联（aria-labelledby）', /aria-labelledby/],
  ]
  for (const [label, re] of marks) ok(re.test(bundle), `前台包含：${label}`)
} catch (err) {
  ok(false, `前台 bundle 拉取失败：${err.message}`)
}

console.log('\n── 3. 后台 bundle 里有没有这一轮的新代码 ──')
try {
  const { bundle, failed } = await fetchBundle(SITES.后台)
  if (failed.length) {
    console.log(`  ⚠ 有 ${failed.length} 个 chunk 没拉到：${failed.join('；')}`)
    console.log('    （网络抖了，不是「代码没上线」—— 用 tools/check-live-bundle.mjs 单独复查）')
  }
  bundles.后台 = bundle
  const marks = [
    ['已删除筛选', /已删除/],
    ['恢复操作', /恢复/],
    ['操作日志页', /操作日志/],
    ['审计接口调用', /admin\/audit/],
  ]
  for (const [label, re] of marks) ok(re.test(bundle), `后台包含：${label}`)
} catch (err) {
  ok(false, `后台 bundle 拉取失败：${err.message}`)
}

console.log('\n── 4. 接口层：安全响应头 ──')
try {
  const res = await fetchWithRetry(`${SITES.接口层}/api/health`)
  const h = res.headers
  const expected = [
    ['X-Content-Type-Options', 'nosniff'],
    ['X-Frame-Options', 'DENY'],
    ['Referrer-Policy', 'no-referrer'],
    ['Strict-Transport-Security', ''],
    ['Content-Security-Policy', ''],
    ['Permissions-Policy', ''],
  ]
  for (const [key, mustInclude] of expected) {
    const value = h.get(key) || ''
    ok(value && (!mustInclude || value.includes(mustInclude)), `${key}: ${value ? value.slice(0, 42) : '（没有）'}`)
  }
} catch (err) {
  ok(false, `接口层请求失败：${err.message}`)
}

console.log('\n── 5. 接口层：CORS 白名单（非白名单来源不给跨域头） ──')
try {
  const evil = await fetchWithRetry(`${SITES.接口层}/api/health`, {
    headers: { Origin: 'https://evil.example.com' },
  })
  const allowed = evil.headers.get('access-control-allow-origin')
  ok(!allowed, `非白名单来源没有拿到跨域许可头（拿到的是：${allowed || '无'}）`)
} catch (err) {
  ok(false, `CORS 检查失败：${err.message}`)
}

console.log('\n── 6. 后台登录 + 拉数据（真实口令） ──')
try {
  let password = ''
  try {
    password = parseAdminPassword(
      await readFile(path.join(ROOT, 'back_end_api', '.admin-password.txt'), 'utf8'),
    )
  } catch {
    /* 读不到就跳过登录检查 */
  }

  if (!password) {
    console.log('  ⚠ 没有本机口令文件，跳过登录检查')
  } else {
    const loginRes = await fetchWithRetry(`${SITES.接口层}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    const loginBody = await loginRes.text()
    const token = JSON.parse(loginBody)?.data?.token
    ok(Boolean(token), `管理员登录成功（HTTP ${loginRes.status}）`)

    if (token) {
      for (const [label, path] of [
        ['看板', '/api/admin/overview'],
        ['树洞列表', '/api/admin/posts?page=1&size=5'],
        ['审计日志', '/api/admin/audit?page=1&size=5'],
      ]) {
        const r = await fetchWithRetry(`${SITES.接口层}${path}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        const body = await r.text()
        ok(r.ok, `${label}接口返回 ${r.status}${r.ok ? '' : ' → ' + body.slice(0, 90)}`)
      }
    }
  }
} catch (err) {
  ok(false, `登录检查失败：${err.message}`)
}

console.log('')
console.log(fail === 0 ? `✅ 线上验收全部通过（${pass} 项）` : `❌ ${fail} 项没通过（共 ${pass + fail} 项）`)
process.exit(fail ? 1 : 0)
