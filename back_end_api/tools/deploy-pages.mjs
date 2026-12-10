/**
 * 接口层 Pages Functions 一键部署
 * ------------------------------------------------------------------
 * 用法：node tools/deploy-pages.mjs
 *
 * 流程：
 *   1. wrangler pages functions build —— 把 functions/ 编译成 _worker.js
 *   2. 重命名为 _worker.js（wrangler 编译出来叫 index.js，Pages 认 _worker.js）
 *   3. 写 _routes.json（只有 /api 进 Worker，其余走静态资源）
 *   4. 复制静态首页
 *   5. wrangler pages deploy
 *   6. 打印地址并做健康检查
 *
 * ⚠️ 为什么要用脚本而不是手写 _routes.json：
 *   Windows PowerShell 5.1 的 Set-Content -Encoding UTF8 会写 BOM，
 *   wrangler 解析 JSON 时遇到 BOM 直接报 InvalidSymbol（InvalidSymbol 错误）。
 *   Node 的 fs.writeFile 不带 BOM，一次到位。
 */
import { spawn } from 'node:child_process'
import { readFile, writeFile, mkdir, copyFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_DIR = path.resolve(__dirname, '..')
const OUT_DIR = path.join(API_DIR, 'dist-pages')
const STATIC_DIR = path.join(API_DIR, 'pages-static')
const PROJECT = 'campus-tree-hole-api'

/* ------------------------------ 工具函数 ------------------------------ */

function run(args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn('npx.cmd', ['wrangler', ...args], {
      cwd: API_DIR,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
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
    p.on('close', (code) => resolve({ code, out }))
  })
}

/* ------------------------------ 主流程 ------------------------------ */

console.log('【1/5】编译 Pages Functions…')
const build = await run([
  'pages',
  'functions',
  'build',
  '--outdir=dist-pages',
  '--project-directory=.',
  '--build-output-directory=pages-static',
  '--compatibility-date=2025-01-01',
])
if (build.code !== 0) {
  console.error('❌ 编译失败')
  process.exit(1)
}

console.log('\n【2/5】整理产物…')
// 编译产物叫 index.js，Pages 要的是 _worker.js
await rm(path.join(OUT_DIR, '_worker.js'), { force: true })
await copyFile(path.join(OUT_DIR, 'index.js'), path.join(OUT_DIR, '_worker.js'))
await rm(path.join(OUT_DIR, 'index.js'), { force: true })

console.log('【3/5】写 _routes.json（Node 写文件，不带 BOM）…')
const routes = {
  version: 1,
  include: ['/api', '/api/*'],
  exclude: [],
}
await writeFile(path.join(OUT_DIR, '_routes.json'), JSON.stringify(routes, null, 2), 'utf8')

console.log('【4/5】复制静态资源…')
await mkdir(OUT_DIR, { recursive: true })
await copyFile(path.join(STATIC_DIR, 'index.html'), path.join(OUT_DIR, 'index.html'))

console.log('【5/5】部署…')
// Cloudflare API 偶尔会瞬断（fetch failed），重试三次
let dep = null
for (let attempt = 1; attempt <= 3; attempt += 1) {
  dep = await run(['pages', 'deploy'])
  if (dep.code === 0) break
  if (attempt < 3) {
    console.log(`  ⚠️ 第 ${attempt} 次失败，3 秒后重试…`)
    await new Promise((r) => setTimeout(r, 3000))
  }
}
if (dep.code !== 0) {
  console.error('❌ 部署失败（已重试 3 次）')
  process.exit(1)
}

const m = dep.out.match(/https:\/\/[a-z0-9-]+\.pages\.dev/i)
const url = m ? m[0].replace(/\/$/, '') : 'https://' + PROJECT + '.pages.dev'

console.log('\n【健康检查】')
try {
  const res = await fetch(`${url}/api/health`)
  const body = await res.text()
  console.log(`  ${url}/api/health`)
  console.log(`  HTTP ${res.status}`)
  console.log(`  ${body.slice(0, 300)}`)
  if (res.ok && body.includes('"ok":true')) {
    console.log('\n✅ 接口层已上线')
    console.log('\n把下面这个值填到后台项目的环境变量里：')
    console.log(`  VITE_API_BASE = ${url}`)
  }
} catch (e) {
  console.log(`  ⚠️ 健康检查失败：${e.message}`)
  console.log(`  手动打开 ${url}/api/health 确认`)
}
