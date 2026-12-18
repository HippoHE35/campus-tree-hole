/**
 * 业务数据类型
 * ------------------------------------------------------------------
 * 数据库用 snake_case，前端统一用 camelCase，
 * 转换逻辑集中在 utils/mappers.ts，避免各处手写。
 */

/** 树洞帖子 */
export interface Post {
  id: string
  content: string
  imageUrl: string | null
  createdAt: string
  /** 软删除标记：不为 null 表示已删除（本人 7 天内可恢复） */
  deletedAt: string | null
}

/** 评论 */
export interface Comment {
  id: string
  postId: string
  content: string
  createdAt: string
}

/** 举报原因选项 */
export const REPORT_REASONS = [
  { value: 'spam', label: '垃圾广告' },
  { value: 'abuse', label: '辱骂攻击' },
  { value: 'privacy', label: '泄露隐私' },
  { value: 'sensitive', label: '敏感内容' },
  { value: 'other', label: '其他' },
] as const
