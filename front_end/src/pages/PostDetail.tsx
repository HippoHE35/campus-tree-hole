import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { CommentComposer } from '@/components/CommentComposer'
import { CommentItem } from '@/components/CommentItem'
import { DeletePostButton } from '@/components/DeletePostButton'
import { PageHeader } from '@/components/PageHeader'
import { PostActionsMenu } from '@/components/PostActionsMenu'
import { ReportButton } from '@/components/ReportButton'
import { ErrorState } from '@/components/States'
import { useComments } from '@/hooks/useComments'
import { usePostOwnership } from '@/hooks/usePostOwnership'
import { supabase } from '@/lib/supabaseClient'
import type { Post } from '@/types'
import { toPost } from '@/utils/mappers'
import { formatFullTime } from '@/utils/time'

/**
 * 帖子详情页
 * ------------------------------------------------------------------
 * 完整正文 + 评论区 + 底部固定评论输入框
 */
export default function PostDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const [post, setPost] = useState<Post | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)

  const { comments, loading: commentsLoading, reload } = useComments(id)

  /** 这条帖子是不是本机发的（决定要不要显示删除入口） */
  const isMine = usePostOwnership(id)

  /** 加载帖子详情 */
  const loadPost = useCallback(async () => {
    if (!id) return

    setLoading(true)
    setError(null)

    const { data, error: queryError } = await supabase
      .from('posts')
      .select('id, content, image_url, created_at')
      .eq('id', id)
      .maybeSingle()

    if (queryError) {
      setError(queryError.message)
    } else {
      setPost(data ? toPost(data) : null)
    }

    setLoading(false)
  }, [id])

  useEffect(() => {
    void loadPost()
  }, [loadPost])

  /** 发送评论 */
  const handleComment = async (content: string) => {
    if (!id) return

    setSendError(null)

    const { error: insertError } = await supabase
      .from('comments')
      .insert({ post_id: id, content })

    if (insertError) {
      setSendError(insertError.message)
      // 抛出去让输入框保留已输入的内容
      throw new Error(insertError.message)
    }

    await reload()
  }

  if (loading) {
    return (
      <div className="min-h-dvh">
        <PageHeader title="树洞" />
        <div className="mx-auto max-w-md space-y-3 px-4 pt-4">
          <div className="h-4 w-1/3 animate-pulse rounded-full bg-paper-raise" />
          <div className="h-4 w-full animate-pulse rounded-full bg-paper-raise" />
          <div className="h-4 w-4/5 animate-pulse rounded-full bg-paper-raise" />
          <div className="h-40 w-full animate-pulse rounded-2xl bg-paper-raise" />
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="min-h-dvh">
        <PageHeader title="树洞" />
        <ErrorState message={error} onRetry={() => void loadPost()} />
      </div>
    )
  }

  if (!post) {
    return (
      <div className="min-h-dvh">
        <PageHeader title="树洞" />
        <ErrorState message="这条树洞不见了，可能已被删除。" />
      </div>
    )
  }

  return (
    <div className="min-h-dvh pb-28">
      <PageHeader title="树洞" />

      <main className="mx-auto max-w-md px-4 pt-4">
        {/* 正文卡片 */}
        <article className="animate-fade-up rounded-2xl bg-paper-card p-5 shadow-card ring-1 ring-black/[0.04]">
          {/* 右上角操作菜单：编辑 / 删除（只有自己发的帖子才显示） */}
          {isMine ? (
            <div className="mb-1 flex justify-end">
              <PostActionsMenu
                postId={post.id}
                content={post.content}
                onDeleted={() => navigate('/', { replace: true })}
                onUpdated={(text) => setPost((p) => (p ? { ...p, content: text } : p))}
              />
            </div>
          ) : null}

          <p className="whitespace-pre-wrap break-words font-serif text-[16px] leading-8 text-ink/90">
            {post.content}
          </p>

          {post.imageUrl ? (
            <img
              src={post.imageUrl}
              alt="帖子配图"
              className="mt-4 w-full rounded-xl bg-paper-raise object-cover"
            />
          ) : null}

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-black/[0.05] pt-3">
            <p className="text-[11px] text-ink-faint">
              {formatFullTime(post.createdAt)} · 匿名
            </p>
            <div className="flex items-center gap-3">
              {/* 删除入口只在自己发的帖子上出现 */}
              {isMine ? (
                <DeletePostButton
                  postId={post.id}
                  onDeleted={() => navigate('/', { replace: true })}
                />
              ) : null}
              <ReportButton postId={post.id} />
            </div>
          </div>
        </article>

        {/* 评论区 */}
        <section className="mt-5">
          <h2 className="mb-1 px-1 text-[13px] font-medium text-ink-soft">
            评论
            {comments.length > 0 ? (
              <span className="ml-1 text-ink-faint">({comments.length})</span>
            ) : null}
          </h2>

          <div className="rounded-2xl bg-paper-card px-4 shadow-card ring-1 ring-black/[0.04]">
            {commentsLoading ? (
              <div className="space-y-3 py-4">
                <div className="h-3 w-2/5 animate-pulse rounded-full bg-paper-raise" />
                <div className="h-3 w-4/5 animate-pulse rounded-full bg-paper-raise" />
              </div>
            ) : comments.length === 0 ? (
              <p className="py-8 text-center text-sm text-ink-faint">
                还没有人回复，来做第一个接住 TA 的人吧
              </p>
            ) : (
              <ul>
                {comments.map((comment) => (
                  <CommentItem key={comment.id} comment={comment} />
                ))}
              </ul>
            )}
          </div>

          {sendError ? (
            <p className="mt-3 rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs leading-5 text-rose-600">
              {sendError}
            </p>
          ) : null}
        </section>
      </main>

      <CommentComposer onSubmit={handleComment} disabled={!post} />
    </div>
  )
}
