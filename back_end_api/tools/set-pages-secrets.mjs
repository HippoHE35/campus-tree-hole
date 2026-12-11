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
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_DIR = path.resolve(__dirname, '..')
const PROJECT = 'campus-tree-hole-api'

async function readEnvFile(file) {
  const out = {}
  try {
    const text = await readFile(file, 'utf8')
    for (const line of text.split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
      if (m) out[m[1]] = m[2]
    }
  } catch {}
  return out
}

const env = {
  ...(await readEnvFile(path.join(API_DIR, '.env'))),
  ...(await readEnvFile(path.join(API_DIR, '.dev.vars'))),
}

const SECRETS = {
  SUPABASE_KEY:
    env.SUPABASE_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS',
  JWT_SECRET:
    env.JWT_SECRET || 'shudong-prod-8f3a9c2e1b7d4f6a0c5e9b2d8f1a4c7e3',
  ADMIN_PASSWORD_HASH:
    env.ADMIN_PASSWORD_HASH ||
    'pbkdf2$100000$nzApMlmTF-nFMp8aWCxXmg$GuY4Xa9qUPjdBiJ_9FJwdserWutU3UUaqIkVk8vorAE',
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
  const r = await putSecretWithRetry(name, value)
  const ok = /Success/i.test(r.out)
  console.log(`${ok ? '✅' : '❌'} ${name}  (长度 ${value.length})`)
  if (!ok) {
    console.log(r.out.split('\n').slice(-6).join('\n'))
    process.exit(1)
  }
}
console.log('\n全部密钥已精确上传，请重新部署后验证登录。')
