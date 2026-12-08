import { Link } from 'react-router-dom'
import type { Post } from '@/types'
import { formatRelativeTime } from '@/utils/time'

interface PostCardProps {
  post: Post
}

/**
 * 树洞卡片：瀑布流中的单张卡片
 */
export function PostCard({ post }: PostCardProps) {
  return (
    <article className="mb-3 break-inside-avoid overflow-hidden rounded-2xl bg-paper-card shadow-card ring-1 ring-black/[0.04] transition-transform duration-200 active:scale-[0.98]">
      <Link to={`/post/${post.id}`} className="block">
        {post.imageUrl ? (
          <img
            src={post.imageUrl}
            alt="帖子配图"
            loading="lazy"
            decoding="async"
            className="max-h-[280px] w-full bg-paper-raise object-cover"
          />
        ) : null}

        <div className="p-3.5">
          <p className="whitespace-pre-wrap break-words font-serif text-[14px] leading-6 text-ink/90 line-clamp-7">
            {post.content}
          </p>

          <div className="mt-3 flex items-center justify-between text-[11px] text-ink-faint">
            <span>{formatRelativeTime(post.createdAt)}</span>
            <span className="text-sage-deep">去看看 →</span>
          </div>
        </div>
      </Link>
    </article>
  )
}
