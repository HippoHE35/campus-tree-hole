import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '@/lib/supabaseClient'
import { REPORT_REASONS } from '@/types'

/**
 * 举报入口（帖子详情页）
 * ------------------------------------------------------------------
 * 树洞是匿名的，所以举报是用户唯一能表达「这条不该出现在这里」的出口。
 * 没有这个入口，后台的「举报处理」就永远只能处理种子数据 —— 业务是断的。
 *
 * 为什么前台直连 Supabase 写入（而不是走后端接口）：
 *   和发帖、评论保持一致 —— 前台的所有写操作都直连数据库，
 *   权限由数据库的 RLS 策略兜底（reports 表允许 anon 插入）。
 *   接口层那边也留了 POST /api/admin/reports，是给后台内部补录用的。
 *
 * 理由的存储格式与后台列表保持一致：「标签：补充说明」，
 * 没有补充说明时只存标签，和库里已有的种子数据一个格式。
 */

/** 本地记录「我已经举报过哪些帖子」，避免同一条重复提交 */
const REPORTED_KEY = 'shudong_reported_posts'

/** 补充说明的字数上限 */
const DETAIL_MAX = 100

/** 读取本地已举报列表 */
function loadReported(): string[] {
  try {
    const raw = localStorage.getItem(REPORTED_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : []
  } catch {
    return []
  }
}

/** 记下这条已经举报过 */
function markReported(postId: string) {
  try {
    const list = loadReported()
    if (!list.includes(postId)) {
      localStorage.setItem(REPORTED_KEY, JSON.stringify([...list, postId]))
    }
  } catch {
    /* 隐私模式下 localStorage 可能不可用，忽略即可 */
  }
}

interface ReportButtonProps {
  /** 被举报的帖子 id */
  postId: string
}

/**
 * 举报按钮 + 举报面板
 */
export function ReportButton({ postId }: ReportButtonProps) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [detail, setDetail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 切换帖子时重置面板状态
  useEffect(() => {
    setOpen(false)
    setReason('')
    setDetail('')
    setError(null)
    setDone(loadReported().includes(postId))
  }, [postId])

  // 面板打开时锁住背景滚动
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  /** 提交举报 */
  const handleSubmit = async () => {
    if (!reason || submitting) return

    setSubmitting(true)
    setError(null)

    const label = REPORT_REASONS.find((item) => item.value === reason)?.label ?? '其他'
    const text = detail.trim() ? `${label}：${detail.trim()}` : label

    const { error: insertError } = await supabase
      .from('reports')
      .insert({ post_id: postId, reason: text })

    if (insertError) {
      setError(insertError.message)
    } else {
      markReported(postId)
      setDone(true)
      setOpen(false)
      setReason('')
      setDetail('')
    }

    setSubmitting(false)
  }

  return (
    <>
      {/* 触发入口：放在帖子卡片底部右侧，和时间同一行 */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={done}
        className="text-[11px] text-ink-faint underline decoration-ink-faint/40 underline-offset-2 transition hover:text-ink-soft disabled:no-underline disabled:opacity-70"
      >
        {done ? '已举报' : '举报'}
      </button>

      {done && !open ? (
        <span className="ml-2 text-[11px] text-sage-deep">已收到，感谢反馈</span>
      ) : null}

      {/* 举报面板：手机端从底部弹出
        *
        * ⚠️ 必须用 portal 挂到 body 上，不能就地渲染：
        *    帖子卡片带 `animate-fade-up`，动画结束后 transform 仍然是
        *    matrix(1,0,0,1,0,0)（不是 none），而任何非 none 的 transform
        *    都会给 position: fixed 的后代建立新的包含块 ——
        *    面板的「fixed」就会以卡片而不是视口为参照，
        *    结果 500 多高的面板从卡片位置往上溢出、压住正文。
        *    挂到 body 就彻底避开了这个问题。
        */}
      {open
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-end"
              role="dialog"
              aria-modal="true"
            >
              <button
                type="button"
                aria-label="关闭举报面板"
                onClick={() => setOpen(false)}
                className="absolute inset-0 bg-black/30"
              />

              <div className="relative w-full animate-fade-up rounded-t-3xl bg-paper-card px-5 pb-6 pt-5 shadow-lift">
                {/* 顶部小横条 */}
                <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-black/10" />

                <h2 className="text-[15px] font-medium text-ink">举报这条树洞</h2>
                <p className="mt-1 text-xs leading-5 text-ink-faint">
                  管理员会尽快核实。恶意举报可能导致你的举报功能被停用。
                </p>

                {/* 理由选项 */}
                <div className="mt-4 space-y-2">
                  {REPORT_REASONS.map((item) => {
                    const active = reason === item.value
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setReason(item.value)}
                        className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm ring-1 transition ${
                          active
                            ? 'bg-sage/10 text-ink ring-sage/45'
                            : 'bg-paper-soft/60 text-ink-soft ring-black/[0.05] hover:bg-paper-soft'
                        }`}
                      >
                        {item.label}
                        {active ? <span className="text-sage-deep">✓</span> : null}
                      </button>
                    )
                  })}
                </div>

                {/* 补充说明 */}
                <label className="mt-4 block">
                  <span className="text-xs text-ink-soft">补充说明（选填）</span>
                  <textarea
                    value={detail}
                    onChange={(event) => setDetail(event.currentTarget.value)}
                    rows={2}
                    maxLength={DETAIL_MAX}
                    placeholder="简单描述一下，比如「正文里夹带了外部链接」"
                    className="mt-1.5 w-full resize-none rounded-xl bg-paper-soft/60 px-3.5 py-2.5 text-sm leading-6 text-ink outline-none ring-1 ring-black/[0.06] transition placeholder:text-ink-faint/70 focus:ring-sage/40"
                  />
                  <span className="mt-1 block text-right text-[11px] text-ink-faint">
                    {detail.length} / {DETAIL_MAX}
                  </span>
                </label>

                {error ? (
                  <p className="mt-3 rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs leading-5 text-rose-600">
                    {error}
                  </p>
                ) : null}

                {/* 操作 */}
                <div className="mt-4 flex gap-3">
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="h-11 flex-1 rounded-2xl bg-paper-raise text-sm font-medium text-ink-soft transition active:scale-[0.98]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSubmit()}
                    disabled={!reason || submitting}
                    className="h-11 flex-1 rounded-2xl bg-sage text-sm font-medium text-white transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint"
                  >
                    {submitting ? '提交中' : '提交举报'}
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
