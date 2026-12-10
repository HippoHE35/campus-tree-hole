/**
 * 导出远端 GitHub 仓库的文件树（用于核对本地与线上是否一致）
 * 用法：node tools/list-remote-tree.mjs
 */
import { gh } from './github-api.mjs'

const OWNER = 'HippoHE35'
const REPO = 'campus-tree-hole'
const BRANCH = 'main'

const ref = await gh(`/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`)
const head = await gh(`/repos/${OWNER}/${REPO}/git/commits/${ref.object.sha}`)
const tree = await gh(`/repos/${OWNER}/${REPO}/git/trees/${head.tree.sha}?recursive=1`)

console.log(`HEAD: ${ref.object.sha.slice(0, 8)}  ${String(head.message || '').split('\n')[0]}`)
console.log(`条目：${tree.tree.length}\n`)

const paths = tree.tree.filter((n) => n.type === 'blob').map((n) => n.path).sort()
for (const p of paths) console.log(p)
