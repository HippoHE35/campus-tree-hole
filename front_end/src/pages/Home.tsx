import { useCallback } from 'react'
import { FloatingActionButton } from '@/components/FloatingActionButton'
import { PostCard } from '@/components/PostCard'
import { EmptyState, ErrorState, SkeletonGrid } from '@/components/States'
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll'
import { usePosts } from '@/hooks/usePosts'

/**
 * 首页 · 树洞广场
 * ------------------------------------------------------------------
 * 顶部标题 + 卡片式瀑布流 + 右下角悬浮发帖按钮
 */
export default function Home() {
  const { posts, loading, loadingMore, error, hasMore, loadMore, refresh } = usePosts()

  /** 滚动到底部自动加载下一页 */
  const handleIntersect = useCallback(() => {
    loadMore()
  }, [loadMore])

  const sentinelRef = useInfiniteScroll(handleIntersect, hasMore && !loading && !loadingMore)

  return (
    <div className="min-h-dvh pb-24">
      {/* 顶栏 */}
      <header className="sticky top-0 z-20 border-b border-black/[0.05] bg-paper/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-md items-center justify-between px-4 py-3.5">
          <div>
            <h1 className="font-serif text-[22px] font-semibold tracking-wide text-ink">校园树洞</h1>
            <p className="mt-0.5 text-[11px] text-ink-faint">说出心事，有人安静地接着</p>
          </div>

          <button
            type="button"
            onClick={refresh}
            aria-label="刷新"
            className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint transition active:bg-black/[0.05] active:text-sage-deep"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
          </button>
        </div>
      </header>

      {/* 瀑布流 */}
      <main className="mx-auto max-w-md px-3 pt-3">
        {loading ? (
          <SkeletonGrid />
        ) : error ? (
          <ErrorState message={error} onRetry={refresh} />
        ) : posts.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="columns-2 gap-3">
            {posts.map((post) => (
              <PostCard key={post.id} post={post} />
            ))}
          </div>
        )}

        {/* 触底哨兵 */}
        <div ref={sentinelRef} className="h-4" />

        {loadingMore ? (
          <div className="flex justify-center py-6">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-black/10 border-t-sage" />
          </div>
        ) : null}
      </main>

      <FloatingActionButton />
    </div>
  )
}
