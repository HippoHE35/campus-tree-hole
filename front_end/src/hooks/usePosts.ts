import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { toPost } from '@/utils/mappers'
import type { Post } from '@/types'

/** 每页条数 */
const PAGE_SIZE = 12

export interface UsePostsResult {
  /** 已加载的帖子列表 */
  posts: Post[]
  /** 首次加载中 */
  loading: boolean
  /** 加载更多中 */
  loadingMore: boolean
  /** 错误信息 */
  error: string | null
  /** 是否还有下一页 */
  hasMore: boolean
  /** 触底加载更多 */
  loadMore: () => void
  /** 下拉刷新 */
  refresh: () => void
}

/**
 * 帖子列表：按创建时间倒序分页加载
 */
export function usePosts(): UsePostsResult {
  const [posts, setPosts] = useState<Post[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(true)

  /** 当前已加载到第几页（0 起步） */
  const pageRef = useRef(0)

  /** 抓取指定页的数据 */
  const fetchPage = useCallback(async (page: number): Promise<Post[]> => {
    const from = page * PAGE_SIZE
    const to = from + PAGE_SIZE - 1

    const { data, error: queryError } = await supabase
      .from('posts')
      .select('id, content, image_url, created_at')
      .order('created_at', { ascending: false })
      .range(from, to)

    if (queryError) throw new Error(queryError.message)
    return (data ?? []).map(toPost)
  }, [])

  /**
   * 加载数据
   * @param reset true = 重新从头加载（刷新）；false = 追加下一页
   */
  const load = useCallback(
    async (reset: boolean) => {
      if (reset) {
        pageRef.current = 0
        setLoading(true)
      } else {
        setLoadingMore(true)
      }
      setError(null)

      try {
        const page = reset ? 0 : pageRef.current
        const rows = await fetchPage(page)

        setPosts((prev) => (reset ? rows : [...prev, ...rows]))
        pageRef.current = page + 1
        // 不足一页说明已经没有更多了
        setHasMore(rows.length === PAGE_SIZE)
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载失败，请稍后重试')
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [fetchPage],
  )

  // 首次进入页面
  useEffect(() => {
    void load(true)
  }, [load])

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return
    void load(false)
  }, [hasMore, load, loading, loadingMore])

  const refresh = useCallback(() => {
    void load(true)
  }, [load])

  return { posts, loading, loadingMore, error, hasMore, loadMore, refresh }
}
