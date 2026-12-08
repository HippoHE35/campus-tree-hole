-- ============================================================================
-- 校园树洞 · 举报表增强
-- ------------------------------------------------------------------
-- 原始 reports 表只有 (id, post_id, reason, created_at)，
-- 后台要区分「待处理 / 已处理 / 已驳回」，这里补上状态字段。
--
-- 幂等脚本：可以重复执行，不会丢数据
-- ============================================================================

alter table public.reports
  add column if not exists status text not null default 'open';

alter table public.reports
  add column if not exists handled_at timestamptz;

alter table public.reports
  add column if not exists handled_by text;

-- 状态取值约束（先删旧约束再加，保证脚本可重复执行）
alter table public.reports drop constraint if exists reports_status_check;
alter table public.reports
  add constraint reports_status_check check (status in ('open', 'handled', 'rejected'));

-- 待处理举报的检索索引
create index if not exists reports_status_idx on public.reports (status);
