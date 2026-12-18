/**
 * 生成数据库升级脚本（合并版）
 * ------------------------------------------------------------------
 * 用法：node tools/build-sql-parts.mjs
 *
 * 为什么分段：
 *   Supabase 的 SQL Editor 是把整段脚本当**一个事务**跑的 ——
 *   任何一条语句出错，前面建好的东西会一起回滚，
 *   看起来像「什么都没跑」，很难定位是哪一行的问题。
 *
 *   所以把升级拆成 4 个独立的小段（back_end_api/supabase/parts/），
 *   一段失败只影响这一段，跑完一段就能看到一段的成功标志。
 *   合并版保留在 00_一次性执行_全量升级.sql 里，
 *   方便一次跑完（网络稳、编辑器不抽风的时候更省事），
 *   但它是从分段生成的，不会和分段走样。
 *
 * 分段之间的依赖：
 *   第 1 段 建表          → 无依赖
 *   第 2 段 判定函数      → 需要第 1 段（函数体里查了 post_owners）
 *   第 3 段 策略 + 发帖函数 → 需要第 1 段；内部会重新定义判定函数，可独立跑
 *   第 4 段 收紧写权限     → 需要第 1 段；内部会重新定义判定函数，可独立跑
 *   第 6 段 软删除与信任   → 需要第 1~4 段（要改前两段建的那几条策略）
 */
import { readFile, writeFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SQL_DIR = path.join(ROOT, 'back_end_api', 'supabase')
const PARTS_DIR = path.join(SQL_DIR, 'parts')

/** 按文件名排序取分段文件 */
async function readParts() {
  const files = (await readdir(PARTS_DIR)).filter((f) => /^\d-.*\.sql$/.test(f)).sort()
  const parts = []
  for (const file of files) {
    // 文件名里带「可选」的**不进合并版** ——
    // 合并版是「一次跑完就完事」的主路径，可选步骤混进去会让人困惑。
    const optional = file.includes('可选')
    const body = (await readFile(path.join(PARTS_DIR, file), 'utf8')).trim()
    parts.push({ file, body, optional })
  }
  return parts
}

/** 合并版的头部 */
const HEADER = `-- ============================================================================
-- 树洞 · 数据库升级（一次性执行版 · 全量）
-- ------------------------------------------------------------------
-- 目标库：https://nhxgiyxxotcgrdpeiqrl.supabase.co
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 整段粘贴 → Run
--
-- 💡 就是这一份，整段粘贴一次就行。跑完之后：
--      1) 帖子归属表 post_owners 建好了，发帖会自动记下主人
--      2) 「我的树洞」能按关键词把之前发过的帖子找回来
--      3) 权限收紧了 —— 别人拿不到你的密钥就动不了你的帖子
--      4) 删除改成软删除，7 天内可以恢复
--      5) 认领来的帖子只能删、不能改正文
--      6) 后台每一次写操作都会记进 admin_audit_log
--
-- ⚠️ 如果整段粘贴跑失败（报 no language specified 之类），
--    改用 back_end_api/supabase/parts/ 里的分段文件，
--    一段一段跑 —— SQL Editor 是把整段当一个事务跑的，
--    一处出错会整体回滚，分段跑才看得出是哪一行的问题。
--
-- ⚠️ 执行前请确认 ADMIN_DELETE_KEY 已经设到 Cloudflare Pages Secrets，
--    否则后台的「删除帖子 / 删除评论 / 标记举报已处理」会失败。
--    核对脚本里的哈希和实际密钥对不对得上：
--      node back_end_api/tools/check-admin-key-hash.mjs
--
-- 本文件由 tools/build-sql-parts.mjs 自动生成
--   = back_end_api/supabase/parts/ 下的全部分段
-- 改逻辑请改分段，再跑一次生成脚本，不要直接改这里。
--
-- 整段脚本是幂等的，重复执行不会出问题。
-- ============================================================================
`

const parts = await readParts()
const mainParts = parts.filter((p) => !p.optional)

if (mainParts.length === 0) {
  console.error('parts/ 目录里没找到分段文件')
  process.exit(1)
}

const divider = (n) => `
-- ############################################################################
-- #                              第 ${n} 段                                  #
-- ############################################################################
`

const combined = [HEADER]
mainParts.forEach((part, index) => {
  if (index > 0) combined.push(divider(index + 1))
  combined.push(part.body)
  combined.push('')
})

const outFile = path.join(SQL_DIR, '00_一次性执行_全量升级.sql')
await writeFile(outFile, combined.join('\n'), 'utf8')

/**
 * 升级专用脚本
 * ------------------------------------------------------------------
 * 已经跑过早期分段的人，只需要跑后面新增的那几段。
 * 每次改动都把「改动部分」单独存一份，省得重跑一遍全量。
 */
const upgradeParts = parts.filter((p) => /^6-/.test(p.file))
if (upgradeParts.length) {
  const upgradeHeader = `-- ============================================================================
-- 树洞 · 数据库升级（增量执行版）
-- ------------------------------------------------------------------
-- 目标库：https://nhxgiyxxotcgrdpeiqrl.supabase.co
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 整段粘贴 → Run
--
-- 💡 这是**增量升级**脚本：如果前面的分段已经跑过了，只跑这一份就行。
--    全新部署请改用 00_一次性执行_全量升级.sql（它包含全部内容）。
--
-- 本文件由 tools/build-sql-parts.mjs 自动生成
--   = back_end_api/supabase/parts/ 下 6 开头的分段
-- 改逻辑请改分段，再跑一次生成脚本，不要直接改这里。
--
-- 整段脚本是幂等的，重复执行不会出问题。
-- ============================================================================
`
  const upgradeOut = path.join(SQL_DIR, '07_一次性执行_软删除升级.sql')
  const upgradeBody = upgradeParts
    .map((part) => part.body)
    .join('\n\n')
  await writeFile(upgradeOut, `${upgradeHeader}\n${upgradeBody}\n`, 'utf8')
  console.log('✅ 已生成:', path.relative(ROOT, upgradeOut))
}

console.log('✅ 已生成:', path.relative(ROOT, outFile))
console.log('   主分段数:', mainParts.length)
for (const p of parts) {
  const mark = p.optional ? '（可选，不进合并版）' : ''
  console.log(`     · ${p.file}  (${p.body.split('\n').length} 行) ${mark}`)
}
console.log('   合并版:', combined.join('\n').split('\n').length, '行')
