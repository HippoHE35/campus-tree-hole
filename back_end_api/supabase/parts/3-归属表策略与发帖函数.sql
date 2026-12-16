-- ============================================================================
-- 第 3 段 · 归属表的权限策略 + 发帖函数
-- ---------------------------------------------------------------------------
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 把**本文件整段**粘进去
--           → 按 Ctrl+Enter（或点右下角 Run）
--
-- ⚠️ 必须先跑完第 1、2 段。
--
-- 跑成功的标志：下方结果表出现一行
--     第 3 段完成：归属表策略 + 发帖函数已建好
--
-- 本段做的事：
--     1) 给 post_owners 配三条策略（谁能读、谁能认领、谁能删自己的归属行）
--     2) 建 create_post 函数：一次事务写完帖子 + 归属
--     3) 建 echo_owner_id 探测函数：验证「请求头能不能被数据库读到」
-- ============================================================================

-- 0) 判定函数再定义一遍 -------------------------------------------------------
--    这两条策略里要用到它们。PostgreSQL 建策略时会检查函数在不在，
--    这里再定义一次（create or replace 是幂等的），
--    这样即使第 2 段没跑成功，本段也能独立跑通。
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

-- 1) 归属表的权限策略 ---------------------------------------------------------
--    归属记录只有本人能看：浏览广场不会泄露任何人的身份标识
drop policy if exists "post_owners_select_own" on public.post_owners;
create policy "post_owners_select_own" on public.post_owners
  for select to anon, authenticated
  using (owner_id = current_setting('request.headers', true)::json->>'x-owner-id');

--    认领一条帖子，两个条件必须同时满足：
--      1) 归属写的是自己的身份串
--      2) 这条帖子还没被任何人认领（post_is_unclaimed）
--
--    ⚠️ 第 2 条是关键的防越权校验。
--       前台的「找回之前发过的」需要允许用户认领老帖子，
--       但如果没有这条校验，任何人都能拿别人的帖子链接来认领，
--       认领完就能把它删掉 —— 等于开了一个「删别人帖子」的后门。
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

-- 2) 发帖函数 -----------------------------------------------------------------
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

-- 3) 探测函数 -----------------------------------------------------------------
--    这是整套权限方案的地基。如果这里读不到请求头，
--    说明该 Supabase 实例禁用了 request.headers，后面的权限收紧就不能做。
--    用法：GET /rest/v1/rpc/echo_owner_id
--    正常返回：{"echo_owner_id":"<你发过去的那个值>"}
create or replace function public.echo_owner_id()
returns text
language sql
stable
as $$
  select coalesce(current_setting('request.headers', true)::json->>'x-owner-id', '');
$$;

grant execute on function public.echo_owner_id() to anon, authenticated;

-- 成功标志 --------------------------------------------------------------------
select '第 3 段完成：归属表策略 + 发帖函数已建好' as result;
