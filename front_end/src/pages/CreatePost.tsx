import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ImageUploader } from '@/components/ImageUploader'
import { PageHeader } from '@/components/PageHeader'
import { supabase } from '@/lib/supabaseClient'

/** 正文最大字数 */
const MAX_CONTENT = 500

/**
 * 发帖页
 * ------------------------------------------------------------------
 * 文本框 + 图片上传（Supabase Storage 的 images 桶）+ 发布按钮
 */
export default function CreatePost() {
  const navigate = useNavigate()

  const [content, setContent] = useState('')
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async () => {
    const text = content.trim()

    if (!text) {
      setError('写点什么再发布吧')
      return
    }
    if (uploading) {
      setError('图片还在上传中，稍等一下')
      return
    }

    setSubmitting(true)
    setError(null)

    try {
      // 走 create_post 函数，而不是直接 insert posts 表。
      //
      // 因为「谁发的」要记在 post_owners 表里，两条 insert 必须在同一个事务里，
      // 否则中间失败就会留下「帖子发出去了但没人认领」的孤儿帖 —— 谁都删不掉。
      // 函数内部还会校验请求头里的身份串，不信任调用方传的参数。
      const { data: postId, error: insertError } = await supabase.rpc('create_post', {
        p_content: text,
        p_image_url: imageUrl,
      })

      if (insertError) throw new Error(insertError.message)
      if (!postId) throw new Error('发布失败，请重试')

      // 发布成功 → 跳到新帖子的详情页
      navigate(`/post/${postId}`, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : '发布失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  const canSubmit = content.trim().length > 0 && !submitting && !uploading

  return (
    <div className="min-h-dvh pb-32">
      <PageHeader
        title="写一条树洞"
        right={
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={!canSubmit}
            className="rounded-full bg-sage px-4 py-1.5 text-sm font-medium text-white transition active:scale-95 disabled:bg-black/[0.06] disabled:text-ink-faint"
          >
            {submitting ? '发布中' : '发布'}
          </button>
        }
      />

      <main className="mx-auto max-w-md space-y-4 px-4 pt-4">
        {/* 正文 */}
        <div className="rounded-2xl bg-paper-card p-4 shadow-card ring-1 ring-black/[0.04]">
          <textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            maxLength={MAX_CONTENT}
            rows={7}
            autoFocus
            placeholder={'今天有什么想说的？\n树洞里没有人认识你，说完就轻松了。'}
            className="w-full resize-none bg-transparent font-serif text-[15px] leading-7 text-ink outline-none placeholder:text-ink-faint/70"
          />

          <div className="mt-2 flex items-center justify-between border-t border-black/[0.05] pt-2.5 text-[11px]">
            <span className="text-ink-faint">匿名发布 · 所有人可见</span>
            <span className={content.length > MAX_CONTENT - 30 ? 'text-amber-600' : 'text-ink-faint'}>
              {content.length} / {MAX_CONTENT}
            </span>
          </div>
        </div>

        {/* 配图 */}
        <ImageUploader
          imageUrl={imageUrl}
          onChange={setImageUrl}
          onUploadingChange={setUploading}
          onError={setError}
        />

        {/* 错误提示 */}
        {error ? (
          <p className="animate-fade-up rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs leading-5 text-rose-600">
            {error}
          </p>
        ) : null}

        {/* 底部发布按钮 */}
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!canSubmit}
          className="w-full rounded-2xl bg-sage py-3.5 text-[15px] font-semibold text-white shadow-glow transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint disabled:shadow-none"
        >
          {submitting ? '发布中…' : '投递到树洞'}
        </button>
      </main>
    </div>
  )
}
