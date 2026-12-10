/**
 * 快照 / 恢复 Cloudflare Pages 项目配置
 * ------------------------------------------------------------------
 * 用法：
 *   node tools/pages-project-config.mjs snapshot
 *   node tools/pages-project-config.mjs restore
 *
 * 为什么需要它：
 *   用 `wrangler pages deploy`（Direct Upload）给一个 Git 集成的 Pages 项目
 *   做部署时，有可能覆盖掉项目在控制台里的构建配置（根目录、构建命令等）。
 *   所以部署前先快照，部署后比对，有变化就恢复。
 */
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const ACCOUNT_ID = 'cb5369917f6d191e1ebdad8b4aecfa44'
const PROJECT = 'campus-tree-hole-admin'
const CF_API = 'https://api.cloudflare.com/client/v4'
const SNAP_FILE = path.join(os.homedir(), '.cloudflare-pages-project-snapshot.json')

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

/** 需要保留的配置片段 */
const KEEP = [
  'name',
  'production_branch',
  'build_config',
  'deployment_configs',
  'source',
  'canonical_deployment',
  'domains',
]

async function snapshot() {
  const r = await cf(`/accounts/${ACCOUNT_ID}/pages/projects/${PROJECT}`)
  if (!r.ok) throw new Error(`读取失败：${JSON.stringify(r.body).slice(0, 300)}`)
  const p = r.body.result
  const keep = {}
  for (const k of KEEP) keep[k] = p[k]
  await writeFile(SNAP_FILE, JSON.stringify(keep, null, 2), 'utf8')

  console.log('=== 项目配置快照已保存 ===')
  console.log('build command :', p.build_config?.build_command)
  console.log('root dir      :', p.build_config?.root_dir)
  console.log('output dir    :', p.build_config?.destination_dir)
  console.log('framework     :', p.build_config?.framework)
  console.log('source type   :', p.source?.type)
  console.log('prod branch   :', p.production_branch)
  for (const env of ['production', 'preview']) {
    const vars = p.deployment_configs?.[env]?.env_vars || {}
    for (const [k, v] of Object.entries(vars)) {
      const val = v.value ? v.value : '(secret)'
      console.log(`  ${env}.${k} = ${val}`)
    }
  }
}

async function restore() {
  const keep = JSON.parse(await readFile(SNAP_FILE, 'utf8'))
  // source / canonical_deployment / domains 是只读字段，不能 PATCH 回去
  const body = {
    production_branch: keep.production_branch,
    build_config: keep.build_config,
    deployment_configs: keep.deployment_configs,
  }
  const r = await cf(`/accounts/${ACCOUNT_ID}/pages/projects/${PROJECT}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`恢复失败：${JSON.stringify(r.body).slice(0, 400)}`)
  console.log('✅ 项目配置已恢复')
}

const action = process.argv[2] || 'snapshot'
if (action === 'snapshot') await snapshot()
else if (action === 'restore') await restore()
else {
  console.error('用法: node tools/pages-project-config.mjs snapshot|restore')
  process.exit(1)
}
