import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'

/**
 * 判断某条帖子是不是「本机这个浏览器发的」
 * ------------------------------------------------------------------
 * 依据是数据库的 post_owners 表：
 *   - 查得到归属记录 → 是自己发的，界面显示删除入口
 *   - 查不到 → 别人的帖子，界面不显示
 *
 * 这里不需要把 owner_id 传进查询条件：
 *   post_owners 表的 RLS 策略已经限定「只能读到自己那条记录」，
 *   所以别人发的帖子根本不会出现在结果里。
 *
 * 数据库还没建 post_owners 表时（比如 SQL 还没执行），查询会报错，
 * 此时一律按「不是自己的」处理 —— 界面上不显示删除入口，
 * 但浏览、发帖、评论都不受影响，前台不会白屏。
 */
export function usePostOwnership(postId: string | undefined): boolean {
  const [isMine, setIsMine] = useState(false)

  useEffect(() => {
    if (!postId) {
      setIsMine(false)
      return
    }

    let cancelled = false

    const check = async () => {
      const { data, error } = await supabase
        .from('post_owners')
        .select('post_id')
        .eq('post_id', postId)
        .maybeSingle()

      if (cancelled) return
      setIsMine(!error && Boolean(data))
    }

    void check()

    return () => {
      cancelled = true
    }
  }, [postId])

  return isMine
}
