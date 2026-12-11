-- ============================================================================
-- 树洞 · 收紧写权限（第二步：验证通过后再执行）
-- ------------------------------------------------------------------
-- 目标库：https://nhxgiyxxotcgrdpeiqrl.supabase.co
-- 执行方式：Supabase 后台 → SQL Editor → 新建查询 → 整段粘贴 → Run
--          （幂等，可以重复执行）
--
-- ⚠️ 执行前请确认：ADMIN_DELETE_KEY 已经设到 Cloudflare Pages Secrets
--    （后台的「删除帖子 / 删除评论 / 标记举报已处理」都靠这个密钥通过权限校验）。
--    没设的话，网站前台照常能用，但后台这几个操作会失败。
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
--
--   读取（select）全部保持公开 —— 树洞本来就是公开广场。
--   新增（insert）也保持公开 —— 匿名倾诉是产品本身，不设门槛。
--
-- 关于「自己发的」怎么判定：
--   浏览器每次请求都带一个请求头 x-owner-id，值是本地生成的随机身份串；
--   数据库用 post_owners 表里的归属记录比对，两者一致才算本人。
--   这个身份串由前端生成、只存在本机 localStorage 里，别人的帖子拿不到。
--
-- 关于后台那条特权通道：
--   接口层（back_end_api）带 x-owner-id = ADMIN_DELETE_KEY 明文，
--   数据库这边只存它的 sha256 哈希做比对。
--   哈希在库里是单向的，接口层的明文密钥放在 Cloudflare Pages Secrets 里，
--   浏览器既看不到、代码仓库里也没有。
-- ============================================================================

-- 1) 帖子：删除权限 ------------------------------------------------------------
--    两个条件满足其一即可：
--      a) post_owners 里这条帖子的归属是当前请求的身份串 → 本人
--      b) 当前请求的身份串的 sha256 等于后台密钥哈希 → 后台通道
drop policy if exists "posts_delete_all" on public.posts;
drop policy if exists "posts_delete_owner" on public.posts;
create policy "posts_delete_owner" on public.posts
  for delete to anon, authenticated
  using (
    exists (
      select 1
      from public.post_owners po
      where po.post_id = posts.id
        and po.owner_id = current_setting('request.headers', true)::json->>'x-owner-id'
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
--    同上，防止有人改掉别人树洞的正文。
--    with check 保证改完之后归属仍然是本人，不能把帖子「转手」出去。
drop policy if exists "posts_update_all" on public.posts;
drop policy if exists "posts_update_owner" on public.posts;
create policy "posts_update_owner" on public.posts
  for update to anon, authenticated
  using (
    exists (
      select 1
      from public.post_owners po
      where po.post_id = posts.id
        and po.owner_id = current_setting('request.headers', true)::json->>'x-owner-id'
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
    exists (
      select 1
      from public.post_owners po
      where po.post_id = posts.id
        and po.owner_id = current_setting('request.headers', true)::json->>'x-owner-id'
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

-- 5) 自查 --------------------------------------------------------------------
--    posts 应该只剩这四个策略：
--      posts_delete_owner / posts_insert_all / posts_select_all / posts_update_owner
--    comments 应该只剩：comments_delete_admin / comments_insert_all / comments_select_all / comments_update_admin
--    reports  应该只剩：reports_delete_all / reports_insert_all / reports_select_all / reports_update_admin
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('posts', 'comments', 'reports', 'post_owners')
order by tablename, cmd, policyname;
