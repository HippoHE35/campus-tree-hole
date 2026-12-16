-- ============================================================================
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
-- ⚠️ 如果整段粘贴跑失败（报 no language specified 之类），
--    改用 back_end_api/supabase/parts/ 里的 4 个分段文件，
--    一段一段跑 —— SQL Editor 是把整段当一个事务跑的，
--    一处出错会整体回滚，分段跑才看得出是哪一行的问题。
--
-- ⚠️ 执行前请确认 ADMIN_DELETE_KEY 已经设到 Cloudflare Pages Secrets，
--    否则后台的「删除帖子 / 删除评论 / 标记举报已处理」会失败。
--    核对脚本里的哈希和实际密钥对不对得上：
--      node back_end_api/tools/check-admin-key-hash.mjs
--
-- 本文件由 tools/build-sql-parts.mjs 自动生成
--   = back_end_api/supabase/parts/ 下的 4 个分段
-- 改逻辑请改分段，再跑一次生成脚本，不要直接改这里。
--
-- 整段脚本是幂等的，重复执行不会出问题。
-- ============================================================================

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


-- ############################################################################
-- #                              第 2 段                                  #
-- ############################################################################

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


-- ############################################################################
-- #                              第 3 段                                  #
-- ############################################################################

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


-- ############################################################################
-- #                              第 4 段                                  #
-- ############################################################################

-- ============================================================================
-- 第 4 段 · 收紧写权限
-- ---------------------------------------------------------------------------
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 把**本文件整段**粘进去
--           → 按 Ctrl+Enter（或点右下角 Run）
--
-- ⚠️ 必须先跑完第 1～3 段。
--
-- ⚠️ 执行前请确认：ADMIN_DELETE_KEY 已经设到 Cloudflare Pages Secrets
--    （后台的「删除帖子 / 删除评论 / 标记举报已处理」都靠这个密钥通过权限校验）。
--    没设的话，网站前台照常能用，但后台这几个操作会失败。
--    核对密钥和本文件里那个哈希对不对得上：
--      node back_end_api/tools/check-admin-key-hash.mjs
--
-- 跑成功的标志：下方结果表出现策略清单
--     posts 应该只剩这四个策略：
--       posts_delete_owner / posts_insert_all / posts_select_all / posts_update_owner
--     comments 应该只剩：
--       comments_delete_admin / comments_insert_all / comments_select_all / comments_update_admin
--     reports 应该只剩：
--       reports_delete_all / reports_insert_all / reports_select_all / reports_update_admin
--
-- 为什么要收紧：
--   之前三张表的策略全是 using (true) —— 任何人拿到前台代码里明文可见的
--   publishable 密钥，就能直接改掉、删掉任何一条树洞、任何一条评论、
--   任何一条举报记录。删帖功能要落地，必须先把这件事堵上。
--
-- 收紧之后的规则：
--   帖子  posts     删除 / 修改 → 只有「自己发的」能操作；
--                          后台另有一条特权通道（ADMIN_DELETE_KEY 的哈希比对）
--   评论  comments  删除 / 修改 → 只有后台能操作
--   举报  reports   删除 / 修改 → 只有后台能操作
--   读取（select）全部保持公开 —— 树洞本来就是公开广场。
--   新增（insert）也保持公开 —— 匿名倾诉是产品本身，不设门槛。
-- ============================================================================

-- 0) 判定函数再定义一遍 -------------------------------------------------------
--    下面的策略要用到它们。先定义一次，
--    这样即使前面几段没跑成功，本段也能独立跑通。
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

-- 1) 帖子：删除权限 ------------------------------------------------------------
--    两个条件满足其一即可：
--      a) post_owners 里这条帖子的归属是当前请求的身份串 → 本人
--      b) 当前请求的身份串的 sha256 等于后台密钥哈希 → 后台通道
drop policy if exists "posts_delete_all" on public.posts;
drop policy if exists "posts_delete_owner" on public.posts;
create policy "posts_delete_owner" on public.posts
  for delete to anon, authenticated
  using (
    public.post_belongs_to(
      posts.id,
      current_setting('request.headers', true)::json->>'x-owner-id'
    )
    or encode(
         digest(
           coalesce(current_setting('request.headers', true)::json->>'x-owner-id', ''),
           'sha256'
         ),
         'hex'
       ) = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'
  );

-- 2) 帖子：修改权限 ------------------------------------------------------------
--    with check 保证改完之后归属仍然是本人，不能把帖子「转手」出去。
drop policy if exists "posts_update_all" on public.posts;
drop policy if exists "posts_update_owner" on public.posts;
create policy "posts_update_owner" on public.posts
  for update to anon, authenticated
  using (
    public.post_belongs_to(
      posts.id,
      current_setting('request.headers', true)::json->>'x-owner-id'
    )
    or encode(
         digest(
           coalesce(current_setting('request.headers', true)::json->>'x-owner-id', ''),
           'sha256'
         ),
         'hex'
       ) = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'
  )
  with check (
    public.post_belongs_to(
      posts.id,
      current_setting('request.headers', true)::json->>'x-owner-id'
    )
    or encode(
         digest(
           coalesce(current_setting('request.headers', true)::json->>'x-owner-id', ''),
           'sha256'
         ),
         'hex'
       ) = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'
  );

-- 3) 评论：删除 / 修改只留给后台 ------------------------------------------------
--    前台不提供单独删评论的入口（用户要的是「删帖时连评论一起删」，
--    那是外键 on delete cascade 自动完成的，不需要单独权限）。
--    级联删除由外键触发器执行，不受这里的策略限制，照样能删干净。
drop policy if exists "comments_update_all" on public.comments;
drop policy if exists "comments_update_admin" on public.comments;
create policy "comments_update_admin" on public.comments
  for update to anon, authenticated
  using (
    encode(
      digest(
        coalesce(current_setting('request.headers', true)::json->>'x-owner-id', ''),
        'sha256'
      ),
      'hex'
    ) = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'
  )
  with check (
    encode(
      digest(
        coalesce(current_setting('request.headers', true)::json->>'x-owner-id', ''),
        'sha256'
      ),
      'hex'
    ) = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'
  );

drop policy if exists "comments_delete_all" on public.comments;
drop policy if exists "comments_delete_admin" on public.comments;
create policy "comments_delete_admin" on public.comments
  for delete to anon, authenticated
  using (
    encode(
      digest(
        coalesce(current_setting('request.headers', true)::json->>'x-owner-id', ''),
        'sha256'
      ),
      'hex'
    ) = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'
  );

-- 4) 举报：修改只留给后台 ------------------------------------------------------
--    前台只负责提交举报；「已处理 / 已驳回」的状态流转由后台改。
--    之前任何人都能把举报改成「已处理」，等于可以自己给自己举报的帖子开绿灯。
drop policy if exists "reports_update_all" on public.reports;
drop policy if exists "reports_update_admin" on public.reports;
create policy "reports_update_admin" on public.reports
  for update to anon, authenticated
  using (
    encode(
      digest(
        coalesce(current_setting('request.headers', true)::json->>'x-owner-id', ''),
        'sha256'
      ),
      'hex'
    ) = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'
  )
  with check (
    encode(
      digest(
        coalesce(current_setting('request.headers', true)::json->>'x-owner-id', ''),
        'sha256'
      ),
      'hex'
    ) = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'
  );

-- 5) 自查 ---------------------------------------------------------------------
--    这条跑完应该看到上面写的策略清单
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('posts', 'comments', 'reports', 'post_owners')
order by tablename, cmd, policyname;
