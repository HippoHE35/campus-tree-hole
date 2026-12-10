/**
 * 比对远端仓库 main 分支 与 本地工作区 的文件差异
 * ------------------------------------------------------------------
 * 用法：node tools/diff-remote.mjs
 *
 * 推送前先跑一下，确认真的有哪些文件变了，
 * 免得推上去一个内容完全相同的空 commit。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { gh } from './github-api.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OWNER = 'HippoHE35'
const REPO = 'campus-tree-hole'
const BRANCH = 'main'

const SECRET_PATTERN = /(^|\/)(\.env(\..*)?|\.dev\.vars|.*\.pem|.*\.key|id_rsa|credentials\.json)$/
const SECRET_ALLOW = new Set([
  'back_end/.env.example',
  'back_end_api/.env.example',
  'front_end/.env.example',
])

const ref = await gh(`/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`)
const headSha = ref.object.sha
const headCommit = await gh(`/repos/${OWNER}/${REPO}/git/commits/${headSha}`)
const baseTree = headCommit.tree.sha
const tree = await gh(`/repos/${OWNER}/${REPO}/git/trees/${baseTree}?recursive=1`)

const remote = new Map()
for (const n of tree.tree || []) {
  if (n.type === 'blob') remote.set(n.path, n.sha)
}

console.log(`远端 HEAD ${headSha.slice(0, 8)}，共 ${remote.size} 个文件\n`)

const changed = []
const missingLocal = []
const blocked = []

for (const [rel, sha] of remote) {
  if (SECRET_PATTERN.test(rel) && !SECRET_ALLOW.has(rel)) {
    blocked.push(rel)
    continue
  }
  let buf
  try {
    buf = await readFile(path.join(ROOT, rel))
  } catch {
    missingLocal.push(rel)
    continue
  }
  const localSha = createHash('sha1')
    .update(Buffer.concat([Buffer.from('blob ' + buf.length + '\0'), buf]))
    .digest('hex')
  if (localSha !== sha) changed.push({ rel, size: buf.length, sha: sha.slice(0, 8) })
}

console.log(`内容有变化：${changed.length} 个`)
for (const c of changed) console.log(`   ~ ${c.rel}  (${c.size} 字节, 远端 ${c.sha})`)
console.log(`\n远端有本地没有：${missingLocal.length} 个`)
for (const m of missingLocal) console.log(`   x ${m}`)
console.log(`\n密钥文件（跳过比对）：${blocked.length} 个`)
for (const b of blocked) console.log(`   🔒 ${b}`)
