/**
 * 图片暂存与转正
 * ------------------------------------------------------------------
 * 背景：之前图片直接传到桶根目录，用「移除图片」只清表单里的 URL，
 * 文件还留在桶里 —— 用户放弃了发帖，桶里就多一张没人要的图。
 * 时间一长，桶里全是这种孤儿文件（实测已经攒了 3 个）。
 *
 * 现在的流程：
 *   1) 上传 → 先存到 tmp/<会话随机串>/<文件名>
 *      · tmp 目录里的 URL 从来不会出现在任何帖子里，
 *        所以「任何人都能删 tmp 下的文件」这条权限是安全的 ——
 *        没人知道那些临时地址。
 *   2) 发布成功 → 把文件转存到 p/<帖子id>/<文件名>，删掉 tmp 那份，
 *      帖子里存的是转正后的地址。
 *   3) 移除图片 / 放弃发帖 → 直接删掉 tmp 那份，不留孤儿。
 *
 * ⚠️ 还有一个漏网场景：用户上传完直接关了标签页。
 *    那份 tmp 文件会一直留着。
 *    彻底解决要靠定时清理（见 tools/cleanup-storage-orphans.mjs），
 *    本文件只保证「正常流程里不留孤儿」。
 */
import { STORAGE_BUCKET, supabase } from '@/lib/supabaseClient'

/** 暂存目录名 */
export const TMP_PREFIX = 'tmp'

/** 正式目录名 */
export const FINAL_PREFIX = 'p'

/**
 * 本次上传会话的随机标识
 * ------------------------------------------------------------------
 * 每次打开发帖页生成一个，放进 localStorage，
 * 同一台设备上的多次上传共用一个 —— 这样 abandon 时能一次清干净。
 */
const SESSION_KEY = 'shudong_upload_session'

function randomSession(): string {
  const bytes = new Uint8Array(8)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 取（没有就生成）本次上传会话的标识 */
export function getUploadSession(): string {
  try {
    const stored = localStorage.getItem(SESSION_KEY)
    if (stored && stored.length >= 8) return stored
    const fresh = randomSession()
    localStorage.setItem(SESSION_KEY, fresh)
    return fresh
  } catch {
    return randomSession()
  }
}

/** 从一个公开 URL 里反推出它在桶里的路径 */
export function pathFromUrl(url: string): string | null {
  try {
    const marker = '/storage/v1/object/public/'
    const index = url.indexOf(marker)
    if (index === -1) return null
    const rest = url.slice(index + marker.length)
    const slash = rest.indexOf('/')
    if (slash === -1) return null
    const bucket = rest.slice(0, slash)
    if (bucket !== STORAGE_BUCKET) return null
    return decodeURIComponent(rest.slice(slash + 1))
  } catch {
    return null
  }
}

/** 公开访问地址 */
export function publicUrl(path: string): string {
  return supabase.storage.from(STORAGE_BUCKET).getPublicUrl(path).data.publicUrl
}

/**
 * 上传一张图到暂存区
 * @returns {Promise<{ path: string, url: string }>}
 */
export async function uploadToTmp(file: File): Promise<{ path: string; url: string }> {
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
  const name = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
  const path = `${TMP_PREFIX}/${getUploadSession()}/${name}`

  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(path, file, { cacheControl: '3600', upsert: false })

  if (error) throw new Error(error.message)
  return { path, url: publicUrl(path) }
}

/**
 * 把暂存区的文件转正到正式目录
 * @param tmpPath 暂存路径
 * @param postId 帖子 id
 * @returns {Promise<string>} 转正后的公开地址
 */
export async function promoteToFinal(tmpPath: string, postId: string): Promise<string> {
  const name = tmpPath.split('/').pop() || 'image.jpg'
  const finalPath = `${FINAL_PREFIX}/${postId}/${name}`

  // 下载 → 重新上传到正式目录
  const { data: blob, error: downloadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .download(tmpPath)

  if (downloadError || !blob) {
    throw new Error(downloadError?.message || '图片转存失败')
  }

  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(finalPath, blob, { cacheControl: '31536000', upsert: false })

  if (uploadError) throw new Error(uploadError.message)

  // 暂存那份删掉（失败了也不影响主流程 —— 顶多留一张孤儿）
  await removeFromTmp(tmpPath)

  return publicUrl(finalPath)
}

/**
 * 删掉暂存区的一个文件
 * 删不掉不算失败 —— 可能已经删过了，或者数据库还没升级（没有删除权限）
 */
export async function removeFromTmp(path: string): Promise<boolean> {
  try {
    const { error } = await supabase.storage.from(STORAGE_BUCKET).remove([path])
    return !error
  } catch {
    return false
  }
}

/**
 * 清掉本次上传会话留在暂存区的所有文件
 * 用户放弃发帖时调用
 */
export async function cleanSessionTmp(): Promise<number> {
  const prefix = `${TMP_PREFIX}/${getUploadSession()}/`
  try {
    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .list(prefix, { limit: 100 })
    if (error || !data?.length) return 0

    const paths = data.map((item) => `${prefix}${item.name}`)
    const { error: removeError } = await supabase.storage.from(STORAGE_BUCKET).remove(paths)
    if (removeError) return 0
    return paths.length
  } catch {
    return 0
  }
}
