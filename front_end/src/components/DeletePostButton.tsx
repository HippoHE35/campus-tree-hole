import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { forgetMyPost } from '@/lib/owner'
import { supabase } from '@/lib/supabaseClient'

/**
 * 删除自己的树洞
 * ------------------------------------------------------------------
 * 入口只在自己发的帖子上出现 —— 判断依据是数据库的 post_owners 表：
 * 查得到这条帖子的归属记录，说明它属于本机这个身份串。
 * 查不到就是别人的帖子，界面上根本不显示删除入口。
 *
 * 删除之后：
 *   帖子下面所有评论、相关举报、归属记录，由数据库的外键 on delete cascade
 *   自动级联清除，不需要逐条去删。
 *
 * ⚠️ 弹层必须用 portal 挂到 body 上：
 *   帖子卡片带 `animate-fade-up`，动画结束后 transform 仍然是
 *   matrix(1,0,0,1,0,0)（不是 none），而任何非 none 的 transform 都会给
 *   position: fixed 的后代建立新的包含块 —— 弹层就会以卡片而不是视口为参照，
 *   位置整个跑偏。挂到 body 就彻底避开了这个问题。
 */

interface DeletePostButtonProps {
  /** 要删的帖子 id */
  postId: string
  /** 删除成功后回调（一般是跳回广场或刷新列表） */
  onDeleted?: () => void
}

export function DeletePostButton({ postId, onDeleted }: DeletePostButtonProps) {
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 弹层打开时锁住背景滚动
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  /** 真正执行删除 */
  const handleDelete = async () => {
    if (submitting) return

    setSubmitting(true)
    setError(null)

    const { error: deleteError } = await supabase.from('posts').delete().eq('id', postId)

    if (deleteError) {
      setError(
        /row-level security|permission denied/i.test(deleteError.message)
          ? '这条树洞不属于当前浏览器，没法删除'
          : deleteError.message,
      )
      setSubmitting(false)
      return
    }

    setOpen(false)
    setSubmitting(false)

    // 帖子没了，本机档案里这条也要跟着去掉，
    // 否则「我的树洞」里会一直挂着一个已经不存在的内容
    forgetMyPost(postId)

    onDeleted?.()
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[11px] text-ink-faint underline decoration-ink-faint/40 underline-offset-2 transition hover:text-rose-500"
      >
        删除
      </button>

      {open
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-end"
              role="dialog"
              aria-modal="true"
            >
              <button
                type="button"
                aria-label="关闭删除确认"
                onClick={() => setOpen(false)}
                className="absolute inset-0 bg-black/30"
              />

              <div className="relative w-full animate-fade-up rounded-t-3xl bg-paper-card px-5 pb-6 pt-5 shadow-lift">
                <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-black/10" />

                <h2 className="text-[15px] font-medium text-ink">删除这条树洞？</h2>
                <p className="mt-1 text-xs leading-5 text-ink-faint">
                  删掉之后，这条树洞和它下面的所有评论都会一起消失，无法恢复。
                </p>

                {error ? (
                  <p className="mt-3 rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs leading-5 text-rose-600">
                    {error}
                  </p>
                ) : null}

                <div className="mt-4 flex gap-3">
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="h-11 flex-1 rounded-2xl bg-paper-raise text-sm font-medium text-ink-soft transition active:scale-[0.98]"
                  >
                    再想想
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    disabled={submitting}
                    className="h-11 flex-1 rounded-2xl bg-rose-500 text-sm font-medium text-white transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint"
                  >
                    {submitting ? '删除中' : '确认删除'}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
