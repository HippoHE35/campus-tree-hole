import type { Comment, Post } from '@/types'

/**
 * 数据库行 → 前端对象
 * 只挑选需要的列，避免把整行塞进 state
 *
 * deleted_at 是软删除标记（null = 还在广场上）。
 * 老数据 / 老接口可能没有这个字段，所以用 `?? null` 兜住。
 */
export function toPost(row: {
  id: string
  content: string
  image_url: string | null
  created_at: string
  deleted_at?: string | null
}): Post {
  return {
    id: row.id,
    content: row.content,
    imageUrl: row.image_url,
    createdAt: row.created_at,
    deletedAt: row.deleted_at ?? null,
  }
}

export function toComment(row: {
  id: string
  post_id: string
  content: string
  created_at: string
}): Comment {
  return {
    id: row.id,
    postId: row.post_id,
    content: row.content,
    createdAt: row.created_at,
  }
}
