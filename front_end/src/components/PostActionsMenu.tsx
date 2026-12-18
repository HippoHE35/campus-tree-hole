import { useEffect, useRef, useState } from 'react'
import { Dialog } from '@/components/Dialog'
import { softDeletePost, updatePostContent } from '@/lib/postActions'

/**
 * 帖子操作菜单（内容右上角的「⋯」）
 * ------------------------------------------------------------------
 * 里面放两件事：
 *   编辑 —— 改自己的树洞正文
 *   删除 —— 删掉自己的树洞（软删除，7 天内本人可恢复）
 *
 * 菜单用 absolute 定位在按钮下方。
 * ⚠️ 不要改成 position: fixed：
 *   帖子卡片带 `animate-fade-up`，动画结束后 transform 仍然是
 *   matrix(1,0,0,1,0,0)（不是 none），而任何非 none 的 transform 都会给
 *   position: fixed 的后代建立新的包含块 —— 弹层会跑到别的地方去。
 *   absolute 定位不受 transform 影响，可以放心用。
 *
 * 确认弹层（编辑 / 删除）走统一的 Dialog 组件（portal + ESC + 焦点陷阱 + 背景锁定），
 * 同样挂在 body 上，避免同样的坑。
 */

interface PostActionsMenuProps {
  postId: string
  /** 当前正文，编辑时作为初始值 */
  content: string
  /**
   * 能不能改正文。
   * 归属「认领」来的帖子只能删不能改（认领这件事没法验证），
   * 这时候菜单里就不显示「编辑」。默认 true，兼容只关心删除的用法。
   */
  canEdit?: boolean
  /** 删除成功后回调 */
  onDeleted?: () => void
  /** 编辑成功后回调（把新正文交给父组件刷新） */
  onUpdated?: (content: string) => void
}

const MAX_CONTENT = 500

export function PostActionsMenu({
  postId,
  content,
  canEdit = true,
  onDeleted,
  onUpdated,
}: PostActionsMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [draft, setDraft] = useState(content)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const wrapRef = useRef<HTMLDivElement>(null)
  /** 「⋯」按钮：菜单项会被卸载，焦点得先落回这个按钮，弹层关闭后才有地方可还 */
  const triggerRef = useRef<HTMLButtonElement>(null)
  /** 编辑用的输入框：弹层打开时焦点直接落在它上面，可以马上改字 */
  const editorRef = useRef<HTMLTextAreaElement>(null)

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

  const openEditing = () => {
    setMenuOpen(false)
    setDraft(content)
    setError(null)
    // 菜单项马上要被卸载，焦点先交还给「⋯」按钮：
    // 弹层记住的「打开前的焦点」得是一个还留在页面上的元素，
    // 否则关闭弹层后焦点就无处可归了
    triggerRef.current?.focus()
    setEditing(true)
  }

  const openDeleting = () => {
    setMenuOpen(false)
    setError(null)
    triggerRef.current?.focus()
    setDeleting(true)
  }

  /** 保存修改 */
  const handleSave = async () => {
    const text = draft.trim()
    if (!text || busy) return

    setBusy(true)
    setError(null)

    try {
      // 改正文必须走 update_post 函数（数据库收走了匿名角色对 content 列的写权限），
      // 函数内部还会校验归属是否可信；本机档案的摘要也由它一并更新
      await updatePostContent(postId, text)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试')
      setBusy(false)
      return
    }

    setEditing(false)
    setBusy(false)

    onUpdated?.(text)
  }

  /** 执行删除 */
  const handleDelete = async () => {
    if (busy) return

    setBusy(true)
    setError(null)

    try {
      // 软删除：只是打个 deleted_at 标记，帖子从广场消失但数据还在，
      // 7 天内本人还能恢复；本机档案也由它一并清理
      await softDeletePost(postId)
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败，请重试')
      setBusy(false)
      return
    }

    setDeleting(false)
    setBusy(false)

    onDeleted?.()
  }

  return (
    <>
      <div ref={wrapRef} className="relative">
        <button
          ref={triggerRef}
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
            {canEdit ? (
              <button
                type="button"
                role="menuitem"
                onClick={openEditing}
                className="flex w-full items-center px-3.5 py-2 text-left text-[13px] text-ink-soft transition hover:bg-paper-soft"
              >
                编辑
              </button>
            ) : null}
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
      <Dialog
        open={editing}
        onClose={() => setEditing(false)}
        title="编辑这条树洞"
        overlayLabel="关闭编辑"
        initialFocusRef={editorRef}
        footer={
          <>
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
          </>
        }
      >
        <textarea
          ref={editorRef}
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
      </Dialog>

      {/* 删除确认弹层 */}
      <Dialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="删除这条树洞？"
        overlayLabel="关闭删除确认"
        footer={
          <>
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
