import { Link } from 'react-router-dom'

/**
 * 404 页
 */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-paper px-8 text-center">
      <p className="font-serif text-6xl text-sage">404</p>
      <p className="text-sm text-ink-faint">这个洞口是空的，回广场看看吧</p>
      <Link
        to="/"
        className="rounded-full bg-sage px-6 py-2.5 text-sm font-medium text-white transition active:scale-95"
      >
        回到树洞
      </Link>
    </div>
  )
}
