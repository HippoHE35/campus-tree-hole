import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'

interface PageHeaderProps {
  /** 标题 */
  title: string
  /** 右侧插槽 */
  right?: ReactNode
  /** 自定义返回行为，默认 history.go(-1) */
  onBack?: () => void
}

/**
 * 二级页面通用顶栏（带返回按钮）
 */
export function PageHeader({ title, right, onBack }: PageHeaderProps) {
  const navigate = useNavigate()

  return (
    <header className="sticky top-0 z-20 border-b border-black/[0.05] bg-paper/85 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-md items-center gap-2 px-3">
        <button
          type="button"
          aria-label="返回"
          onClick={onBack ?? (() => navigate(-1))}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-soft transition active:bg-black/[0.05]"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>

        <h1 className="flex-1 truncate text-center text-[15px] font-medium text-ink">{title}</h1>

        <div className="flex min-w-9 justify-end">{right}</div>
      </div>
    </header>
  )
}
