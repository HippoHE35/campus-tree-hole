import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { toComment } from '@/utils/mappers'
import type { Comment } from '@/types'

export interface UseCommentsResult {
  comments: Comment[]
  loading: boolean
  error: string | null
  /** 重新拉取评论列表 */
  reload: () => Promise<void>
}

/**
 * 某个帖子下的评论列表（按时间正序）
 */
export function useComments(postId: string | undefined): UseCommentsResult {
  const [comments, setComments] = useState<Comment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!postId) {
      setComments([])
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)

    try {
      const { data, error: queryError } = await supabase
        .from('comments')
        .select('id, post_id, content, created_at')
        .eq('post_id', postId)
        .order('created_at', { ascending: true })

      if (queryError) throw new Error(queryError.message)
      setComments((data ?? []).map(toComment))
    } catch (err) {
      setError(err instanceof Error ? err.message : '评论加载失败')
    } finally {
      setLoading(false)
    }
  }, [postId])

  useEffect(() => {
    void load()
  }, [load])

  return { comments, loading, error, reload: load }
}
