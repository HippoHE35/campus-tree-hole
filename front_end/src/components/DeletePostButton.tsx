import { useRef, useState } from 'react'
import { Dialog } from '@/components/Dialog'
import { softDeletePost } from '@/lib/postActions'

/**
 * 删除自己的树洞
 * ------------------------------------------------------------------
 * 入口只在自己发的帖子上出现 —— 判断依据是数据库的 post_owners 表：
 * 查得到这条帖子的归属记录，说明它属于本机这个身份串。
 * 查不到就是别人的帖子，界面上根本不显示删除入口。
 *
 * 删除走的是软删除（打 deleted_at 标记）：
 *   帖子从广场消失，但数据还在，7 天内本人能恢复。
 *   数据库的写操作统一由 lib/postActions.ts 负责，
 *   组件只管调，不用各自去猜参数和错误文案。
 *
 * 弹层本身（portal、ESC 关闭、焦点陷阱、背景滚动锁定）统一由 Dialog 组件负责，
 * 这里只管内容和数据。见 components/Dialog.tsx。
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

  /** 触发按钮：弹层关闭后焦点要还回来 */
  const triggerRef = useRef<HTMLButtonElement>(null)
  /** 「再想想」按钮：初始焦点放在安全的一侧 —— 手快按了回车也不会直接删掉 */
  const cancelRef = useRef<HTMLButtonElement>(null)

  const close = () => setOpen(false)

  /** 真正执行删除 */
  const handleDelete = async () => {
    if (submitting) return

    setSubmitting(true)
    setError(null)

    try {
      // 软删除：打个 deleted_at 标记就行，帖子从广场消失但数据还在，
      // 7 天内本人还能在「我的树洞」里恢复；本机档案也由它一并清理
      await softDeletePost(postId)
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败，请重试')
      setSubmitting(false)
      return
    }

    setOpen(false)
    setSubmitting(false)

    onDeleted?.()
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          // Safari 点击按钮不会自动聚焦，先手动聚焦一下，
          // 这样弹层才记得住「打开前的焦点在哪」，关闭后也知道还给谁
          triggerRef.current?.focus()
          setOpen(true)
        }}
        className="text-[11px] text-ink-faint underline decoration-ink-faint/40 underline-offset-2 transition hover:text-rose-500"
      >
        删除
      </button>

      <Dialog
        open={open}
        onClose={close}
        title="删除这条树洞？"
        overlayLabel="关闭删除确认"
        initialFocusRef={cancelRef}
        footer={
          <>
            <button
              ref={cancelRef}
              type="button"
              onClick={close}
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
          </>
        }
      >
        <p className="mt-1 text-xs leading-5 text-ink-faint">
          删掉之后，这条树洞会从广场消失，它下面的评论也会一并隐藏。
          <br />
          这是软删除：内容还留在数据库里，<b className="font-medium text-ink-soft">7 天内</b>
          你可以在「我的树洞 → 最近删除」里恢复它。
        </p>

        {error ? (
          <p className="mt-3 rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs leading-5 text-rose-600">
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  )
}
