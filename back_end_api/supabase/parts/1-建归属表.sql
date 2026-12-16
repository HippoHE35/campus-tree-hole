-- ============================================================================
-- 第 1 段 · 建归属表
-- ---------------------------------------------------------------------------
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 把**本文件整段**粘进去
--           → 按 Ctrl+Enter（或点右下角 Run）
--
-- 跑成功的标志：下方结果表出现一行
--     第 1 段完成：post_owners 表已建好
--
-- ⚠️ 为什么分成 4 段，而不是一整段贴：
--     Supabase 的 SQL Editor 是把整段脚本当**一个事务**跑的 ——
--     任何一条语句出错，前面建好的东西会一起回滚，看起来像「什么都没跑」。
--     分成小段之后，一段失败只影响这一段，出错时也更容易看出是哪一行的问题。
--
-- 本段做的事：
--     1) 确保 pgcrypto 扩展在（digest() 需要它）
--     2) 建 post_owners 表：记录「哪条帖子是谁发的」
--     3) 建索引、开启行级安全
--     4) 给匿名角色授权
-- ============================================================================

-- 1) 扩展 ---------------------------------------------------------------------
create extension if not exists pgcrypto;

-- 2) 归属表 -------------------------------------------------------------------
--    post_id 是主键：一条帖子只能有一条归属记录，
--    「认领」因此天然只能发生一次。
create table if not exists public.post_owners (
  post_id  uuid primary key references public.posts (id) on delete cascade,
  owner_id text not null check (char_length(btrim(owner_id)) >= 16)
);

create index if not exists post_owners_owner_id_idx
  on public.post_owners (owner_id);

-- 3) 行级安全 ---------------------------------------------------------------
alter table public.post_owners enable row level security;

-- 4) 授权 ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, delete on public.post_owners to anon, authenticated;

-- 5) 成功标志 -----------------------------------------------------------------
select '第 1 段完成：post_owners 表已建好' as result;
