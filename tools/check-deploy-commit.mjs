/**
 * 查 Cloudflare Pages 部署对应的是哪个 commit
 * 用法：node tools/check-deploy-commit.mjs [项目名]
 *
 * 为什么需要：
 *   「页面看起来正常」不能证明「线上跑的是最新代码」——
 *   Cloudflare 可能构建失败、可能部署到了旧 commit。
 *   要看部署记录里的 commit hash 才对得上。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(import.meta.dirname, '..')

const PROJECTS = process.argv[2]
  ? [process.argv[2]]
  : ['campus-tree-hole', 'campus-tree-hole-admin']

/** 从 wrangler 配置里找 Cloudflare 账号 ID */
async function readAccountId() {
  const file = path.join(ROOT, 'back_end_api', 'wrangler.jsonc')
  const text = await readFile(file, 'utf8')
  const m = /"account_id"\s*:\s*"([^"]+)"/.exec(text)
  return m ? m[1] : ''
}

/** 从 wrangler 配置里找 API Token */
async function readApiToken() {
  const file = path.join(ROOT, 'back_end_api', 'wrangler.jsonc')
  const text = await readFile(file, 'utf8')
  const m = /"api_token"\s*:\s*"([^"]+)"/.exec(text)
  return m ? m[1] : ''
}

const accountId = await readAccountId()
const apiToken = await readApiToken()

if (!accountId || !apiToken) {
  console.log('❌ wrangler.jsonc 里没找到 account_id / api_token')
  process.exit(1)
}

async function api(path) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    headers: { Authorization: `Bearer ${apiToken}` },
    signal: AbortSignal.timeout(30000),
  })
  const body = await res.json()
  return body.result
}

for (const project of PROJECTS) {
  console.log(`\n=== ${project} ===`)
  try {
    const deployments = await api(
      `/accounts/${accountId}/pages/projects/${project}/deployments?env=production`,
    )
    const list = Array.isArray(deployments) ? deployments : (deployments?.deployments || [])
    for (const d of list.slice(0, 3)) {
      const when = d.created_on || d.created_at
      console.log(`  部署 ${String(d.id).slice(0, 8)}  ${when}`)
      console.log(`     commit : ${d.latest_commit?.hash?.slice(0, 8) || '(没有)'}`)
      console.log(`     消息   : ${String(d.latest_commit?.message || '').split('\n')[0].slice(0, 60)}`)
      console.log(`     分支   : ${d.latest_commit?.branch || '?'}`)
      console.log(`     状态   : ${d.latest_commit?.status || '?'}`)
      console.log(`     地址   : https://${d.url}`)
    }
  } catch (err) {
    console.log(`  ❌ ${err.message}`)
  }
}
