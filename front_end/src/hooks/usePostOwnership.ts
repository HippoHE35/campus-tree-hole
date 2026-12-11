import { useEffect, useState } from 'react'
import { isLocallyMine } from '@/lib/owner'
import { supabase } from '@/lib/supabaseClient'

/**
 * 判断某条帖子是不是「本机这个浏览器发的」
 * ------------------------------------------------------------------
 * 正常路径：查数据库的 post_owners 表。
 *   - 查得到归属记录 → 是自己发的，界面显示编辑 / 删除入口
 *   - 查不到         → 别人的帖子，界面不显示
 *
 * 这里不需要把 owner_id 传进查询条件：
 *   post_owners 表的 RLS 策略已经限定「只能读到自己那条记录」，
 *   所以别人发的帖子根本不会出现在结果里。
 *
 * 降级路径：数据库还没升级（post_owners 表还不存在）时，
 *   查询会报「表不存在」，这时改用本机记录（localStorage）来判断，
 *   保证「自己发的帖子自己能管」这件事在升级完成前也成立。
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

      if (error) {
        // 归属表还没建 → 用本机记录兜底
        setIsMine(isLocallyMine(postId))
        return
      }

      setIsMine(Boolean(data))
    }

    void check()

    return () => {
      cancelled = true
    }
  }, [postId])

  return isMine
}
