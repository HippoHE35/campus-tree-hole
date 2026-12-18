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
          /**
           * ⚠️ width / height / aspect-[4/3] 三件套是为了治 CLS（布局抖动）：
           *    没有占位高度的话，图片加载完之前容器高度是 0，
           *    加载完突然撑到 280px，页面整个往下跳一下。
           *    浏览器拿 width/height 推出宽高比，提前把空间留出来。
           *
           *    代价是图片按 4:3 裁切显示（原图比例可能被裁掉一点），
           *    对配图来说可以接受 —— 换来的是列表滚动不跳。
           */
          <img
            src={post.imageUrl}
            alt="帖子配图"
            width={600}
            height={450}
            loading="lazy"
            decoding="async"
            className="aspect-[4/3] w-full bg-paper-raise object-cover"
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
