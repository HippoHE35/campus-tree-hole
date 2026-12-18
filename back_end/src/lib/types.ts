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
  /**
   * 软删除时间
   * ------------------------------------------------------------------
   * 有值 = 这条树洞处于「已删除」状态（前台看不见，但后台能看、能恢复）。
   * 没值 = 正常在用。
   */
  deletedAt: string | null
}

/**
 * 管理员操作审计日志
 * ------------------------------------------------------------------
 * 后台每一次写操作（删帖、删评、改举报状态、恢复帖子）都会留一条记录。
 * 站点是公开的，管理员口令一旦泄露，没有日志就完全查不出痕迹。
 */
export interface AdminAudit {
  id: string
  /** 操作者标识（目前固定为 admin） */
  actor: string
  /** 动作标识，例如 post.delete / post.restore / report.update */
  action: string
  /** 目标类型：post / comment / report */
  targetType: string | null
  /** 目标 ID */
  targetId: string | null
  /** 附加信息（任意 JSON） */
  detail: Record<string, unknown>
  /** 发生时间 */
  createdAt: string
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
