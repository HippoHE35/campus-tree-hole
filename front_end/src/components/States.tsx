/**
 * 页面状态组件：空状态 / 错误状态 / 骨架屏
 */

/** 空状态 */
export function EmptyState({
  title = '树洞还很安静',
  hint = '来投递第一个心事吧',
}: {
  title?: string
  hint?: string
}) {
  return (
    <div className="animate-fade-up flex flex-col items-center justify-center gap-3 px-6 py-24 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-sage/10 text-2xl">
        🕳️
      </div>
      <p className="text-[15px] font-medium text-ink">{title}</p>
      <p className="text-sm text-ink-faint">{hint}</p>
    </div>
  )
}

/** 错误状态 */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="animate-fade-up flex flex-col items-center justify-center gap-3 px-6 py-20 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/10 text-xl">
        ⚠️
      </div>
      <p className="text-[15px] font-medium text-ink">没能打开树洞</p>
      <p className="max-w-xs text-sm leading-6 text-ink-faint">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 rounded-full bg-sage px-5 py-2 text-sm font-medium text-white transition active:scale-95"
        >
          重试
        </button>
      ) : null}
    </div>
  )
}

/** 列表骨架屏 */
export function SkeletonGrid() {
  return (
    <div className="columns-2 gap-3">
      {Array.from({ length: 6 }).map((_, index) => (
        <div
          key={index}
          className="mb-3 break-inside-avoid overflow-hidden rounded-2xl bg-paper-card p-3.5 shadow-card ring-1 ring-black/[0.04]"
        >
          <div className="h-3 w-1/3 animate-pulse rounded-full bg-paper-raise" />
          <div className="mt-3 space-y-2">
            <div className="h-3 w-full animate-pulse rounded-full bg-paper-raise" />
            <div className="h-3 w-4/5 animate-pulse rounded-full bg-paper-raise" />
          </div>
          {index % 3 === 0 ? (
            <div className="mt-3 h-24 w-full animate-pulse rounded-xl bg-paper-raise" />
          ) : null}
        </div>
      ))}
    </div>
  )
}
