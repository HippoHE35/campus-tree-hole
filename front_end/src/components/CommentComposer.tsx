import { useState } from 'react'

interface CommentComposerProps {
  /** 提交评论，抛错由调用方处理 */
  onSubmit: (content: string) => Promise<void>
  /** 是否禁用（例如帖子加载中） */
  disabled?: boolean
}

/**
 * 底部固定评论输入框
 */
export function CommentComposer({ onSubmit, disabled }: CommentComposerProps) {
  const [value, setValue] = useState('')
  const [sending, setSending] = useState(false)

  const handleSend = async () => {
    const text = value.trim()
    if (!text || sending || disabled) return

    setSending(true)
    try {
      await onSubmit(text)
      setValue('')
    } catch {
      // 失败时保留输入内容，错误提示由页面负责
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-black/[0.05] bg-paper/90 backdrop-blur-xl">
      <div className="mx-auto flex max-w-md items-end gap-2 px-3 py-3 pb-safe">
        <textarea
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            // 桌面端回车发送，手机端保留换行
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              window.matchMedia('(min-width: 768px)').matches
            ) {
              event.preventDefault()
              void handleSend()
            }
          }}
          rows={1}
          maxLength={300}
          placeholder="说点什么安慰 TA…"
          className="max-h-28 min-h-[42px] flex-1 resize-none rounded-2xl bg-paper-card px-4 py-2.5 text-sm leading-6 text-ink outline-none ring-1 ring-black/[0.07] transition placeholder:text-ink-faint/70 focus:ring-sage/40"
        />

        <button
          type="button"
          onClick={() => void handleSend()}
          disabled={!value.trim() || sending || disabled}
          className="flex h-[42px] shrink-0 items-center rounded-2xl bg-sage px-4 text-sm font-medium text-white transition active:scale-95 disabled:bg-black/[0.06] disabled:text-ink-faint"
        >
          {sending ? '发送中' : '发送'}
        </button>
      </div>
    </div>
  )
}
