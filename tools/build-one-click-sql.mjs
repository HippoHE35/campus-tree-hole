/**
 * 生成「一次性执行」的合并 SQL 脚本
 * ------------------------------------------------------------------
-- 背景：
--   树洞的数据库升级原来分两步（03 建归属表 / 04 收紧权限）。
--   分两步有好处 —— 中间出问题好定位；
--   但对不熟悉 SQL 的人来说，忘了一步、顺序搞反都很容易踩坑。
--
--   所以这里把两份合成一份「粘贴一次就完事」的脚本，
--   而且用脚本生成而不是手工复制 —— 手工维护两份内容早晚会走样，
--   走样之后最麻烦的是「不知道是哪一份过期了」。
--
-- 用法：node tools/build-one-click-sql.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const sqlDir = path.join(root, 'back_end_api', 'supabase')

/**
 * 块边界线：整行都是 = 号
 *
 * ⚠️ 只认 = 号，不要把标题下面那行 ---- 也算进来 ——
 *    每个 SQL 文件的开头都是这样的结构：
 *      -- ======...        ← 块开始
 *      -- 标题
 *      -- ------...       ← 标题下面的副线，不是块边界
 *      -- 说明
 *      -- ======...        ← 块结束，正文从这里开始
 *    把副线也当成边界的话，会从标题中间开始截，正文就带上了半截说明。
 */
const SEPARATOR = /^--\s*={20,}\s*$/

/**
 * 去掉文件开头的说明块，保留正文。
 * 说明块的格式是：
 *   -- ====...
 *   -- 标题
 *   -- ...
 *   -- ====...
 *   <正文>
 * 也就是「第二个分隔线」之后才是正文。
 */
function stripHeader(source) {
  const lines = source.split(/\r?\n/)
  let seen = 0
  for (let i = 0; i < lines.length; i += 1) {
    if (SEPARATOR.test(lines[i])) {
      seen += 1
      if (seen === 2) {
        return lines.slice(i + 1).join('\n').trim()
      }
    }
  }
  // 没找到说明块就原样返回
  return source.trim()
}

const setup = stripHeader(fs.readFileSync(path.join(sqlDir, '03_post_owner_setup.sql'), 'utf8'))
const enforce = stripHeader(
  fs.readFileSync(path.join(sqlDir, '04_post_owner_enforce.sql'), 'utf8'),
)

const header = `-- ============================================================================
-- 树洞 · 数据库升级（一次性执行版）
-- ------------------------------------------------------------------
-- 目标库：https://nhxgiyxxotcgrdpeiqrl.supabase.co
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 整段粘贴 → Run
--
-- 💡 就是这一份，整段粘贴一次就行。跑完之后：
--      1) 帖子归属表 post_owners 建好了，发帖会自动记下主人
--      2) 「我的树洞」能按关键词把之前发过的帖子找回来
--      3) 权限收紧了 —— 别人拿不到你的密钥就动不了你的帖子
--
-- ⚠️ 执行前请确认 ADMIN_DELETE_KEY 已经设到 Cloudflare Pages Secrets，
--    否则后台的「删除帖子 / 删除评论 / 标记举报已处理」会失败。
--    核对脚本里的哈希和实际密钥对不对得上：
--      node back_end_api/tools/check-admin-key-hash.mjs
--
-- 本文件由 tools/build-one-click-sql.mjs 自动生成
--   = 03_post_owner_setup.sql（建归属表和函数）
--   + 04_post_owner_enforce.sql（收紧写权限）
-- 改逻辑请改那两份，再跑一次生成脚本，不要直接改这里。
--
-- 整段脚本是幂等的，重复执行不会出问题。
-- ============================================================================
`

const divider = `
-- ############################################################################
-- #                            以 下 是 第 二 步                              #
-- #            收紧 posts / comments / reports 的写权限                     #
-- # ############################################################################
`

const output = `${header}\n${setup}\n${divider}\n${enforce}\n`

const target = path.join(sqlDir, '05_一次性执行_归属与权限.sql')
fs.writeFileSync(target, output, 'utf8')

console.log('✅ 已生成:', path.relative(root, target))
console.log('   行数:', output.split('\n').length)
console.log('   字节:', Buffer.byteLength(output, 'utf8'))
