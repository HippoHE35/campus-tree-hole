import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ImageUploader } from '@/components/ImageUploader'
import { PageHeader } from '@/components/PageHeader'
import { OWNER_ID, rememberMyPost } from '@/lib/owner'
import { cleanSessionTmp, pathFromUrl, promoteToFinal } from '@/lib/storage'
import { supabase } from '@/lib/supabaseClient'

/** 正文最大字数 */
const MAX_CONTENT = 500

/**
 * 判断错误是不是「PostgREST 里没有这个函数」
 * ------------------------------------------------------------------
 * PostgREST 对不存在的函数会返回：
 *   {"code":"PGRST202","message":"Could not find the function public.create_post(...)"}
 *
 * ⚠️ PGRST202 是**错误码**，在 code 字段里，不在 message 里 ——
 *    只拿 message 去匹配错误码是不行的（同 lib/postActions.ts 里的教训）。
 * 只有这一种才允许降级到「直接插表」，其他错误都当作真故障抛出去。
 */
function isFunctionMissing(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false
  if (String(error.code || '') === 'PGRST202') return true
  return /could not find the function|PGRST202|does not exist/i.test(error.message || '')
}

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

  /** 这次上传有没有成功过（用来判断离开页面时要不要清理暂存文件） */
  const uploadedRef = useRef(false)
  /** 有没有发布成功（发布成功的图片会转正，不用清理） */
  const publishedRef = useRef(false)

  /**
   * 离开页面时清理暂存区
   * ------------------------------------------------------------------
   * 用户上传了图但没发布就走了 —— 那份文件留在桶里就是孤儿。
   * 这里在卸载时把本次会话暂存的文件清掉。
   */
  useEffect(() => {
    return () => {
      if (uploadedRef.current && !publishedRef.current) {
        void cleanSessionTmp()
      }
    }
  }, [])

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
      // 优先走 create_post 函数：一次事务写完帖子 + 归属，
      // 避免留下「帖子发出去了但没人认领、谁都删不掉」的孤儿帖。
      //
      // 函数内部校验请求头里的身份串，不信任调用方传的参数。
      const { data: postId, error: rpcError } = await supabase.rpc('create_post', {
        p_content: text,
        p_image_url: imageUrl,
      })

      if (!rpcError && postId) {
        // 记下这是本机发的（归属表的降级依据）
        // 连正文和发布时间一起记 —— 「找回之前发过的」要靠这些内容来搜
        rememberMyPost(postId, text)
        publishedRef.current = true

        // 把暂存区的图片转正到正式目录，再更新帖子里的图片地址
        await finalizeImage(postId)

        // 发布成功 → 跳到新帖子的详情页
        navigate(`/post/${postId}`, { replace: true })
        return
      }

      // 降级：数据库还没升级 create_post 函数时（函数不存在），
      // 直接插 posts 表，先保证「能发出去」这件最基本的事。
      //
      // 只在「函数不存在」这一种明确的错误上降级 ——
      // 其它错误（网络、权限、内容校验）直接抛出去，
      // 免得把真实故障伪装成成功。
      if (!isFunctionMissing(rpcError)) {
        throw new Error(rpcError?.message || '发布失败，请重试')
      }

      const { data: row, error: insertError } = await supabase
        .from('posts')
        .insert({ content: text, image_url: imageUrl })
        .select('id')
        .single()

      if (insertError) throw new Error(insertError.message)
      if (!row) throw new Error('发布失败，请重试')

      // 归属表如果已经建好了就顺手补一条（还没建好就忽略这个错误）。
      // 少了这条记录，这篇帖子暂时没人能删，等数据库升级后新发的就有归属了。
      await supabase
        .from('post_owners')
        .insert({ post_id: row.id, owner_id: OWNER_ID })
        .then(undefined, () => undefined)

      // 记下这是本机发的 —— 归属表还没建时，靠这个判断「这条是不是我的」
      // 同样把正文记进去，「找回之前发过的」才能按内容搜到它
      rememberMyPost(row.id, text)
      publishedRef.current = true

      await finalizeImage(row.id)

      navigate(`/post/${row.id}`, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : '发布失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  /**
   * 把暂存区的图片转正
   * ------------------------------------------------------------------
   * 转正 = 复制到 p/<帖子id>/ 目录，然后删掉暂存区那份。
   * 转正失败不影响发帖 —— 图先按暂存地址挂着，
   * 总比发不出去强。
   */
  const finalizeImage = async (postId: string) => {
    if (!imageUrl) return
    const tmpPath = pathFromUrl(imageUrl)
    if (!tmpPath) return

    try {
      const finalUrl = await promoteToFinal(tmpPath, postId)
      await supabase.from('posts').update({ image_url: finalUrl }).eq('id', postId)
    } catch (err) {
      console.warn('[树洞] 图片转正失败，先用暂存地址：', err)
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
          onChange={(url) => {
            setImageUrl(url)
            if (url) uploadedRef.current = true
          }}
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
