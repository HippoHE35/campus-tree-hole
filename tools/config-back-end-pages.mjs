/**
 * 给后台 Pages 项目配置 VITE_API_BASE 并触发重新构建
 * ------------------------------------------------------------------
 * 用法：node tools/config-back-end-pages.mjs [接口地址]
 *
 * 原理：
 *   Cloudflare Pages 项目的环境变量存在 deployment_configs 里，
 *   通过 API PATCH 写进去，再调用 retry deployment 让 Cloudflare 用新变量重建。
 *   这样就不必等用户手动在控制台里点，也不需要推代码。
 *
 * 凭据：从 wrangler 的 OAuth 配置里读 access token，只在内存里用，不打印。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const API_BASE = (process.argv[2] || 'https://campus-tree-hole-api.pages.dev').replace(/\/$/, '')
const PROJECT = 'campus-tree-hole-admin'
const ACCOUNT_ID = 'cb5369917f6d191e1ebdad8b4aecfa44'
const CF_API = 'https://api.cloudflare.com/client/v4'

/* --------------------------- 读取 wrangler 凭据 --------------------------- */

const WRANGLER_CFG = path.join(
  os.homedir(),
  'AppData',
  'Roaming',
  'xdg.config',
  '.wrangler',
  'config',
  'default.toml',
)

async function readToken() {
  const text = await readFile(WRANGLER_CFG, 'utf8')
  const m = /oauth_token\s*=\s*"([^"]+)"/.exec(text)
  if (!m) throw new Error('没找到 oauth_token，请先执行 npx wrangler login')
  return m[1]
}

const token = await readToken()
const headers = {
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json',
}

async function cf(pathname, init = {}) {
  const res = await fetch(`${CF_API}${pathname}`, { ...init, headers })
  const text = await res.text()
  let body = null
  try {
    body = JSON.parse(text)
  } catch {
    body = { raw: text.slice(0, 400) }
  }
  return { status: res.status, ok: res.ok, body }
}

/* ------------------------------ 1. 读取现状 ------------------------------ */

console.log('【1/4】读取后台项目现状…')
const proj = await cf(`/accounts/${ACCOUNT_ID}/pages/projects/${PROJECT}`)
if (!proj.ok || !proj.body?.result) {
  console.error('❌ 读不到项目：', JSON.stringify(proj.body).slice(0, 300))
  process.exit(1)
}
const latest = proj.body.result.latest_deployment
console.log(`   项目：${proj.body.result.name}`)
console.log(`   最新部署：${latest?.id || '(无)'}`)

/* --------------------------- 2. 写入环境变量 --------------------------- */

console.log('\n【2/4】写入 VITE_API_BASE…')
const envVar = { VITE_API_BASE: { value: API_BASE } }
const patchBody = {
  deployment_configs: {
    production: { env_vars: envVar },
    preview: { env_vars: envVar },
  },
}
const patched = await cf(`/accounts/${ACCOUNT_ID}/pages/projects/${PROJECT}`, {
  method: 'PATCH',
  body: JSON.stringify(patchBody),
})
if (!patched.ok) {
  console.error('❌ 写入失败：', JSON.stringify(patched.body).slice(0, 500))
  process.exit(1)
}
console.log(`   ✅ VITE_API_BASE = ${API_BASE}（production + preview）`)

/* --------------------------- 3. 触发重新构建 --------------------------- */

console.log('\n【3/4】触发重新构建…')
let retried = false
if (latest?.id) {
  const retry = await cf(
    `/accounts/${ACCOUNT_ID}/pages/projects/${PROJECT}/deployments/${latest.id}/retry`,
    { method: 'POST' },
  )
  if (retry.ok) {
    retried = true
    console.log(`   ✅ 已触发构建，状态：${retry.body?.result?.status || 'pending'}`)
  } else {
    console.log(`   ⚠️ retry 返回 ${retry.status}：${JSON.stringify(retry.body).slice(0, 300)}`)
  }
}

/* ---------------------------- 4. 轮询构建状态 ---------------------------- */

if (retried) {
  console.log('\n【4/4】等待构建完成…')
  for (let i = 0; i < 30; i += 1) {
    await new Promise((r) => setTimeout(r, 8000))
    const now = await cf(`/accounts/${ACCOUNT_ID}/pages/projects/${PROJECT}`)
    const dep = now.body?.result?.latest_deployment
    const status = dep?.latest_stage?.status || dep?.stage || 'unknown'
    console.log(`   ${new Date().toLocaleTimeString('zh-CN')}  状态：${status}`)
    if (status === 'success') {
      console.log(`\n✅ 构建成功，部署地址：${dep.url || '(生产域名)'}`)
      break
    }
    if (status === 'failure') {
      console.error('\n❌ 构建失败')
      break
    }
  }
} else {
  console.log('\n⚠️ 未能自动触发构建，请在 Cloudflare 控制台手动点一下「Retry deployment」')
}
