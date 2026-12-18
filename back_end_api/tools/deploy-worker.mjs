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
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnvFiles } from './lib/env.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_DIR = path.resolve(__dirname, '..')

/* --------------------------- 读取 .env --------------------------- */

/**
 * 读 .env 与 .dev.vars
 * ------------------------------------------------------------------
 * ⚠️ 优先级写死在 tools/lib/env.mjs 里：.env 覆盖 .dev.vars，
 *    并且两个文件里同一个键值不同时会打冲突警告。
 *    （之前这里是 .dev.vars 覆盖 .env —— 结果旧哈希被传上了线。）
 */
const { env } = await loadEnvFiles(API_DIR)

/**
 * 要写入 Workers Secrets 的三个值
 * ------------------------------------------------------------------
 * ⚠️ 一个都不能写死兜底：
 *   这里以前硬编码着线上 JWT 密钥和口令哈希，等于把后台钥匙挂在门上。
 *   仓库是公开的 → 任何人都能伪造管理员令牌 / 撞出口令。
 *   现在统一：只从 .env / .dev.vars 读，读不到就报错、不部署。
 */
const SECRETS = {
  SUPABASE_KEY: env.SUPABASE_KEY || '',
  JWT_SECRET: env.JWT_SECRET || '',
  ADMIN_PASSWORD_HASH: env.ADMIN_PASSWORD_HASH || '',
}

/** 缺任何一个密钥就直接停 —— 半套密钥部署上去比不部署更危险 */
for (const [name, value] of Object.entries(SECRETS)) {
  if (!value) {
    console.error(`❌ .env 里没有 ${name}，拒绝部署（不写死兜底值）`)
    console.error(`   请在 back_end_api/.env 里补一行 ${name}=...`)
    process.exit(1)
  }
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
