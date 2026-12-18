import { useRef, useState } from 'react'
import { pathFromUrl, removeFromTmp, uploadToTmp } from '@/lib/storage'

interface ImageUploaderProps {
  /** 当前图片公开 URL */
  imageUrl: string | null
  /** 上传成功 / 移除图片时回调 */
  onChange: (url: string | null) => void
  /** 上传状态变化 */
  onUploadingChange?: (uploading: boolean) => void
  /** 错误提示 */
  onError?: (message: string) => void
}

/** 单张图片上限 5MB */
const MAX_SIZE = 5 * 1024 * 1024

/** 只允许常见图片格式 */
const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'

/**
 * 图片上传组件
 * ------------------------------------------------------------------
 * 文件先传到 Supabase Storage 的 images 桶的**暂存区**（tmp/ 目录），
 * 发布成功后再由发帖页转正到正式目录（p/）。
 *
 * 为什么要有暂存区：
 *   以前图片直接传到桶根目录，「移除图片」只清表单里的 URL，
 *   文件还留在桶里 —— 用户放弃发帖，桶里就多一张没人要的图。
 *   暂存区的文件在发布后会被转正并删掉，取消上传则当场删掉，
 *   正常流程里就不留孤儿了。
 *
 * 暂存区的地址从不出现在任何帖子里，所以「tmp 下的文件谁都能删」
 * 这条权限是安全的 —— 没人知道那些临时地址。
 */
export function ImageUploader({
  imageUrl,
  onChange,
  onUploadingChange,
  onError,
}: ImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  /** 处理选中的文件 */
  const handleFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onError?.('只能上传图片文件')
      return
    }
    if (file.size > MAX_SIZE) {
      onError?.('图片不能超过 5MB')
      return
    }

    setUploading(true)
    onUploadingChange?.(true)

    try {
      const { url } = await uploadToTmp(file)
      onChange(url)
    } catch (err) {
      const message = err instanceof Error ? err.message : '图片上传失败'
      onError?.(
        message.includes('bucket')
          ? '图片桶 images 不存在，请在 Supabase Storage 中新建一个公开桶 images'
          : message,
      )
    } finally {
      setUploading(false)
      onUploadingChange?.(false)
      // 清空 input，保证连续选同一张图也能触发 change
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  /**
   * 移除图片
   * ------------------------------------------------------------------
   * 不只是把表单里的地址清掉，还要把暂存区里那个文件真的删掉 ——
   * 否则用户点了「移除」，文件还留在桶里，正是孤儿文件的来源。
   */
  const handleRemove = async () => {
    const path = imageUrl ? pathFromUrl(imageUrl) : null
    onChange(null)
    if (path) {
      // 删不掉也不提示：可能已经删过，或者数据库还没升级（没有删除权限）
      await removeFromTmp(path)
    }
  }

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void handleFile(file)
        }}
      />

      {imageUrl ? (
        <div className="relative overflow-hidden rounded-2xl ring-1 ring-black/[0.06]">
          <img
            src={imageUrl}
            alt="已上传的配图"
            width={600}
            height={450}
            className="aspect-[4/3] w-full bg-paper-raise object-cover"
          />

          <button
            type="button"
            onClick={() => void handleRemove()}
            aria-label="移除图片"
            className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition active:scale-95"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-black/[0.1] bg-paper-card py-10 text-ink-faint transition active:bg-black/[0.02] disabled:opacity-60"
        >
          {uploading ? (
            <>
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-black/10 border-t-sage" />
              <span className="text-sm">正在上传图片…</span>
            </>
          ) : (
            <>
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="M21 15l-5-5L5 21" />
              </svg>
              <span className="text-sm">添加一张图片（可选）</span>
              <span className="text-xs text-ink-faint/70">支持 JPG / PNG / WebP，≤ 5MB</span>
            </>
          )}
        </button>
      )}
    </div>
  )
}
