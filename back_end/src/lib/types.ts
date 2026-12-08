/** 后台数据类型 */

/** 管理员身份 */
export interface AdminUser {
  id: string
  name: string
  role: string
}

/** 统计总览 */
export interface Overview {
  totals: {
    posts: number
    comments: number
    reports: number
    openReports: number
  }
  trend: { date: string; posts: number; comments: number }[]
  generatedAt: string
}

/** 分页结果 */
export interface Paged<T> {
  items: T[]
  total: number
  page: number
  size: number
  hasMore: boolean
  /** 后端降级提示（例如 reports 表还没加 status 列） */
  degraded?: boolean
  notice?: string
}

/** 树洞 */
export interface AdminPost {
  id: string
  content: string
  imageUrl: string | null
  createdAt: string
  reportCount: number
}

/** 评论 */
export interface AdminComment {
  id: string
  postId: string
  content: string
  createdAt: string
  postExcerpt: string
}

/** 举报 */
export interface AdminReport {
  id: string
  postId: string
  reason: string
  createdAt: string
  status: 'open' | 'handled' | 'rejected'
  handledAt: string | null
  postExcerpt: string
}
