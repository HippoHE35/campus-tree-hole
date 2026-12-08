import type { Comment, Post } from '@/types'

/**
 * 数据库行 → 前端对象
 * 只挑选需要的列，避免把整行塞进 state
 */
export function toPost(row: {
  id: string
  content: string
  image_url: string | null
  created_at: string
}): Post {
  return {
    id: row.id,
    content: row.content,
    imageUrl: row.image_url,
    createdAt: row.created_at,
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
