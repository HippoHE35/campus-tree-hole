/**
 * 查询 Cloudflare Pages 项目的部署状态（走 REST API，不依赖 wrangler 交互）
 * ------------------------------------------------------------------
 * 用法：node tools/pages-deploy-status.mjs [项目名]
 * 默认：campus-tree-hole-admin
 *
 * 为什么不用 `wrangler pages deployment list`：
 *   wrangler 的 OAuth token 过期时它会试图走交互式重新登录，
 *   在非交互环境里就卡住不返回。直接用 token 调 REST API 更快更稳。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const ACCOUNT_ID = 'cb5369917f6d191e1ebdad8b4aecfa44'
const PROJECT = process.argv[2] || 'campus-tree-hole-admin'
const CF_API = 'https://api.cloudflare.com/client/v4'

const WRANGLER_CFG = path.join(
  os.homedir(),
  'AppData',
  'Roaming',
  'xdg.config',
  '.wrangler',
  'config',
  'default.toml',
)

async function getToken() {
  const text = await readFile(WRANGLER_CFG, 'utf8')
  const m = /oauth_token\s*=\s*"([^"]+)"/.exec(text)
  if (!m) throw new Error('没找到 oauth_token，请先 npx wrangler login --device')
  return m[1]
}

async function cf(pathname, init = {}) {
  const res = await fetch(`${CF_API}${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${await getToken()}`,
      'Content-Type': 'application/json',
    },
  })
  const body = await res.json().catch(() => ({}))
  return { status: res.status, ok: res.ok, body }
}

console.log(`项目：${PROJECT}\n`)

const r = await cf(
  `/accounts/${ACCOUNT_ID}/pages/projects/${PROJECT}/deployments?per_page=6`,
)
if (!r.ok) {
  console.error('读取失败：', JSON.stringify(r.body).slice(0, 400))
  process.exit(1)
}

const list = r.body.result || []
console.log('最近部署：')
for (const d of list) {
  const commit = (d.latest_commit?.id || '').slice(0, 8)
  const msg = (d.latest_commit?.message || '').split('\n')[0]
  console.log(`  ${d.id.slice(0, 8)}  ${d.env}  ${commit.padEnd(8)}  ${d.created_on}`)
  console.log(`      ${msg}`)
  console.log(`      ${d.url}`)
  if (d.latest_commit?.status) console.log(`      commit 状态: ${d.latest_commit.status}`)
  if (d.latest_stage?.ended_on) {
    console.log(`      构建结束: ${d.latest_stage.ended_on}（耗时 ${d.latest_stage.duration ?? '?'}s）`)
  }
  console.log('')
}

const proj = await cf(`/accounts/${ACCOUNT_ID}/pages/projects/${PROJECT}`)
if (proj.ok) {
  const p = proj.body.result
  console.log('当前线上部署：', p.canonical_deployment?.id?.slice(0, 8) || '(无)')
  console.log('production 分支：', p.production_branch)
}
