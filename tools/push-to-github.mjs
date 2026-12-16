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
  '树洞：找回之前发过的树洞 + 认领防越权\n\n' +
  '- 前台「我的树洞」新增「找回来」\n' +
  '  · 按内容找：输入还记得的关键词（支持多个），在最近 7/30 天的树洞里搜，\n' +
  '    勾选后批量「认领」回自己名下\n' +
  '  · 按链接找：粘贴帖子详情页地址直接收进来（原来只有这一条路径）\n' +
  '  · 搜不到就换词；认领有明确回执（认领成功 / 已记在本机 / 已属于别人）\n' +
  '- 本机发帖档案扩成全量记录（id + 正文摘要 + 发布时间），不再只存 id\n' +
  '  · 老格式（只有 id 的数组）自动兼容，升级不清空已有记录\n' +
  '  · 数据库没连上时，靠本地档案也能把内容显示出来\n' +
  '  · 「我的树洞」加载时会把本机档案里数据库还没登记的条目悄悄补登记一次\n' +
  '- 数据库：认领加「未认领」校验，防止认领并删除他人帖子\n' +
  '  · 新增 post_is_unclaimed(uuid)：security definer，绕过 RLS 看完整归属表，\n' +
  '    判定「这条还没被任何人认领，且是最近 30 天内发的」\n' +
  '  · post_owners 的 insert 策略加上这个校验 —— 一条帖子只能被认领一次\n' +
  '  · 新增 post_belongs_to(uuid, text)：判定归属，收紧后的删除/修改策略改用它，\n' +
  '    避免「策略里查带 RLS 的表」这种容易出岔子的写法\n' +
  '- 数据库脚本拆成 4 个独立分段：back_end_api/supabase/parts/\n' +
  '  · 1-建归属表 / 2-判定函数 / 3-归属表策略与发帖函数 / 4-收紧写权限\n' +
  '  · 起因：Supabase 的 SQL Editor 把整段脚本当**一个事务**跑，\n' +
  '    一处语句出错会整体回滚，现象是「跑完了但什么都没变」，\n' +
  '    根本看不出是哪一行出的问题 —— 分段跑才能定位\n' +
  '  · 每段末尾带一句中文成功标志，一眼就知道跑到哪儿了\n' +
  '  · 第 3、4 段开头会重新定义判定函数（幂等），漏跑第 2 段也能独立跑通\n' +
  '- 合并版 05_一次性执行_归属与权限.sql 改由 tools/build-sql-parts.mjs\n' +
  '  从那 4 个分段自动生成，不会和分段走样\n' +
  '  （原 tools/build-one-click-sql.mjs 已移除：它按 03+04 拼接，\n' +
  '    会覆盖掉分段版，两套生成器并存是隐患）\n' +
  '- 修「找回」面板的状态丢失：列表刷新时整页切骨架屏会把面板卸载掉，\n' +
  '  导致「点了认领却什么都没发生」—— 面板改成常驻，不再跟着刷新卸载\n' +
  '- 发帖 / 编辑 / 删除时同步维护本机档案（内容摘要会跟着编辑更新）\n' +
  '- 新增 front_end/tools/test-recover-flow.mjs：找回流程端到端验收（27 项），\n' +
  '  走真实搜索 → 勾选 → 认领 → 进列表 → 删除的完整路径\n' +
  '- 新增 back_end_api/tools/check-admin-key-hash.mjs：\n' +
  '  核对 .env 里的 ADMIN_DELETE_KEY 与 SQL 脚本里写死的哈希是否一致\n' +
  '  （后台特权通道靠哈希比对，两边对不上后台操作会静默失败）\n' +
  '- 新增 front_end/tools/check-demo-integrity.mjs：演示数据一致性体检\n' +
  '  逐条比对库里帖子与种子内容，定位缺失 / 多余 / 内容对不上的条目\n' +
  '  差异按码点定位，不靠肉眼看 —— PowerShell 控制台默认 GBK，\n' +
  '  直接打印中文会被解码成乱码，容易把「显示坏了」当成「数据坏了」\n' +
  '- 新增 front_end/tools/shot-recover-panel.mjs：找回面板材料截图（用真实演示内容）\n' +
  '- 新增 tools/check-sql-syntax.mjs：SQL 脚本结构体检\n' +
  '  去掉注释后查括号配平、$$ 函数体是否成对、策略/函数/授权的数量，\n' +
  '  以及 drop table / truncate 这类危险语句预警 ——\n' +
  '  SQL 是整段粘贴执行的，一处语法错整段都跑不起来，这种低级事故要提前挡掉\n' +
  '- security definer 函数的 search_path 改成 public, extensions：\n' +
  '  函数里把 search_path 钉死成 public 的话，pgcrypto 的 digest() 可能找不到\n' +
  '  （Supabase 把它装在 extensions 模式里），报错还落在函数体里，很难联想到\n' +
  '- 演示数据按种子重灌一遍：补回缺失的演示帖与评论，\n' +
  '  举报状态恢复成 1 条已处理 + 3 条待处理，与文档和截图数字一致\n' +
  '- 数据库升级已执行完毕并通过验收：\n' +
  '  · 表 / 4 个函数 / 8 条策略全部就位\n' +
  '  · 本人删自己的 → 成功；换身份串删别人的 → 被行级安全拦住；\n' +
  '    后台特权通道（ADMIN_DELETE_KEY 哈希比对）仍然可用\n' +
  '  · 归属表带行级安全后，只有本人能读到自己那条归属记录\n' +
  '- 修验收脚本的清理逻辑：权限收紧之后，不带身份串的裸 DELETE 请求\n' +
  '  会被行级安全挡掉 —— 返回 204 看着像成功，实际一行都没删，\n' +
  '  测试帖就残留在库里了。现在清理都带上浏览器的身份串，\n' +
  '  并且删完再查一次确认真的删掉了（不靠状态码，靠事实）\n' +
  '- 新增 tools/cleanup-test-posts.mjs：走后台特权通道清测试残留（兜底）\n' +
  '- 新增 back_end_api/supabase/parts/5-可选-清理重复策略.sql：\n' +
  '  删掉 Supabase 建表向导留下的一条重复 INSERT 策略，让策略清单与文档对得上\n'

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
  'back_end_api/supabase/05_一次性执行_归属与权限.sql',
  'back_end_api/supabase/parts/1-建归属表.sql',
  'back_end_api/supabase/parts/2-判定函数.sql',
  'back_end_api/supabase/parts/3-归属表策略与发帖函数.sql',
  'back_end_api/supabase/parts/4-收紧写权限.sql',
  'back_end_api/supabase/parts/5-可选-清理重复策略.sql',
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
