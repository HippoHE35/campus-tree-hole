/**
 * 核对线上后台当前真正生效的管理员口令
 * 用法：node tools/probe-admin-password.mjs [接口地址]
 *
 * 分别用「.admin-password.txt 里的新口令」和「旧开发默认口令」去登录，
 * 看看线上到底认哪个 —— 密钥上传环节出过「本地改了但没传上去」的岔子，
 * 不实测就不知道线上跑的是哪一套。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { parseAdminPassword } from './lib/credentials.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const API = (process.argv[2] || 'https://campus-tree-hole-api.pages.dev').replace(/\/$/, '')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function tryLogin(label, password) {
  // 国内访问 Cloudflare pages.dev 抖动很常见，重试三次再判定
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(`${API}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
        signal: AbortSignal.timeout(20000),
      })
      const text = await res.text()
      const ok = res.ok && text.includes('"token"')
      console.log(`${ok ? '✅ 能登录' : '❌ 不能登录'}  ${label}  (HTTP ${res.status})`)
      return ok
    } catch (err) {
      if (attempt === 3) {
        console.log(`⚠  ${label}  请求失败（重试 3 次仍不通）：${err.message}`)
        return false
      }
      console.log(`   ↻ ${label} 第 ${attempt} 次失败（${err.message}），3 秒后重试`)
      await sleep(3000)
    }
  }
  return false
}

let newPassword = ''
try {
  const raw = await readFile(path.join(ROOT, 'back_end_api', '.admin-password.txt'), 'utf8')
  newPassword = parseAdminPassword(raw)
} catch {
  console.log('⚠  没有找到 back_end_api/.admin-password.txt')
}

console.log(`接口地址：${API}\n`)

const results = []
if (newPassword) results.push(await tryLogin('本机 .admin-password.txt 里的口令', newPassword))
results.push(await tryLogin('旧开发默认口令 admin123456', 'admin123456'))

console.log('')
if (results[0] === true) {
  console.log('→ 线上认的是新口令 ✅')
} else if (results[results.length - 1] === true) {
  console.log('→ ❌ 线上还在认旧口令 —— 新哈希没传上去，需要重新上传密钥并重新部署')
} else {
  console.log('→ 两个口令都不对，线上状态未知，需要人工检查')
}
