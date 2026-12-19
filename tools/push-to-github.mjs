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
  '树洞：软删除 + 归属信任 + 接口层加固 + 凭据治理\n\n' +
  '- 数据库：新增第 6 段升级脚本（软删除与归属信任）\n' +
  '  · posts 表加 deleted_at 列 + 索引，删除改成软删除（7 天保留期可恢复）\n' +
  '  · post_owners 表加 trusted 列：发帖当时登记的归属可信，认领来的不可信\n' +
  '  · 认领窗口 30 天 → 14 天；新增 post_belongs_to / post_belongs_to_trusted /\n' +
  '    post_is_unclaimed / post_can_restore / update_post 五个函数\n' +
  '  · 列级权限：revoke update on posts from public/anon/authenticated，\n' +
  '    只 grant update (deleted_at) —— 认领者只能删、不能改写别人的正文\n' +
  '  · 新增 admin_audit_log 表（只追加）+ 后台通道专属的读写策略\n' +
  '  · 新增 storage 策略 tmp_objects_delete：图片暂存区的临时文件可删\n' +
  '  · 由 tools/build-sql-parts.mjs 生成 07_一次性执行_软删除升级.sql\n' +
  '- 前台\n' +
  '  · 删除改软删除，「我的树洞」新增「最近删除」区与恢复按钮\n' +
  '  · 详情页对已删除帖显示专门的「已删除」状态页 + 恢复入口\n' +
  '  · 改正文走 update_post 函数（列级权限收走了直更 content 的路）\n' +
  '  · 图片走 tmp 暂存 → 发布转正到 p/ → 删 tmp，取消上传当场删暂存文件\n' +
  '  · PostCard / 详情页 / 我的树洞补 width/height/aspect，治 CLS\n' +
  '  · 新增通用 Dialog 组件：portal 挂 body、ESC 关闭、焦点陷阱、\n' +
  '    焦点归还、背景 inert 锁定；四个弹层统一改用它\n' +
  '- 接口层\n' +
  '  · 新增内存令牌桶限流（登录/改口令 5 次 10 分钟，后台写 30 次/分…）\n' +
  '  · 新增安全响应头（nosniff / DENY / no-referrer / HSTS / CSP / permissions-policy）\n' +
  "  · 修 CORS 白名单失效的 bug：原 allowOrigin || '*' 让非白名单来源也拿到 *\n" +
  '  · ALLOWED_ORIGINS 默认改为明确名单（不再默认 *）\n' +
  '  · 所有后台写操作记审计日志，新增 GET /api/admin/audit\n' +
  '  · 新增 POST /api/admin/posts/:id/restore、DELETE 支持 ?soft=1\n' +
  '  · 统计改用 count + 区间过滤，去掉 limit 5000 的全表扫\n' +
  '  · 后台 SELECT 一律走 adminHeaders，否则看不到软删除帖\n' +
  '- 后台（PC）\n' +
  '  · 树洞管理新增「在用 / 已删除 / 全部」筛选与恢复按钮\n' +
  '  · 删除弹窗区分「仅隐藏（可恢复）」与「彻底删除」\n' +
  '  · 新增「操作日志」页（侧边栏可进）\n' +
  '- 安全治理（本轮修掉的问题）\n' +
  '  · 修 .dev.vars 覆盖 .env 的优先级 bug —— 旧口令哈希被传上了线，\n' +
  '    脚本打印「已精确上传」但线上还在认旧口令。现改成 .env 优先并加冲突告警\n' +
  '  · 后台口令改为 12 位随机强口令，明文只留在本机 .admin-password.txt\n' +
  '  · 文档里不再出现任何真实凭据（部署指南曾写着 JWT 密钥、口令哈希和明文口令）\n' +
  '  · 新增 tools/lint.mjs：JS 语法检查 + 密钥泄漏扫描 + .gitignore 覆盖检查\n' +
  '  · 新增 .github/workflows/ci.yml：两个前端类型检查构建 + 接口层语法检查\n' +
  '    + SQL 结构体检 + 乱码扫描 + 密钥检查\n' +
  '  · 修乱码扫描器的字表：原先把「搜索」「繁星」「素描」当特征字，正文全部误报；\n' +
  '    收紧字表后补了自测（真乱码要抓得住、正常中文不能误报、扫描器不能自报）\n' +
  '  · 推送脚本改为自动扫描本地新增文件 —— 新建文件忘了登记就不会上传，\n' +
  '    这个坑踩过两次（构建成功但线上跑旧代码）\n' +
  '- 老库降级：第 6 段 SQL 还没执行时，功能不会挂\n' +
  '  · 接口层 listPosts：deleted_at 列不存在时自动换老字段重查\n' +
  '  · 前台 PostDetail / MyPosts / 归属查询：同样带降级路径\n' +
  '  · 写操作（软删除 / 恢复 / 改正文）在函数缺失时退回旧行为\n' +
  '\n'
/**
 * **新增**文件清单（远端仓库里还没有的）
 * ------------------------------------------------------------------
 * ⚠️ 现在这一份清单只是「兜底」——
 *    脚本会自动扫描本地工作区，把远端没有、本地有的文件全部补进去
 *    （见下面的 collectLocalFiles）。
 *    保留这份手写清单是为了双保险：万一自动扫描因为某种原因漏了，
 *    这里列着的还能兜住。
 *
 * 为什么不干脆只靠手写清单：
 *    新建一个文件忘了加进 FILES → 文件传不上去 →
 *    Cloudflare 用旧代码构建 → 构建成功、线上跑的还是老代码。
 *    这个坑踩过两次，光靠「记得手动加」是记不住的。
 */
const FILES = [
  '.github/workflows/ci.yml',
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
  'back_end/src/pages/AuditLog.tsx',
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
  'back_end_api/supabase/00_一次性执行_全量升级.sql',
  'back_end_api/supabase/parts/1-建归属表.sql',
  'back_end_api/supabase/parts/2-判定函数.sql',
  'back_end_api/supabase/parts/3-归属表策略与发帖函数.sql',
  'back_end_api/supabase/parts/4-收紧写权限.sql',
  'back_end_api/supabase/parts/5-可选-清理重复策略.sql',
  'back_end_api/supabase/parts/6-软删除与归属信任.sql',
  'back_end_api/supabase/07_一次性执行_软删除升级.sql',
  'back_end_api/src/ratelimit.js',
  'back_end_api/tools/lib/env.mjs',
  'back_end_api/tools/inspect-env.mjs',
  'back_end_api/tools/test-security.mjs',
  'back_end_api/tools/test-password-hash.mjs',
  'back_end_api/tools/check-hash.mjs',
  'back_end_api/tools/check-admin-key-hash.mjs',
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
  'front_end/src/components/RecoverPostsPanel.tsx',
  'front_end/src/hooks/usePostOwnership.ts',
  'front_end/src/lib/owner.ts',
  'front_end/src/lib/postActions.ts',
  'front_end/src/lib/postQueries.ts',
  'front_end/src/lib/storage.ts',
  'front_end/src/components/Dialog.tsx',
  'front_end/src/hooks/useDialogFocus.ts',
  'front_end/src/hooks/usePostOwnership.ts',
  'front_end/src/pages/MyPosts.tsx',
  'front_end/src/pages/PostDetail.tsx',
  'front_end/src/types/database.ts',
  'front_end/tools/diagnose-report-panel.mjs',
  'front_end/tools/diagnose-page.mjs',
  'front_end/tools/demo-content.mjs',
  'front_end/tools/check-demo-integrity.mjs',
  'front_end/tools/seed-demo.mjs',
  'front_end/tools/shot-recover-panel.mjs',
  'front_end/tools/screenshot.mjs',
  'front_end/tools/serve-dist.mjs',
  'front_end/tools/test-delete-flow.mjs',
  'front_end/tools/test-recover-flow.mjs',
  'front_end/tools/test-owner-setup.mjs',
  'front_end/tools/test-delete-permission.mjs',
  'front_end/tools/test-report-flow.mjs',
  'front_end/vite.config.ts',
  'README-提交说明.md',
  'tools/check-bundle-strings.mjs',
  'tools/check-closed-loop.mjs',
  'tools/check-live-bundle.mjs',
  'tools/check-sql-syntax.mjs',
  'tools/build-sql-parts.mjs',
  'tools/cleanup-test-posts.mjs',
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
  'tools/lint.mjs',
  'tools/lib/credentials.mjs',
  'tools/probe-admin-password.mjs',
  'tools/check-admin-credentials.mjs',
  'tools/find-legacy-secrets.mjs',
  'tools/test-mojibake-scanner.mjs',
  'tools/scan-mojibake.mjs',
  'tools/probe-storage.mjs',
  'tools/clean-storage-probes.mjs',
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
const SECRET_PATTERN =
  /(^|\/)(\.env(\..*)?|\.dev\.vars|\.admin-password\.txt|-token\.bin|.*\.pem|.*\.key|id_rsa|credentials\.json)$/

/** 例外：.env.example 是纯占位模板（不含真实值），要进仓库 */
const SECRET_ALLOW = new Set([
  'back_end/.env.example',
  'back_end_api/.env.example',
  'front_end/.env.example',
])

/** 本地扫描时要跳过的目录（构建产物、缓存、依赖、临时目录） */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-pages',
  'dist-worker',
  '.git',
  '.wrangler',
  '.edge-profile',
  '.edge-probe',
  'screenshots',
  '_work',
  'shots',
])

/** 本地扫描时要跳过的文件 */
const SKIP_FILES = new Set([
  'package-lock.json',
  'demo-integrity.json', // 体检脚本每次跑都会重写的临时报告
  '-token.bin', // GitHub 令牌的明文 dump，绝不能进仓库
  '_cleanup-result.json',
])

/**
 * 扫描本地工作区，把该进仓库的文件列出来
 * ------------------------------------------------------------------
 * 用的是和打包源码包同一套排除规则 ——
 * 「能进源码包」和「能进仓库」应该是同一批文件，
 * 两套规则各写一遍早晚会走样。
 *
 * 点开头的文件一律跳过，但 .env.example / .gitignore / .gitattributes 除外。
 */
async function collectLocalFiles(dir = ROOT, prefix = '', out = []) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const abs = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await collectLocalFiles(abs, rel, out)
      continue
    }
    if (!entry.isFile()) continue

    if (entry.name.startsWith('.')) {
      const keep = new Set(['.env.example', '.gitignore', '.gitattributes'])
      if (!keep.has(entry.name)) continue
    }
    if (SKIP_FILES.has(entry.name)) continue

    out.push(rel)
  }
  return out
}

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

// 自动扫描本地：远端没有、本地有的文件一律补上
// （这才是真正防住「新建文件忘了登记 → 线上跑旧代码」的那道闸）
const localFiles = await collectLocalFiles()
const discovered = localFiles.filter((rel) => !toSync.includes(rel))
for (const rel of discovered) toSync.push(rel)

if (discovered.length) {
  console.log(`   🆕 自动发现 ${discovered.length} 个新文件：`)
  for (const rel of discovered) console.log(`      + ${rel}`)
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
  // ⚠️ 每个 blob 之间歇一下：
  //    连续一百多次 POST 打到 api.github.com，这条链路会开始掐连接
  //    （表现为 "curl: (52) Empty reply from server"）。
  //    放慢一点，200 个文件也就多花十几秒，换来的是一次推成功。
  if (uploaded % 10 === 0) await new Promise((r) => setTimeout(r, 400))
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
