import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { forgetMyPost, rememberMyPost } from '@/lib/owner'
import { supabase } from '@/lib/supabaseClient'

/**
 * 帖子操作菜单（内容右上角的「⋯」）
 * ------------------------------------------------------------------
 * 里面放两件事：
 *   编辑 —— 改自己的树洞正文
 *   删除 —— 删掉自己的树洞（连同下面所有评论一起消失）
 *
 * 菜单用 absolute 定位在按钮下方。
 * ⚠️ 不要改成 position: fixed：
 *   帖子卡片带 `animate-fade-up`，动画结束后 transform 仍然是
 *   matrix(1,0,0,1,0,0)（不是 none），而任何非 none 的 transform 都会给
 *   position: fixed 的后代建立新的包含块 —— 弹层会跑到别的地方去。
 *   absolute 定位不受 transform 影响，可以放心用。
 *
 * 确认弹层（编辑 / 删除）仍然走 portal 挂到 body，避免同样的坑。
 */

interface PostActionsMenuProps {
  postId: string
  /** 当前正文，编辑时作为初始值 */
  content: string
  /** 删除成功后回调 */
  onDeleted?: () => void
  /** 编辑成功后回调（把新正文交给父组件刷新） */
  onUpdated?: (content: string) => void
}

const MAX_CONTENT = 500

export function PostActionsMenu({ postId, content, onDeleted, onUpdated }: PostActionsMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [draft, setDraft] = useState(content)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const wrapRef = useRef<HTMLDivElement>(null)

  // 点菜单外面就收起
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  // 弹层打开时锁住背景滚动
  useEffect(() => {
    if (!editing && !deleting) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [editing, deleting])

  const openEditing = () => {
    setMenuOpen(false)
    setDraft(content)
    setError(null)
    setEditing(true)
  }

  const openDeleting = () => {
    setMenuOpen(false)
    setError(null)
    setDeleting(true)
  }

  /** 保存修改 */
  const handleSave = async () => {
    const text = draft.trim()
    if (!text || busy) return

    setBusy(true)
    setError(null)

    const { error: updateError } = await supabase
      .from('posts')
      .update({ content: text })
      .eq('id', postId)

    if (updateError) {
      setError(
        /row-level security|permission denied/i.test(updateError.message)
          ? '这条树洞不属于当前浏览器，没法修改'
          : updateError.message,
      )
      setBusy(false)
      return
    }

    setEditing(false)
    setBusy(false)

    // 正文改了，本机档案里存的摘要也跟着改
    // （「找回之前发过的」是按正文搜的，摘要过期了就搜不到了）
    rememberMyPost(postId, text)

    onUpdated?.(text)
  }

  /** 执行删除 */
  const handleDelete = async () => {
    if (busy) return

    setBusy(true)
    setError(null)

    const { error: deleteError } = await supabase.from('posts').delete().eq('id', postId)

    if (deleteError) {
      setError(
        /row-level security|permission denied/i.test(deleteError.message)
          ? '这条树洞不属于当前浏览器，没法删除'
          : deleteError.message,
      )
      setBusy(false)
      return
    }

    setDeleting(false)
    setBusy(false)

    // 帖子没了，本机档案里这条也要跟着去掉
    forgetMyPost(postId)

    onDeleted?.()
  }

  return (
    <>
      <div ref={wrapRef} className="relative">
        <button
          type="button"
          aria-label="更多操作"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          className="flex h-8 w-8 items-center justify-center rounded-full text-ink-faint transition active:bg-black/[0.05] active:text-sage-deep"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <circle cx="12" cy="5" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="12" cy="19" r="1.8" />
          </svg>
        </button>

        {menuOpen ? (
          <div
            className="absolute right-0 top-full z-30 mt-1 w-32 overflow-hidden rounded-xl bg-paper-card py-1 shadow-lift ring-1 ring-black/[0.06]"
            role="menu"
          >
            <button
              type="button"
              role="menuitem"
              onClick={openEditing}
              className="flex w-full items-center px-3.5 py-2 text-left text-[13px] text-ink-soft transition hover:bg-paper-soft"
            >
              编辑
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={openDeleting}
              className="flex w-full items-center px-3.5 py-2 text-left text-[13px] text-rose-600 transition hover:bg-rose-500/10"
            >
              删除
            </button>
          </div>
        ) : null}
      </div>

      {/* 编辑弹层 */}
      {editing
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-end"
              role="dialog"
              aria-modal="true"
            >
              <button
                type="button"
                aria-label="关闭编辑"
                onClick={() => setEditing(false)}
                className="absolute inset-0 bg-black/30"
              />

              <div className="relative w-full animate-fade-up rounded-t-3xl bg-paper-card px-5 pb-6 pt-5 shadow-lift">
                <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-black/10" />

                <h2 className="text-[15px] font-medium text-ink">编辑这条树洞</h2>

                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  rows={5}
                  maxLength={MAX_CONTENT}
                  className="mt-3 w-full resize-none rounded-xl bg-paper-soft/60 px-3.5 py-2.5 font-serif text-[15px] leading-7 text-ink outline-none ring-1 ring-black/[0.06] transition focus:ring-sage/40"
                />
                <span className="mt-1 block text-right text-[11px] text-ink-faint">
                  {draft.length} / {MAX_CONTENT}
                </span>

                {error ? (
                  <p className="mt-3 rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs leading-5 text-rose-600">
                    {error}
                  </p>
                ) : null}

                <div className="mt-4 flex gap-3">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="h-11 flex-1 rounded-2xl bg-paper-raise text-sm font-medium text-ink-soft transition active:scale-[0.98]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={!draft.trim() || busy}
                    className="h-11 flex-1 rounded-2xl bg-sage text-sm font-medium text-white transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint"
                  >
                    {busy ? '保存中' : '保存'}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {/* 删除确认弹层 */}
      {deleting
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-end"
              role="dialog"
              aria-modal="true"
            >
              <button
                type="button"
                aria-label="关闭删除确认"
                onClick={() => setDeleting(false)}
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
                    onClick={() => setDeleting(false)}
                    className="h-11 flex-1 rounded-2xl bg-paper-raise text-sm font-medium text-ink-soft transition active:scale-[0.98]"
                  >
                    再想想
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    disabled={busy}
                    className="h-11 flex-1 rounded-2xl bg-rose-500 text-sm font-medium text-white transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint"
                  >
                    {busy ? '删除中' : '确认删除'}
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
