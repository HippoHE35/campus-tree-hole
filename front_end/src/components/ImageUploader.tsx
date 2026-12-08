import { useRef, useState } from 'react'
import { STORAGE_BUCKET, supabase } from '@/lib/supabaseClient'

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
 * 文件先传到 Supabase Storage 的 images 桶（public 桶），
 * 再用 getPublicUrl 拿到可直接访问的链接写进 posts.image_url。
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
      // 文件名加时间戳与随机串，避免重名覆盖
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(path, file, { cacheControl: '3600', upsert: false })

      if (uploadError) throw new Error(uploadError.message)

      const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(path)
      onChange(data.publicUrl)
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
          <img src={imageUrl} alt="已上传的配图" className="max-h-72 w-full bg-paper-raise object-cover" />

          <button
            type="button"
            onClick={() => onChange(null)}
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
