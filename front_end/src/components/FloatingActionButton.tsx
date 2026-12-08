import { Link } from 'react-router-dom'

/**
 * 右下角悬浮发帖按钮
 */
export function FloatingActionButton() {
  return (
    <Link
      to="/create"
      aria-label="发布树洞"
      className="fixed bottom-6 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-sage text-white shadow-glow transition-transform duration-200 active:scale-95"
    >
      <svg
        width="26"
        height="26"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
    </Link>
  )
}
