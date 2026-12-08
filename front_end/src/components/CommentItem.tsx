import type { Comment } from '@/types'
import { formatRelativeTime } from '@/utils/time'

interface CommentItemProps {
  comment: Comment
}

/**
 * 单条评论
 */
export function CommentItem({ comment }: CommentItemProps) {
  return (
    <li className="flex gap-3 border-b border-black/[0.05] py-3.5 last:border-0">
      {/* 匿名头像：用首字占位 */}
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-harbor/15 text-xs font-medium text-harbor-deep">
        匿
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-ink-faint">{formatRelativeTime(comment.createdAt)}</p>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-ink/85">
          {comment.content}
        </p>
      </div>
    </li>
  )
}
