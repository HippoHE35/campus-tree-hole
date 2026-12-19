/**
 * 树洞的写操作
 * ------------------------------------------------------------------
 * 把「删除 / 恢复 / 改正文」这三件事的数据库调用集中在这里，
 * 组件只管调，不用各自去猜参数和错误文案。
 *
 * 为什么删除改成软删除：
 *   以前是物理删除（DELETE）。但这样一来，
 *   一旦「认领」机制被抢注利用 —— 别人认领了你的帖子然后删掉 ——
 *   你的内容就**永久消失**了，连找回的余地都没有。
 *
 *   改成软删除之后，删除只是打个 deleted_at 标记：
 *   帖子从广场消失，但数据还在，7 天内本人（或管理员）能恢复。
 *   抢注能造成的最坏后果，从「内容没了」降级成「暂时看不见」。
 *
 * 降级兜底：
 *   数据库还没跑升级脚本（没有 deleted_at 列 / 没有 update_post 函数）时，
 *   这几个函数会自动退回旧行为 —— 先保证「能删能改」这件最基本的事
 *   不受数据库升级进度影响。
 */
import { supabase } from '@/lib/supabaseClient'
import { forgetMyPost, rememberMyPost } from '@/lib/owner'

/**
 * 判断错误是不是「列 / 对象不存在」
 * ------------------------------------------------------------------
 * ⚠️ **必须同时看 code 和 message**，只看 message 会漏掉一整类错误：
 *
 *   PostgREST 对「这个列不存在」有两种报错，取决于请求怎么发的：
 *     · SELECT 里 select 一个不存在的列
 *       → {"code":"42703","message":"column posts.deleted_at does not exist"}
 *     · PATCH 的 body 里带一个不存在的列
 *       → {"code":"PGRST204","message":"Could not find the 'deleted_at' column of 'posts' in the schema cache"}
 *
 *   PGRST204 那条 message 里**既没有 "does not exist" 也没有 "PGRST204"**
 *   （PGRST204 是 code 字段的值，不在 message 里）。
 *   所以只拿 message 做正则匹配 → PATCH 的降级判断永远不成立 →
 *   「删除自己的树洞」点了没反应、帖子还在。
 *
 *   这个坑踩过一次，教训是：**PostgREST 的错误码在 code 字段里，
 *   拿 message 去匹配错误码是不行的。**
 */
function isMissing(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false
  const code = String(error.code || '')
  const message = String(error.message || '')
  if (code === '42703' || code === 'PGRST204' || code === '42P01') return true
  return /column .* does not exist|could not find the .* column|undefined_column/i.test(message)
}

/**
 * 判断错误是不是「PostgREST 里没有这个函数」
 * ------------------------------------------------------------------
 * 同理：函数不存在时是 PGRST202，
 * message 是 "Could not find the function public.update_post in the schema cache" ——
 * 这条 message 里带了 "could not find the function"，所以 message 匹配够用，
 * 但还是把 code 也列上，别再靠猜。
 */
function isFunctionMissing(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false
  const code = String(error.code || '')
  const message = String(error.message || '')
  if (code === 'PGRST202') return true
  return /could not find the function|does not exist/i.test(message)
}

/**
 * 从报错里挑一句能给人看的中文
 */
export function friendlyError(error: unknown, fallback = '操作失败，请重试'): string {
  const message = error instanceof Error ? error.message : String(error || '')
  const code = (error as { code?: string } | null)?.code || ''
  if (/row-level security|permission denied|42501/i.test(message)) {
    return '这条树洞不属于当前浏览器，操作被数据库拦下了'
  }
  if (/violates row-level security/i.test(message)) {
    return '这条树洞已被别人认领，操作被数据库拦下了'
  }
  if (/归属无法确认/i.test(message)) return '这条树洞的归属无法确认，不能修改正文'
  // 数据库还没升级：说清楚原因，别丢一句 Postgres 的原文给用户看
  if (code === 'PGRST204' || code === '42703' || /schema cache|does not exist/i.test(message)) {
    return '数据库还没升级完成，这个功能暂时用不了'
  }
  return message || fallback
}

/**
 * 删除一条树洞（软删除）
 * @returns {Promise<{ soft: boolean }>} soft=true 表示走的是软删除
 */
export async function softDeletePost(postId: string): Promise<{ soft: boolean }> {
  const { error } = await supabase
    .from('posts')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', postId)

  if (!error) {
    // 本机档案里也标记一下，免得「我的树洞」里还挂着一条已经删掉的
    forgetMyPost(postId)
    return { soft: true }
  }

  // 数据库还没升级（没有 deleted_at 列）→ 退回物理删除
  if (!isMissing(error)) throw new Error(friendlyError(error))

  const { error: hardError } = await supabase.from('posts').delete().eq('id', postId)
  if (hardError) throw new Error(friendlyError(hardError))
  forgetMyPost(postId)
  return { soft: false }
}

/**
 * 恢复一条被软删除的树洞
 */
export async function restorePost(postId: string): Promise<void> {
  const { error } = await supabase
    .from('posts')
    .update({ deleted_at: null })
    .eq('id', postId)

  if (error) {
    if (isMissing(error)) {
      throw new Error('数据库还没升级，暂时没法恢复（请先执行软删除升级脚本）')
    }
    throw new Error(friendlyError(error))
  }
}

/**
 * 修改树洞正文
 *
 * ⚠️ 现在改正文必须走 update_post 函数，不能直接 update content：
 *    数据库把匿名角色对 content 这一列的 UPDATE 权限收走了
 *    （列级权限），认领来的归属因此改不了别人的正文。
 *    函数内部会校验「归属必须是可信的」。
 */
export async function updatePostContent(postId: string, content: string): Promise<void> {
  const text = content.trim()
  if (!text) throw new Error('正文不能为空')

  const { error } = await supabase.rpc('update_post', {
    p_post_id: postId,
    p_content: text,
  })

  if (!error) {
    // 本机档案里存的正文摘要跟着更新
    // （「找回之前发过的」是按正文搜的，摘要过期了就搜不到了）
    rememberMyPost(postId, text)
    return
  }

  // 数据库还没升级（没有 update_post 函数）→ 退回直接更新
  if (!isFunctionMissing(error)) throw new Error(friendlyError(error))

  const { error: directError } = await supabase
    .from('posts')
    .update({ content: text })
    .eq('id', postId)

  if (directError) throw new Error(friendlyError(directError))
  rememberMyPost(postId, text)
}
