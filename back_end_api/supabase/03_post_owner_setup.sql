-- ============================================================================
-- 树洞 · 帖子归属表与发帖函数（第一步：只新增，不改任何现有权限）
-- ------------------------------------------------------------------
-- 目标库：https://nhxgiyxxotcgrdpeiqrl.supabase.co
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 整段粘贴 → Run
--          （幂等，可以重复执行）
--
-- 💡 不想分两步的话，直接跑 05_一次性执行_归属与权限.sql
--    （那一份就是本文件 + 第二步合并而成，粘贴一次即可）
--
-- 💡 更稳的做法：跑 back_end_api/supabase/parts/ 下的 4 个分段文件
--    （1-建归属表 / 2-判定函数 / 3-归属表策略与发帖函数 / 4-收紧写权限）。
--    Supabase 的 SQL Editor 是把整段脚本当**一个事务**跑的，
--    一处出错会整体回滚 —— 看起来像「什么都没跑」，很难看出是哪一行的问题。
--    分段跑则一段失败只影响这一段，而且每段末尾都有成功标志。
--
-- 这一步做了什么：
--   1) 新建 public.post_owners 表，记录「哪条帖子是谁发的」
--   2) 给它配好 RLS：只有本人能读自己的归属记录
--   3) 新建两个判定函数：post_is_unclaimed / post_belongs_to
--   4) 新建 public.create_post 函数：一次请求同时写帖子 + 归属
--   5) 新建 public.echo_owner_id() 测试函数，用来验证「请求头能不能读到」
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

-- 3) 两个判定函数 -----------------------------------------------------------
--
--    ⚠️ 这两个函数必须是 security definer，原因很关键：
--       它们要读 post_owners 表，而这张表开了 RLS，
--       只允许「本人」看自己的那一条记录。
--       如果函数以调用者的身份执行，它根本看不到别人的归属记录，
--       于是「这条是不是已经被别人认领了」会永远判断成「没有」——
--       认领校验就成了摆设，谁都能认领别人的帖子然后删掉它。
--       security definer 让函数以建函数者的身份执行，
--       绕过 RLS，才能看到完整的归属表。
--
--    post_is_unclaimed(帖子 id)
--      这条帖子是不是「还没被人认领」：
--        · 帖子确实存在
--        · 归属表里还没有它的记录
--        · 并且是最近 30 天内发的（限制认领窗口，
--          免得几年前的旧帖被人翻出来认领删除）
--
--    ⚠️ search_path 为什么是「public, extensions」而不是只有 public：
--       函数里的表名已经全部写成 public.xxx 全限定名，
--       但 digest() 这类 pgcrypto 的函数在 Supabase 里装在 extensions 模式里。
--       security definer 函数一旦把 search_path 钉死成 public，
--       就可能找不到 digest —— 报的是「function digest does not exist」，
--       报错位置还落在函数体里，很难第一眼联想到是 search_path 的问题。
--       把 extensions 一并带上，两种装法都覆盖得到。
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

--    post_belongs_to(帖子 id, 身份串)
--      这条帖子是不是属于某个身份串。
--      「只能删自己发的帖子」这条权限就靠它判定。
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

-- 4) 归属表的权限 ----------------------------------------------------------
-- 归属记录只有本人能看：浏览广场不会泄露任何人的身份标识
drop policy if exists "post_owners_select_own" on public.post_owners;
create policy "post_owners_select_own" on public.post_owners
  for select to anon, authenticated
  using (owner_id = current_setting('request.headers', true)::json->>'x-owner-id');

-- 认领一条帖子，两个条件必须同时满足：
--   1) 归属写的是自己的身份串
--   2) 这条帖子还没被任何人认领（post_is_unclaimed）
--
-- ⚠️ 第 2 条是这次加上的关键校验。
--    前台的「找回之前发过的」功能需要允许用户认领老帖子，
--    但如果没有这条校验，任何人都能拿别人的帖子链接来认领，
--    认领完就能把它删掉 —— 等于开了一个「删别人帖子」的后门。
--    加上之后：一条帖子只能被认领一次，已经属于别人的就认不动。
drop policy if exists "post_owners_insert_own" on public.post_owners;
create policy "post_owners_insert_own" on public.post_owners
  for insert to anon, authenticated
  with check (
    owner_id = current_setting('request.headers', true)::json->>'x-owner-id'
    and public.post_is_unclaimed(post_id)
  );

drop policy if exists "post_owners_delete_own" on public.post_owners;
create policy "post_owners_delete_own" on public.post_owners
  for delete to anon, authenticated
  using (owner_id = current_setting('request.headers', true)::json->>'x-owner-id');

grant select, insert, delete on public.post_owners to anon, authenticated;

-- 5) 发帖函数：一次请求写完帖子 + 归属 ---------------------------------------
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
set search_path = public, extensions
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

-- 6) 探测函数：确认「请求头 x-owner-id 能被数据库读到」 -------------------------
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

-- 7) 自查 -------------------------------------------------------------------
--    这条跑完应该能看到 posts 的四个策略和 post_owners 的三个策略
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('posts', 'post_owners')
order by tablename, cmd, policyname;
