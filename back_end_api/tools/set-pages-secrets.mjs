/**
 * 精确上传 Pages 项目的加密密钥
 * ------------------------------------------------------------------
 * 用法：node tools/set-pages-secrets.mjs
 *
 * ⚠️ 为什么要用 Node 而不是 PowerShell 管道：
 *   PowerShell 把字符串管道给原生程序时会追加 CRLF，
 *   而口令哈希里有 $ 和 base64 结尾字符，多一个 \r 就会让校验失败
 *   （表现：接口返回 INVALID_CREDENTIALS，但哈希本地明明是对的）。
 *   这里用 Node 的 child_process 直接写 stdin，字节完全可控。
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnvFiles } from './lib/env.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_DIR = path.resolve(__dirname, '..')
const PROJECT = 'campus-tree-hole-api'

/**
 * 读 .env 与 .dev.vars
 * ------------------------------------------------------------------
 * ⚠️ 优先级写死在 tools/lib/env.mjs 里：.env 覆盖 .dev.vars，
 *    并且两个文件里同一个键值不同时会打冲突警告。
 *    （之前这里是 .dev.vars 覆盖 .env —— 结果旧哈希被传上了线，
 *      脚本还打印「已精确上传」，差点没发现线上还在认旧口令。）
 */
const { env } = await loadEnvFiles(API_DIR)

/**
 * 要上传的密钥
 * ------------------------------------------------------------------
 * ⚠️ 这里**一个都不能写死兜底**：
 *   写死了就等于把可用的凭据提交进仓库。
 *   之前这个文件里硬编码过 JWT 密钥和 admin123456 的口令哈希，
 *   仓库一旦公开，线上后台就等于对所有人敞开 ——
 *   哈希虽然推不出明文，但配合弱口令就能被撞出来。
 *   现在统一：只从 .env / .dev.vars 读，读不到直接报错、不上传。
 */
const SECRETS = {
  SUPABASE_KEY: env.SUPABASE_KEY || '',
  JWT_SECRET: env.JWT_SECRET || '',
  ADMIN_PASSWORD_HASH: env.ADMIN_PASSWORD_HASH || '',
}

/**
 * 后台特权通道密钥
 * ------------------------------------------------------------------
 * 这个值**不能**像上面几个一样写死兜底 —— 写死就等于进了代码仓库。
 * 只从 .env / .dev.vars 读，读不到就跳过并提示。
 */
if (env.ADMIN_DELETE_KEY) {
  SECRETS.ADMIN_DELETE_KEY = env.ADMIN_DELETE_KEY
} else {
  console.warn(
    '⚠️  .env 里没有 ADMIN_DELETE_KEY，跳过该密钥。\n' +
      '    后台的「删除帖子 / 删除评论 / 标记举报已处理」会因权限不足失败，\n' +
      '    请在 back_end_api/.env 里补一行 ADMIN_DELETE_KEY=<64位随机十六进制>。',
  )
}

function putSecret(name, value) {
  return new Promise((resolve) => {
    const p = spawn(
      'npx.cmd',
      ['wrangler', 'pages', 'secret', 'put', name, '--project-name', PROJECT],
      { cwd: API_DIR, shell: true, stdio: ['pipe', 'pipe', 'pipe'] },
    )
    let out = ''
    p.stdout.on('data', (d) => {
      out += d.toString()
    })
    p.stderr.on('data', (d) => {
      out += d.toString()
    })
    // 只写值本身，不加换行
    p.stdin.write(value)
    p.stdin.end()
    p.on('close', (code) => resolve({ code, out }))
  })
}

/** Cloudflare API 偶尔瞬断，重试三次 */
async function putSecretWithRetry(name, value) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const r = await putSecret(name, value)
    if (/Success/i.test(r.out)) return r
    if (attempt < 3) {
      console.log(`   ↻ ${name} 第 ${attempt} 次失败，3 秒后重试`)
      await new Promise((r2) => setTimeout(r2, 3000))
    }
  }
  return { code: 1, out: '' }
}

for (const [name, value] of Object.entries(SECRETS)) {
  if (!value) {
    console.error(`❌ .env 里没有 ${name}，拒绝上传（不写死兜底值）`)
    console.error(`   请在 back_end_api/.env 里补一行 ${name}=...`)
    process.exit(1)
  }

  const r = await putSecretWithRetry(name, value)
  const ok = /Success/i.test(r.out)
  console.log(`${ok ? '✅' : '❌'} ${name}  (长度 ${value.length})`)
  if (!ok) {
    console.log(r.out.split('\n').slice(-6).join('\n'))
    process.exit(1)
  }
}
console.log('\n全部密钥已精确上传，请重新部署后验证登录。')
