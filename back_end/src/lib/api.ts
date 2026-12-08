/**
 * 后台接口客户端
 * ------------------------------------------------------------------
 * 后台不直连 Supabase，所有数据都经过 back_end_api：
 *   - 密钥留在服务端，浏览器里永远看不到
 *   - 删除等敏感操作必须携带服务端签发的 token
 */

/** 接口前缀：开发环境留空走 Vite 代理（/api → 4100 端口） */
const API_BASE = String(import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '')

/** token 在本地存储中的键名 */
const TOKEN_KEY = 'shudong_admin_token'

/** 接口错误 */
export class ApiError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

/* --------------------------------- 令牌 ---------------------------------- */

let token: string | null = null
try {
  token = localStorage.getItem(TOKEN_KEY)
} catch {
  token = null
}

export function getToken(): string | null {
  return token
}

export function setToken(next: string | null) {
  token = next
  try {
    if (next) localStorage.setItem(TOKEN_KEY, next)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* 隐私模式下 localStorage 不可用，忽略即可 */
  }
}

/* -------------------------------- 底层请求 -------------------------------- */

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
}

/**
 * 发起请求并解包 { data } / { error }
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })

  const text = await response.text()
  let payload: { data?: T; error?: { code?: string; message?: string } } = {}
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = {}
    }
  }

  if (!response.ok) {
    const error = payload.error ?? {}
    throw new ApiError(
      response.status,
      error.code ?? 'UNKNOWN',
      error.message ?? `请求失败（HTTP ${response.status}）`,
    )
  }

  return payload.data as T
}

/* --------------------------------- 接口 ---------------------------------- */

export const api = {
  /** 管理员登录 */
  login: (password: string) =>
    request<{ token: string; expiresAt: string }>('/api/admin/login', {
      method: 'POST',
      body: { password },
    }),

  /** 校验当前 token */
  me: () => request<{ id: string; name: string; role: string }>('/api/admin/me'),

  /** 数据看板总览 */
  overview: (days = 7) =>
    request<import('./types').Overview>(`/api/admin/overview?days=${days}`),

  /** 树洞列表 */
  posts: (page: number, size: number, keyword = '') =>
    request<import('./types').Paged<import('./types').AdminPost>>(
      `/api/admin/posts?page=${page}&size=${size}&keyword=${encodeURIComponent(keyword)}`,
    ),

  /** 删除树洞 */
  deletePost: (id: string) =>
    request<{ id: string; deleted: boolean }>(`/api/admin/posts/${id}`, { method: 'DELETE' }),

  /** 评论列表 */
  comments: (page: number, size: number, keyword = '') =>
    request<import('./types').Paged<import('./types').AdminComment>>(
      `/api/admin/comments?page=${page}&size=${size}&keyword=${encodeURIComponent(keyword)}`,
    ),

  /** 删除评论 */
  deleteComment: (id: string) =>
    request<{ id: string; deleted: boolean }>(`/api/admin/comments/${id}`, { method: 'DELETE' }),

  /** 举报列表 */
  reports: (page: number, size: number, status = 'all', keyword = '') =>
    request<import('./types').Paged<import('./types').AdminReport>>(
      `/api/admin/reports?page=${page}&size=${size}&status=${status}&keyword=${encodeURIComponent(keyword)}`,
    ),

  /** 更新举报状态 */
  updateReport: (
    id: string,
    payload: { status: 'open' | 'handled' | 'rejected'; removePost?: boolean },
  ) =>
    request<import('./types').AdminReport>(`/api/admin/reports/${id}`, {
      method: 'PATCH',
      body: payload,
    }),
}
