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
  '树洞：前台删除自己的树洞 + 收紧数据库写权限\n\n' +
  '- 前台新增「删除自己的树洞」：详情页删除按钮 + 「我的树洞」页集中管理\n' +
  '  - 身份靠本机随机身份串（localStorage）+ 请求头 x-owner-id 识别\n' +
  '  - 归属单独存 post_owners 表：posts 的读取是公开的，归属放那儿等于\n' +
  '    把「谁发的」公开了，谁都能抄走去删别人的帖\n' +
  '  - 删帖时帖子、评论、举报、归属记录由外键 on delete cascade 一起清掉\n' +
  '- 数据库权限收紧（需在 Supabase SQL Editor 执行，脚本已随源码提供）\n' +
  '  - 之前 posts / comments / reports 的 RLS 全是 using (true)，\n' +
  '    任何拿到前台 bundle 里明文 publishable 密钥的人都能改删任何数据\n' +
  '  - 现在：帖子只有本人能改删，后台另有一条特权通道；\n' +
  '    评论与举报的改删只留给后台；读取和新增仍然公开\n' +
  '  - 后台特权通道用 ADMIN_DELETE_KEY 的 sha256 哈希比对，\n' +
  '    明文只放 Cloudflare Pages Secrets，仓库里只有单向哈希\n' +
  '- 发帖改走 create_post 函数：一次事务写完帖子和归属，\n' +
  '  避免留下「帖子发出去了但没人认领、谁都删不掉」的孤儿帖\n' +
  '- 接口层：后台删帖 / 删评论 / 改举报状态带上特权通道请求头\n' +
  '- 新增 front_end/tools/test-owner-setup.mjs：归属机制第一阶段验收脚本\n' +
  '- 新增 front_end/tools/test-delete-permission.mjs：归属机制第二阶段验收脚本\n' +
  '- 发帖加降级兜底：数据库还没升级 create_post 函数时退回直接插表，\n' +
  '  保证「先能发出去」这件最基本的事不受数据库升级进度影响\n' +
  '- 按反馈把编辑 / 删除入口挪到正文右上角的「⋯」菜单里（举报旁边也保留删除）\n' +
  '- 归属判断加本机记录兜底：数据库的归属表还没建时，用 localStorage 里的\n' +
  '  发帖记录判断「这条是不是我发的」，不让升级进度挡住功能\n' +
  '- 「我的树洞」页修掉英文报错，表不存在时自动退回本机记录\n' +
  '- 新增 front_end/tools/test-delete-flow.mjs：删除功能端到端验收（17 项），\n' +
  '  走真实发帖 → ⋯ 菜单 → 编辑 → 删除的完整路径\n' +
  '- 新增 front_end/tools/diagnose-page.mjs：打开任意页面看渲染结果与 console 报错\n' +
  '- 验收脚本加连接预热与 readyState 等待：国内访问 pages.dev 首次建连要 5~7 秒，\n' +
  '  bundle 没下完时 body 是空的，断言会整片误判成失败\n' +
  '- 举报处理页不再让处理过的记录反复出现：\n' +
  '  · 默认筛选从「全部」改成「待处理」，处理过的默认不占地方\n' +
  '  · 处理完立刻从列表移除（乐观更新 + 静默刷新），不再闪一下 loading\n' +
  '  · 新增「清除已处理」按钮，一键清掉已处理 / 已驳回的举报记录\n' +
  '- 接口层新增 POST /api/admin/reports/clear-processed 供后台调用\n' +
  '- 新增 back_end/tools/test-reports-flow.mjs：举报处理行为验收（15 项），\n' +
  '  走真实登录 → 默认筛选 → 处理 → 消失 → 归档 → 清除的完整路径\n' +
  '  · 口令用 Input.insertText 一次插入：逐字符 dispatchKeyEvent 在某些\n' +
  '    Chrome 版本里会触发两次 input，11 位口令会变成 22 位\n' +
  '  · 断言与操作走同一个接口层（默认本机 4101），避免外网抖动造成误判'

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
  'back_end/tools/test-reports-flow.mjs',
  'back_end/tools/test-session-expired.mjs',
  'back_end/vite.config.ts',
  'back_end_api/functions/api/[[path]].js',
  'back_end_api/package.json',
  'back_end_api/pages-static/index.html',
  'back_end_api/src/auth.js',
  'back_end_api/src/store.js',
  'back_end_api/supabase/03_post_owner_setup.sql',
  'back_end_api/supabase/04_post_owner_enforce.sql',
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
  'front_end/src/components/DeletePostButton.tsx',
  'front_end/src/components/PostActionsMenu.tsx',
  'front_end/src/hooks/usePostOwnership.ts',
  'front_end/src/lib/owner.ts',
  'front_end/src/pages/MyPosts.tsx',
  'front_end/src/pages/PostDetail.tsx',
  'front_end/src/types/database.ts',
  'front_end/tools/diagnose-report-panel.mjs',
  'front_end/tools/diagnose-page.mjs',
  'front_end/tools/demo-content.mjs',
  'front_end/tools/seed-demo.mjs',
  'front_end/tools/screenshot.mjs',
  'front_end/tools/serve-dist.mjs',
  'front_end/tools/test-delete-flow.mjs',
  'front_end/tools/test-owner-setup.mjs',
  'front_end/tools/test-delete-permission.mjs',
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
