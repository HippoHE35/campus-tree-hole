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
  '校园树洞：修复举报状态显示 + 补齐结课材料\n\n' +
  '- 【修复】store.js 举报列表漏取 status / handled_at 两列，\n' +
  '  导致「已处理 / 已驳回」的举报在后台列表里全部被兜底显示成「待处理」\n' +
  '- 【修复】后台截图工具改成真实表单登录，不再注入 token（注入 token 会掩盖线上问题）\n' +
  '- 【修复】后台接口地址缺失引导页原先指向 xxx.workers.dev（国内不可达），改为 xxx.pages.dev\n' +
  '- 新增 back_end_api/tools/test-report-status.mjs：举报状态机端到端自检（14 项）\n' +
  '- 新增 docs/数据库设计说明.md（表结构、ER、索引、RLS 策略、接口清单）\n' +
  '- 新增 docs/作业要求逐条对照说明.txt（7 条内容要求 + 2 份文件要求逐条核对）\n' +
  '- 新增 docs/diagram-architecture.html / diagram-flow.html（架构图与流程图源文件）\n' +
  '- 全项目把过时的「Cloudflare Workers」表述改为 Pages Functions\n' +
  '- 新增 tools/pack-dir.mjs 通用目录打包器（正斜杠条目名）\n' +
  '- 打包脚本纳入 tools/ 目录（自检、验收、打包脚本随包交付）'

/** 需要上传的文件（相对仓库根） */
const FILES = [
  '.gitignore',
  'README.md',
  'back_end/public/_redirects',
  'back_end/src/App.tsx',
  'back_end/src/components/ApiConfigError.tsx',
  'back_end/src/components/RequireAuth.tsx',
  'back_end/src/hooks/useAuth.tsx',
  'back_end/src/lib/api.ts',
  'back_end/src/pages/Login.tsx',
  'back_end/tools/inspect-page.mjs',
  'back_end/tools/inspect.mjs',
  'back_end/tools/screenshot.mjs',
  'back_end/tools/serve-dist.mjs',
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
  'front_end/tools/screenshot.mjs',
  'front_end/tools/serve-dist.mjs',
  'front_end/vite.config.ts',
  'README-提交说明.md',
  'tools/check-closed-loop.mjs',
  'tools/config-back-end-pages.mjs',
  'tools/diagnose-page.mjs',
  'tools/find-in-bundle.mjs',
  'tools/github-api.mjs',
  'tools/list-remote-tree.mjs',
  'tools/pack-dir.mjs',
  'tools/pack-source.mjs',
  'tools/pages-project-config.mjs',
  'tools/probe-cdp.mjs',
  'tools/push-to-github.mjs',
  'tools/read-github-token.mjs',
  'tools/shot-html.mjs',
  'tools/verify-source-zip.mjs',
]

/** 远端要删除的文件 */
const DELETE = []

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
for (const rel of FILES) {
  const abs = path.join(ROOT, rel)
  let buf
  try {
    buf = await readFile(abs)
  } catch {
    console.log(`   ⚠️ 本地不存在，跳过：${rel}`)
    continue
  }
  const blob = await gh(`/repos/${OWNER}/${REPO}/git/blobs`, {
    method: 'POST',
    body: { content: buf.toString('base64'), encoding: 'base64' },
  })
  treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha })
  process.stdout.write('.')
}
for (const rel of DELETE) {
  treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: null })
}
console.log(`\n   上传 ${treeEntries.length} 个文件`)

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
