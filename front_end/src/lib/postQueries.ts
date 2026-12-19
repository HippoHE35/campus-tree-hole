/**
 * 帖子查询（带老库降级）
 * ------------------------------------------------------------------
 * 为什么要有这个模块：
 *   第 6 段升级脚本给 posts 表加了 deleted_at 列、给 post_owners 表加了
 *   trusted 列。在脚本执行之前，这两个列**不存在**。
 *
 *   而 PostgREST 的 select 写错了列名是**整条查询直接失败**，
 *   不是「那个字段返回 null」。所以：
 *     PostDetail 选 deleted_at → 详情页整页报错
 *     MyPosts   选 deleted_at → 「我的树洞」整页报错
 *
 *   这两页是前台的**核心页面**，不能等数据库升级完才可用。
 *
 * 这里的做法：
 *   先按新字段查；报错且确认是「列不存在」时，换成老字段再查一次，
 *   并把 degraded 标记带回去，让调用方决定要不要提示用户。
 */
import { supabase } from '@/lib/supabaseClient'

/** 新库字段 */
export const POST_FIELDS = 'id, content, image_url, created_at, deleted_at'
/** 老库字段（没有 deleted_at） */
export const POST_FIELDS_LEGACY = 'id, content, image_url, created_at'

/** 数据库返回的一行帖子 */
export interface PostRow {
  id: string
  content: string
  image_url: string | null
  created_at: string
  deleted_at?: string | null
}

/**
 * 判断报错是不是「列不存在」
 * ------------------------------------------------------------------
 * PostgREST 对「列不存在」有两种报错，要一起认：
 *   · SELECT 里 select 一个不存在的列
 *     → {"code":"42703","message":"column posts.deleted_at does not exist"}
 *   · PATCH 的 body 里带一个不存在的列
 *     → {"code":"PGRST204","message":"Could not find the 'deleted_at' column of 'posts' in the schema cache"}
 *
 * PGRST204 那条的 message 里既没有 "does not exist" 也没有 "PGRST204"
 * （错误码在 code 字段里）。只看 message 会漏掉一整类错误。
 */
export function isMissingColumn(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false
  const code = String(error.code || '')
  const message = String(error.message || '')
  if (code === '42703' || code === 'PGRST204' || code === '42P01') return true
  return /column .* does not exist|could not find the .* column|undefined_column/i.test(message)
}

/** 查一条帖子（老库自动降级） */
export async function queryPostById(
  id: string,
): Promise<{ data: PostRow | null; error: { message: string } | null; degraded: boolean }> {
  const first = await supabase
    .from('posts')
    .select(POST_FIELDS)
    .eq('id', id)
    .maybeSingle()

  if (!first.error) return { data: first.data as PostRow | null, error: null, degraded: false }
  if (!isMissingColumn(first.error)) {
    return { data: null, error: { message: first.error.message }, degraded: false }
  }

  const second = await supabase
    .from('posts')
    .select(POST_FIELDS_LEGACY)
    .eq('id', id)
    .maybeSingle()

  return {
    data: second.data as PostRow | null,
    error: second.error ? { message: second.error.message } : null,
    degraded: true,
  }
}

/** 查一组帖子（老库自动降级） */
export async function queryPostsByIds(
  ids: string[],
): Promise<{ data: PostRow[] | null; error: { message: string } | null; degraded: boolean }> {
  const first = await supabase
    .from('posts')
    .select(POST_FIELDS)
    .in('id', ids)
    .order('created_at', { ascending: false })

  if (!first.error) return { data: (first.data ?? []) as PostRow[], error: null, degraded: false }
  if (!isMissingColumn(first.error)) {
    return { data: null, error: { message: first.error.message }, degraded: false }
  }

  const second = await supabase
    .from('posts')
    .select(POST_FIELDS_LEGACY)
    .in('id', ids)
    .order('created_at', { ascending: false })

  return {
    data: second.error ? null : ((second.data ?? []) as PostRow[]),
    error: second.error ? { message: second.error.message } : null,
    degraded: true,
  }
}

/**
 * 查归属记录（老库自动降级）
 * ------------------------------------------------------------------
 * post_owners.trusted 列是第 6 段才加的。
 * 老库上查不到 trusted 时，只查 post_id，
 * 「是不是自己的」照样能答对 —— 这一条比 trusted 更要紧。
 */
export async function queryOwnership(
  postId: string,
): Promise<{
  data: { post_id: string; trusted?: boolean } | null
  error: { message: string } | null
  degraded: boolean
}> {
  const first = await supabase
    .from('post_owners')
    .select('post_id, trusted')
    .eq('post_id', postId)
    .maybeSingle()

  if (!first.error) {
    return {
      data: first.data as { post_id: string; trusted?: boolean } | null,
      error: null,
      degraded: false,
    }
  }
  if (!isMissingColumn(first.error)) {
    return { data: null, error: { message: first.error.message }, degraded: false }
  }

  const second = await supabase
    .from('post_owners')
    .select('post_id')
    .eq('post_id', postId)
    .maybeSingle()

  return {
    data: second.error ? null : (second.data as { post_id: string } | null),
    error: second.error ? { message: second.error.message } : null,
    degraded: true,
  }
}
