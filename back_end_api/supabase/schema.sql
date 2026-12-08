-- ============================================================================
-- 校园树洞 · 数据库初始化脚本
-- 可在 Supabase SQL Editor 中整段粘贴运行（幂等，可重复执行）
-- 目标库：https://nhxgiyxxotcgrdpeiqrl.supabase.co
-- ============================================================================

-- 1) 扩展 ---------------------------------------------------------------------
create extension if not exists pgcrypto;

-- 2) 表结构 -------------------------------------------------------------------
create table if not exists public.posts (
  id         uuid primary key default gen_random_uuid(),
  content    text not null check (char_length(btrim(content)) > 0),
  image_url  text,
  created_at timestamptz not null default now()
);

create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  content    text not null check (char_length(btrim(content)) > 0),
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  reason     text not null check (char_length(btrim(reason)) > 0),
  created_at timestamptz not null default now()
);

-- 3) 索引 ---------------------------------------------------------------------
create index if not exists posts_created_at_idx    on public.posts (created_at desc);
create index if not exists comments_post_id_idx    on public.comments (post_id);
create index if not exists comments_created_at_idx on public.comments (created_at desc);
create index if not exists reports_post_id_idx     on public.reports (post_id);
create index if not exists reports_created_at_idx  on public.reports (created_at desc);

-- 4) 开启 RLS -----------------------------------------------------------------
alter table public.posts    enable row level security;
alter table public.comments enable row level security;
alter table public.reports  enable row level security;

-- 5) 策略：全部放开给 anon / authenticated，后续再按角色收紧 ---------------------

-- posts：所有人可读、任何人可发、任何人可改、任何人可删
drop policy if exists "posts_select_all" on public.posts;
create policy "posts_select_all" on public.posts
  for select to anon, authenticated using (true);

drop policy if exists "posts_insert_all" on public.posts;
create policy "posts_insert_all" on public.posts
  for insert to anon, authenticated with check (true);

drop policy if exists "posts_update_all" on public.posts;
create policy "posts_update_all" on public.posts
  for update to anon, authenticated using (true) with check (true);

drop policy if exists "posts_delete_all" on public.posts;
create policy "posts_delete_all" on public.posts
  for delete to anon, authenticated using (true);

-- comments：同上
drop policy if exists "comments_select_all" on public.comments;
create policy "comments_select_all" on public.comments
  for select to anon, authenticated using (true);

drop policy if exists "comments_insert_all" on public.comments;
create policy "comments_insert_all" on public.comments
  for insert to anon, authenticated with check (true);

drop policy if exists "comments_update_all" on public.comments;
create policy "comments_update_all" on public.comments
  for update to anon, authenticated using (true) with check (true);

drop policy if exists "comments_delete_all" on public.comments;
create policy "comments_delete_all" on public.comments
  for delete to anon, authenticated using (true);

-- reports：同上
drop policy if exists "reports_select_all" on public.reports;
create policy "reports_select_all" on public.reports
  for select to anon, authenticated using (true);

drop policy if exists "reports_insert_all" on public.reports;
create policy "reports_insert_all" on public.reports
  for insert to anon, authenticated with check (true);

drop policy if exists "reports_update_all" on public.reports;
create policy "reports_update_all" on public.reports
  for update to anon, authenticated using (true) with check (true);

drop policy if exists "reports_delete_all" on public.reports;
create policy "reports_delete_all" on public.reports
  for delete to anon, authenticated using (true);

-- 6) 权限授予（保证 anon / authenticated 角色确实拿到表权限） ------------------
grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on public.posts    to anon, authenticated;
grant select, insert, update, delete on public.comments to anon, authenticated;
grant select, insert, update, delete on public.reports  to anon, authenticated;

grant usage, select on all sequences in schema public to anon, authenticated;
