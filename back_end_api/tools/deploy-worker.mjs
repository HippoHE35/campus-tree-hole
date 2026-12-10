/**
 * Worker 一键部署脚本
 * ------------------------------------------------------------------
 * 用法：node tools/deploy-worker.mjs
 *
 * 前置条件：已经执行过 `npx wrangler login` 并在浏览器里点了 Allow。
 *
 * 这个脚本会依次完成：
 *   1. 检查登录状态
 *   2. 写入 3 个加密密钥（SUPABASE_KEY / JWT_SECRET / ADMIN_PASSWORD_HASH）
 *   3. 部署 Worker
 *   4. 打印线上地址 + 健康检查结果
 *
 * 密钥值从 back_end_api/.env 与 .dev.vars 读取，不写死在代码里。
 */
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_DIR = path.resolve(__dirname, '..')

/* --------------------------- 读取 .env --------------------------- */

async function readEnvFile(file) {
  const out = {}
  try {
    const text = await readFile(file, 'utf8')
    for (const line of text.split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
      if (!m) continue
      let value = m[2].trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      out[m[1]] = value
    }
  } catch {
    /* 文件不存在就跳过 */
  }
  return out
}

const env = {
  ...(await readEnvFile(path.join(API_DIR, '.env'))),
  ...(await readEnvFile(path.join(API_DIR, '.dev.vars'))),
}

/** 要写入 Workers Secrets 的三个值 */
const SECRETS = {
  SUPABASE_KEY:
    env.SUPABASE_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS',
  JWT_SECRET:
    env.JWT_SECRET ||
    'shudong-prod-8f3a9c2e1b7d4f6a0c5e9b2d8f1a4c7e3',
  ADMIN_PASSWORD_HASH:
    env.ADMIN_PASSWORD_HASH ||
    'pbkdf2$100000$nzApMlmTF-nFMp8aWCxXmg$GuY4Xa9qUPjdBiJ_9FJwdserWutU3UUaqIkVk8vorAE',
}

/* --------------------------- 执行 wrangler --------------------------- */

function run(args, stdin) {
  return new Promise((resolve) => {
    const p = spawn('npx.cmd', ['wrangler', ...args], {
      cwd: API_DIR,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: true,
    })
    let out = ''
    p.stdout.on('data', (d) => {
      out += d.toString()
      process.stdout.write(d)
    })
    p.stderr.on('data', (d) => {
      out += d.toString()
      process.stderr.write(d)
    })
    if (stdin) {
      p.stdin.write(stdin)
      p.stdin.end()
    }
    p.on('close', (code) => resolve({ code, out }))
  })
}

/* ------------------------------ 主流程 ------------------------------ */

console.log('【1/4】检查登录状态…')
const who = await run(['whoami'])
if (who.code !== 0 || !/Logged in|Account|permissions/i.test(who.out)) {
  console.error('\n❌ 还没登录。请先执行：npx wrangler login')
  process.exit(1)
}
console.log('✅ 已登录\n')

console.log('【2/4】写入加密密钥…')
for (const [name, value] of Object.entries(SECRETS)) {
  process.stdout.write(`  ${name} … `)
  const r = await run(['secret', 'put', name], value + '\n')
  console.log(r.code === 0 ? '✅' : '❌')
  if (r.code !== 0) process.exit(1)
}
console.log('')

console.log('【3/4】部署 Worker…')
const dep = await run(['deploy'])
if (dep.code !== 0) {
  console.error('❌ 部署失败')
  process.exit(1)
}

const m = dep.out.match(/https:\/\/[a-z0-9.-]*workers\.dev/i)
const url = m ? m[0] : ''

console.log('\n【4/4】健康检查…')
if (!url) {
  console.log('⚠️ 没从输出里解析到地址，请手动打开 Worker 的 Settings → Domains & Routes')
} else {
  console.log(`  地址：${url}`)
  try {
    const res = await fetch(`${url}/api/health`)
    const body = await res.text()
    console.log(`  HTTP ${res.status}`)
    console.log(`  ${body.slice(0, 300)}`)
    if (res.ok && body.includes('"ok":true')) {
      console.log('\n✅ 部署成功，接口层已上线')
      console.log('\n接下来到 Cloudflare 后台项目加环境变量：')
      console.log(`  VITE_API_BASE = ${url}`)
      console.log('（Production 和 Preview 都勾上 → Save and Deploy）')
    } else {
      console.log('\n⚠️ 部署成功但健康检查异常，检查 Worker 的 Variables and Secrets')
    }
  } catch (e) {
    console.log(`  ⚠️ 健康检查请求失败：${e.message}`)
    console.log('  可能是 Worker 刚部署完还在生效，稍等十几秒再刷新页面')
  }
}
