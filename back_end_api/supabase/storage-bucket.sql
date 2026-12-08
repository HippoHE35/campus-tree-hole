-- ============================================================================
-- 校园树洞 · Storage 图片桶
-- 可在 Supabase SQL Editor 中整段粘贴运行（幂等，可重复执行）
-- 作用：创建公开桶 images，前端上传配图后用 getPublicUrl 直接取可访问链接
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'images',
  'images',
  true,
  5242880, -- 5MB，与前端校验上限保持一致
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do update
set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
