import { useEffect, useRef } from 'react'

/**
 * 触底加载：把返回的 ref 挂到哨兵元素上，滚动到底部自动触发
 *
 * @param onIntersect 进入视口时回调
 * @param enabled 是否启用（例如没有更多数据时关闭）
 */
export function useInfiniteScroll(onIntersect: () => void, enabled: boolean) {
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !enabled) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) onIntersect()
      },
      // 提前 200px 触发，滚动更顺
      { rootMargin: '200px' },
    )

    observer.observe(node)
    return () => observer.disconnect()
  }, [onIntersect, enabled])

  return sentinelRef
}
