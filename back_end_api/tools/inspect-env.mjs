/**
 * 检查 .env 里配置了哪些键、每个键是什么类型
 * ------------------------------------------------------------------
 * 用法：node tools/inspect-env.mjs
 *
 * ⚠️ 绝不打印任何密钥的明文，只打印长度和类型。
 *
 * 为什么需要这个：
 *   决定「后台能不能看到被软删除的帖子」取决于接口层用的是
 *   什么身份的密钥 ——
 *     publishable / anon key → 受 RLS 约束，看不见就是看不见
 *     service_role key      → 绕过 RLS，什么都能看
 *   这个判断错了，整套权限设计就会白改。
 *
 * 顺带检查：有没有还在用开发默认值的敏感项
 * （JWT_SECRET 用了默认值 = 线上令牌可被伪造）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ENV_FILE = path.resolve(__dirname, '../.env')

/** 开发态默认值（和 src/config.js 里的一致） */
const DEV_DEFAULTS = {
  JWT_SECRET: 'shudong-dev-insecure-secret-please-change',
  ADMIN_PASSWORD: 'admin123456',
}

/** 判断密钥是哪种身份 */
function keyKind(value) {
  if (!value) return '(空)'
  if (value.startsWith('sb_publishable')) return 'publishable（anon，受 RLS 约束）'
  if (value.startsWith('sb_secret')) return 'secret key（新式 service_role，绕过 RLS）'
  if (value.startsWith('eyJ')) return 'JWT（service_role，绕过 RLS）'
  return '（其他 / 自定义）'
}

const env = {}
if (fs.existsSync(ENV_FILE)) {
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (!match) continue
    env[match[1]] = match[2].replace(/^["']|["']$/g, '')
  }
}

console.log('=== .env 配置项（不打印明文）===\n')
for (const [name, value] of Object.entries(env)) {
  const sensitive = /KEY|SECRET|PASSWORD|TOKEN/i.test(name)
  if (sensitive) {
    console.log(`  ${name.padEnd(24)} 长度 ${String(value.length).padStart(3)}  → ${keyKind(value)}`)
  } else {
    console.log(`  ${name.padEnd(24)} = ${value.slice(0, 64)}`)
  }
}

console.log('\n=== 开发默认值检查 ===')
let problem = 0
for (const [name, devValue] of Object.entries(DEV_DEFAULTS)) {
  if (!env[name]) continue
  if (env[name] === devValue) {
    console.log(`  ⚠️  ${name} 还在用开发默认值 —— 线上会被知道 / 能被伪造`)
    problem += 1
  } else {
    console.log(`  ✅ ${name} 已改过`)
  }
}

const kind = keyKind(env.SUPABASE_KEY)
console.log('\n=== 关键结论 ===')
console.log(`  接口层用的密钥类型：${kind}`)
if (/绕过 RLS/.test(kind)) {
  console.log('  → 后台能直接看到全部数据（含软删除的帖），不需要额外的 RLS 放行通道')
} else {
  console.log('  → 后台也受 RLS 约束：')
  console.log('     要让后台看见被软删除的帖子，必须在 RLS 策略里给后台通道开口子')
}
process.exit(problem ? 1 : 0)
