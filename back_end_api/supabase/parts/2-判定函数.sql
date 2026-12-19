-- ============================================================================
-- 第 2 段 · 两个判定函数
-- ---------------------------------------------------------------------------
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 把**本文件整段**粘进去
--           → 按 Ctrl+Enter（或点右下角 Run）
--
-- ⚠️ 必须先跑完第 1 段（post_owners 表要先建好）：
--     函数体里查了这两张表，PostgreSQL 建函数时会检查表在不在。
--
-- 跑成功的标志：下方结果表出现一行
--     第 2 段完成：两个判定函数已建好
--
-- 本段做的事：建两个「security definer」函数
--     post_is_unclaimed(帖子 id)  → 这条帖子还没被任何人认领吗
--     post_belongs_to(帖子 id, 身份串) → 这条帖子是不是属于某个身份串
--
-- ⚠️ 为什么必须是 security definer：
--     post_owners 开了行级安全，只允许「本人」读到自己那一行。
--     如果函数以调用者的身份执行，它根本看不到别人的归属记录 ——
--     「这条是不是已经被别人认领了」就会永远判断成「没有」，
--     认领校验形同虚设，谁都能认领别人的帖子再删掉它。
--     security definer 让函数以建函数者的身份执行，绕过行级安全看得到完整归属表。
--
-- ⚠️ 为什么 search_path 带上 extensions：
--     函数里的表名都写成 public.xxx 全限定名了，但 pgcrypto 的函数
--     在 Supabase 里装在 extensions 模式里。security definer 函数一旦把
--     search_path 钉死成 public，就可能找不到 digest ——
--     报错还落在函数体里，很难第一眼联想到是 search_path 的问题。
-- ============================================================================

-- 判定函数 1：这条帖子是不是「还没被人认领」
--   · 帖子确实存在
--   · 归属表里还没有它的记录
--   · 并且是最近 30 天内发的（限制认领窗口，
--     免得几年前的旧帖被人翻出来认领删除）
--
-- ⚠️ 这一段里是 **30 天**。第 6 段（软删除与归属信任）会把它重新定义成
--    **14 天** —— 窗口收窄，能被抢注的旧帖更少。
--    所以最终的生效值取决于你执行到第几段：
--      只跑到第 4 段 → 30 天
--      跑到第 6 段   → 14 天（推荐）
create or replace function public.post_is_unclaimed(p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1
    from public.posts p
    where p.id = p_post_id
      and p.created_at > now() - interval '30 days'
      and not exists (
        select 1
        from public.post_owners po
        where po.post_id = p_post_id
      )
  );
$$;

grant execute on function public.post_is_unclaimed(uuid) to anon, authenticated;

-- 判定函数 2：这条帖子是不是属于某个身份串
--   「只能删自己发的帖子」这条权限就靠它判定。
create or replace function public.post_belongs_to(p_post_id uuid, p_owner_id text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1
    from public.post_owners po
    where po.post_id = p_post_id
      and po.owner_id = p_owner_id
  );
$$;

grant execute on function public.post_belongs_to(uuid, text) to anon, authenticated;

-- 成功标志 --------------------------------------------------------------------
select '第 2 段完成：两个判定函数已建好' as result;
