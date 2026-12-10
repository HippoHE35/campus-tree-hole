/**
 * 把本地工作区推送到 GitHub（走 GitHub API 的 Git Data 接口）
 * ------------------------------------------------------------------
 * 用法：node tools/push-to-github.mjs
 *
 * 为什么不用命令行 git push：
 *   这台机器没装独立 git；GitHub Desktop 自带的 git 存的凭据
 *   取不到（GitHub Desktop 用的是自己的凭据格式）。
 *   改成直接调 GitHub API 的 Git Data 接口，效果一样，而且不依赖本地 git。
 *
 * 流程（标准做法，仓库历史完整保留）：
 *   1. 取远端 main 的 HEAD commit
 *   2. 逐个上传改动过的文件 → 得到 blob sha
 *   3. 以远端 tree 为基底，新建一个 tree，把改动文件塞进去
 *   4. 基于 HEAD 建一个新 commit
 *   5. 把 main 指针指到新 commit
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gh } from './github-api.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OWNER = 'HippoHE35'
const REPO = 'campus-tree-hole'
const BRANCH = 'main'
const MESSAGE =
  '树洞：修正举报状态回退时的处理时间残留，补齐回归脚本\n\n' +
  '- store.js：状态退回「待处理」时清空 handled_at / handled_by。\n' +
  '  以前从「已处理」退回「待处理」时旧的处理时间会留在库里，\n' +
  '  导致一条 status=open 的举报却带着处理时间，语义自相矛盾\n' +
  '- store.js：PATCH 响应的 handledAt 改为「status=open 时直接返回 null」，\n' +
  '  不再用 `row.handled_at || handledAt || null` 兜底 —— 库里的合法 null\n' +
  '  会被 || 当成「没取到值」，回退成请求里传进来的时间戳\n' +
  '- 新增 back_end_api/tools/test-clear-handled-at.mjs：状态回退的回归脚本，\n' +
  '  finally 还原数据，不留痕迹\n' +
  '- 新增 tools/final-check.mjs：交付前总核验（站点可访问 / bundle 无「校园」残留 /\n' +
  '  线上数据量与文档一致 / 仓库无密钥）\n' +
  '- 新增 tools/diff-remote.mjs：推送前比对远端仓库与本地工作区的差异，\n' +
  '  避免推上去一个内容完全相同的空 commit\n' +
  '- 删除 back_end_api/tools/seed-reports.mjs：旧版脚本会清空全部举报再挂到最新 3 条\n' +
  '  帖子上，与 seed-demo.mjs 互相覆盖，已由 seed-demo.mjs 统一负责\n' +
  '- README.md、front_end/README.md、deploy/部署指南.md：演示数据数量更新为\n' +
  '  29 帖 / 22 评论 / 4 举报'

/**
 * **新增**文件清单（远端仓库里还没有的）
 * ------------------------------------------------------------------
 * 远端已存在的文件会自动全量同步，不用在这里列；
 * 这里只列「新建的」，不然每次加文件都得记得补一次（漏了就传不上去）。
 */
const FILES = [
  '.gitignore',
  'README.md',
  'back_end/public/_redirects',
  'back_end/src/App.tsx',
  'back_end/src/components/ApiConfigError.tsx',
  'back_end/src/components/RequireAuth.tsx',
  'back_end/src/hooks/useAuth.tsx',
  'back_end/src/lib/api.ts',
  'back_end/src/lib/types.ts',
  'back_end/src/pages/Login.tsx',
  'back_end/src/pages/Dashboard.tsx',
  'back_end/src/pages/PostsManage.tsx',
  'back_end/src/pages/CommentsManage.tsx',
  'back_end/src/pages/ReportsManage.tsx',
  'back_end/tools/inspect-page.mjs',
  'back_end/tools/inspect.mjs',
  'back_end/tools/screenshot.mjs',
  'back_end/tools/serve-dist.mjs',
  'back_end/tools/test-auto-refresh.mjs',
  'back_end/tools/test-login-error.mjs',
  'back_end/tools/test-real-login.mjs',
  'back_end/tools/test-session-expired.mjs',
  'back_end/vite.config.ts',
  'back_end_api/functions/api/[[path]].js',
  'back_end_api/package.json',
  'back_end_api/pages-static/index.html',
  'back_end_api/src/auth.js',
  'back_end_api/src/store.js',
  'back_end_api/tools/check-hash.mjs',
  'back_end_api/tools/check-online-api.mjs',
  'back_end_api/tools/deploy-pages.mjs',
  'back_end_api/tools/deploy-worker.mjs',
  'back_end_api/tools/gen-password-hash.mjs',
  'back_end_api/tools/keepalive-login.mjs',
  'back_end_api/tools/set-pages-secrets.mjs',
  'back_end_api/tools/test-clear-handled-at.mjs',
  'back_end_api/tools/test-report-status.mjs',
  'back_end_api/wrangler.jsonc',
  'back_end_api/wrangler.worker.jsonc',
  'deploy/README.md',
  'deploy/部署指南.md',
  'docs/API.md',
  'docs/diagram-architecture.html',
  'docs/diagram-flow.html',
  'docs/域名说明文档-模板.txt',
  'docs/域名说明文档.txt',
  'docs/作业要求逐条对照说明.txt',
  'docs/数据库设计说明.md',
  'front_end/src/components/ReportButton.tsx',
  'front_end/src/pages/PostDetail.tsx',
  'front_end/src/types/database.ts',
  'front_end/tools/diagnose-report-panel.mjs',
  'front_end/tools/demo-content.mjs',
  'front_end/tools/seed-demo.mjs',
  'front_end/tools/screenshot.mjs',
  'front_end/tools/serve-dist.mjs',
  'front_end/tools/test-report-flow.mjs',
  'front_end/vite.config.ts',
  'README-提交说明.md',
  'tools/check-bundle-strings.mjs',
  'tools/check-closed-loop.mjs',
  'tools/check-live-bundle.mjs',
  'tools/config-back-end-pages.mjs',
  'tools/diagnose-page.mjs',
  'tools/diff-remote.mjs',
  'tools/final-check.mjs',
  'tools/find-in-bundle.mjs',
  'tools/github-api.mjs',
  'tools/list-remote-tree.mjs',
  'tools/pack-dir.mjs',
  'tools/pack-source.mjs',
  'tools/pages-deploy-status.mjs',
  'tools/pages-project-config.mjs',
  'tools/probe-cdp.mjs',
  'tools/push-to-github.mjs',
  'tools/read-github-token.mjs',
  'tools/rename-brand.mjs',
  'tools/shot-html.mjs',
  'tools/verify-source-zip.mjs',
]

/**
 * 远端要删除的文件
 * ------------------------------------------------------------------
 * 一般不用手写：同步循环里发现「远端有、本地没有」会自动记成删除。
 * 这里留给那些远端有、本地也还有、但要主动从仓库里摘掉的文件。
 * ⚠️ 不要和自动删除的路径重复，否则 tree 接口会收到两条同路径条目。
 */
const DELETE = []

/**
 * 密钥防护：这些路径一律不允许上传
 * ⚠️ 自动同步会遍历整个远端树，必须有这道闸，
 *    否则哪次不小心把 .env 提交上去，密钥就进仓库了。
 */
const SECRET_PATTERN = /(^|\/)(\.env(\..*)?|\.dev\.vars|.*\.pem|.*\.key|id_rsa|credentials\.json)$/

/** 例外：.env.example 是纯占位模板（不含真实值），要进仓库 */
const SECRET_ALLOW = new Set([
  'back_end/.env.example',
  'back_end_api/.env.example',
  'front_end/.env.example',
])

console.log('【1/5】确认 token 与远端状态')
const who = await gh(`/user`)
console.log(`   登录身份：${who.login}`)

const ref = await gh(`/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`)
const headSha = ref.object.sha
const headCommit = await gh(`/repos/${OWNER}/${REPO}/git/commits/${headSha}`)
const baseTree = headCommit.tree.sha
console.log(`   远端 HEAD：${headSha.slice(0, 8)}  tree=${baseTree.slice(0, 8)}`)
console.log(`   远端最新提交：${String(headCommit.message || '').split('\n')[0]}`)

console.log('\n【2/5】上传改动文件为 blob')
const treeEntries = []

// 以**远端仓库树**为基准：远端已有的文件，本地存在的就一并同步。
// 早期版本只上传一份手写的 FILES 清单，改名/新增文件一旦忘了加进去，
// 构建会成功但线上跑的还是旧代码 —— 这个坑踩过两次，不能再靠人记。
const remoteTree = await gh(
  `/repos/${OWNER}/${REPO}/git/trees/${baseTree}?recursive=1`,
)
const remotePaths = (remoteTree.tree || [])
  .filter((n) => n.type === 'blob')
  .map((n) => n.path)

// 新增文件（远端还没有的）走显式清单
const newFiles = FILES.filter((rel) => !remotePaths.includes(rel))
const toSync = [...new Set([...remotePaths, ...newFiles])]

// 本地有、远端没有、且不在显式清单里的新文件，也要带上（否则新文件永远传不上去）
for (const rel of FILES) {
  if (!toSync.includes(rel)) toSync.push(rel)
}

let uploaded = 0
const blocked = []
for (const rel of toSync) {
  if (SECRET_PATTERN.test(rel) && !SECRET_ALLOW.has(rel)) {
    blocked.push(rel)
    continue
  }
  const abs = path.join(ROOT, rel)
  let buf
  try {
    buf = await readFile(abs)
  } catch {
    // 远端有但本地没了 → 记成删除
    treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: null })
    console.log(`   🗑 远端有本地没有，删除：${rel}`)
    continue
  }
  const blob = await gh(`/repos/${OWNER}/${REPO}/git/blobs`, {
    method: 'POST',
    body: { content: buf.toString('base64'), encoding: 'base64' },
  })
  treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha })
  uploaded += 1
  process.stdout.write('.')
}
for (const rel of DELETE) {
  treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: null })
}
console.log(`\n   同步 ${uploaded} 个文件（远端树 ${remotePaths.length} + 新增 ${newFiles.length}）`)
if (blocked.length) {
  console.log(`   🔒 跳过 ${blocked.length} 个疑似密钥文件：${blocked.join(', ')}`)
}

console.log('\n【3/5】生成新 tree')
const tree = await gh(`/repos/${OWNER}/${REPO}/git/trees`, {
  method: 'POST',
  body: { base_tree: baseTree, tree: treeEntries },
})
console.log(`   新 tree：${tree.sha.slice(0, 8)}`)

console.log('\n【4/5】创建 commit')
const commit = await gh(`/repos/${OWNER}/${REPO}/git/commits`, {
  method: 'POST',
  body: {
    message: MESSAGE,
    tree: tree.sha,
    parents: [headSha],
  },
})
console.log(`   新 commit：${commit.sha.slice(0, 8)}`)

console.log('\n【5/5】更新 main 指针')
const updated = await gh(`/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, {
  method: 'PATCH',
  body: { sha: commit.sha, force: false },
})
console.log(`   ✅ 已推送：${updated.object.sha.slice(0, 8)}`)
console.log('\nCloudflare 会自动检测到这次推送并重新构建两个 Pages 项目（约 1~3 分钟）。')
