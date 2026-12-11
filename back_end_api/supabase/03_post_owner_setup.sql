-- ============================================================================
-- 树洞 · 帖子归属表与发帖函数（第一步：只新增，不改任何现有权限）
-- ------------------------------------------------------------------
-- 目标库：https://nhxgiyxxotcgrdpeiqrl.supabase.co
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 整段粘贴 → Run
--          （幂等，可以重复执行）
--
-- 这一步做了什么：
--   1) 新建 public.post_owners 表，记录「哪条帖子是谁发的」
--   2) 给它配好 RLS：只有本人能读自己的归属记录
--   3) 新建 public.create_post 函数：一次请求同时写帖子 + 归属
--   4) 新建 public.echo_owner_id() 测试函数，用来验证「请求头能不能读到」
--
-- 为什么归属要单独一张表，而不是给 posts 加 owner_id 字段：
--   posts 的读取策略是全开的（树洞本来就是公开广场），
--   归属信息如果放在 posts 里，等于把「谁发的」直接公开，
--   任何人都能抄走这个值去构造请求删别人的帖子。
--
-- ⚠️ 这一步不会改动 posts / comments / reports 的任何现有权限，
--    所以即使中途出问题，网站照常可用。收紧权限在第二个脚本里。
-- ============================================================================

-- 1) 扩展：digest() 需要 pgcrypto（schema.sql 里已经建过，这里兜底一次）
create extension if not exists pgcrypto;

-- 2) 归属表 ----------------------------------------------------------------
create table if not exists public.post_owners (
  post_id  uuid primary key references public.posts (id) on delete cascade,
  owner_id text not null check (char_length(btrim(owner_id)) >= 16)
);

create index if not exists post_owners_owner_id_idx
  on public.post_owners (owner_id);

alter table public.post_owners enable row level security;

-- 归属记录只有本人能看：浏览广场不会泄露任何人的身份标识
drop policy if exists "post_owners_select_own" on public.post_owners;
create policy "post_owners_select_own" on public.post_owners
  for select to anon, authenticated
  using (owner_id = current_setting('request.headers', true)::json->>'x-owner-id');

drop policy if exists "post_owners_insert_own" on public.post_owners;
create policy "post_owners_insert_own" on public.post_owners
  for insert to anon, authenticated
  with check (owner_id = current_setting('request.headers', true)::json->>'x-owner-id');

drop policy if exists "post_owners_delete_own" on public.post_owners;
create policy "post_owners_delete_own" on public.post_owners
  for delete to anon, authenticated
  using (owner_id = current_setting('request.headers', true)::json->>'x-owner-id');

grant select, insert, delete on public.post_owners to anon, authenticated;

-- 3) 发帖函数：一次请求写完帖子 + 归属 ---------------------------------------
--    为什么用函数而不是前端发两次请求：
--      两次请求（先插帖子再插归属）中间失败，就会留下「帖子发出来了，
--      但没人认领」的孤儿帖 —— 谁都删不掉，只能找管理员。
--      函数里两条 insert 在同一个事务里，要么都成要么都回滚。
--
--    security definer：函数以建函数者的身份执行，
--    所以匿名角色（anon）自己没有 post_owners 的写权限也能通过这个函数写。
--    函数内部自己校验身份头，不信任调用方传的参数。
create or replace function public.create_post(
  p_content   text,
  p_image_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner text := coalesce(current_setting('request.headers', true)::json->>'x-owner-id', '');
  v_id    uuid;
begin
  if char_length(btrim(v_owner)) < 16 then
    raise exception '缺少发帖身份标识';
  end if;

  insert into public.posts (content, image_url)
  values (p_content, p_image_url)
  returning id into v_id;

  insert into public.post_owners (post_id, owner_id)
  values (v_id, v_owner);

  return v_id;
end;
$$;

grant execute on function public.create_post(text, text) to anon, authenticated;

-- 4) 探测函数：确认「请求头 x-owner-id 能被数据库读到」 -------------------------
--    这是整套权限方案的地基。如果这里读不到，
--    说明该 Supabase 实例禁用了 request.headers，后面的权限收紧就不能做。
--    用法：GET /rest/v1/rpc/echo_owner_id
--    正常返回：{"test_owner_id":"<你发过去的那个值>"}
create or replace function public.echo_owner_id()
returns text
language sql
stable
as $$
  select coalesce(current_setting('request.headers', true)::json->>'x-owner-id', '');
$$;

grant execute on function public.echo_owner_id() to anon, authenticated;

-- 5) 自查 -------------------------------------------------------------------
--    这条跑完应该能看到 posts 的四个策略和 post_owners 的三个策略
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('posts', 'post_owners')
order by tablename, cmd, policyname;
