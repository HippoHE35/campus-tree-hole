-- ============================================================================
-- 可选 · 清掉一条重复的 INSERT 策略
-- ---------------------------------------------------------------------------
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 把**本文件整段**粘进去
--           → 按 Ctrl+Enter
--
-- 为什么要清：
--   posts 表上除了我们建的 posts_insert_all，
--   还有一条 Supabase 建表向导留下的 "Allow public insert access for posts"。
--   两条策略语义完全一样（都允许匿名发帖），不是安全问题，
--   但数据库设计说明里写的是「posts 只剩四条策略」，留着对不上文档。
--   删掉重复的那条，策略清单就和文档一致了。
--
-- ⚠️ 这一步是**可选的**，不做也不影响任何功能。
--   跑完可以顺手核一下策略清单，应该只剩这四条：
--     posts_delete_owner / posts_insert_all / posts_select_all / posts_update_owner
-- ============================================================================

drop policy if exists "Allow public insert access for posts" on public.posts;

select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename = 'posts'
order by cmd, policyname;
