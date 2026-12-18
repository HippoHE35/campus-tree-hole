/**
 * 后台接口客户端
 * ------------------------------------------------------------------
 * 后台不直连 Supabase，所有数据都经过 back_end_api：
 *   - 密钥留在服务端，浏览器里永远看不到
 *   - 删除等敏感操作必须携带服务端签发的 token
 */

/** 接口前缀：开发环境留空走 Vite 代理（/api → 4100 端口） */
const API_BASE = String(import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '')

/** 是否跑在本机（本地开发允许不配接口地址，走 Vite 代理） */
function isLocalhost(): boolean {
  if (typeof window === 'undefined') return true
  const host = window.location.hostname
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0'
}

/**
 * 接口地址是否可用
 * ------------------------------------------------------------------
 * 本地开发：VITE_API_BASE 留空即可，走 Vite 代理。
 * 线上部署：**必须**显式配置成接口层地址（Pages Functions 的 xxx.pages.dev）。
 *          如果留空，请求会打到 Pages 站点的 /api/...，
 *          被 SPA 回退规则接管后返回首页 HTML —— 表现为「一直转圈且不报错」。
 */
export const isApiConfigured = Boolean(API_BASE) || isLocalhost()

/** token 在本地存储中的键名 */
const TOKEN_KEY = 'shudong_admin_token'

/**
 * 令牌失效时广播的事件名
 * ------------------------------------------------------------------
 * 场景：服务端换了 JWT_SECRET（改口令、换密钥、重新部署），
 * 浏览器里那个旧 token 立刻失效，接口返回 401。
 * 这时如果只在页面上弹一个红框，用户会一头雾水；
 * 正确做法是清掉登录态并把用户送回登录页。
 */
export const UNAUTHORIZED_EVENT = 'shudong:unauthorized'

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

/**
 * 令牌已失效：清掉本地 token 并广播事件，让上层把用户送回登录页
 */
function handleUnauthorized() {
  setToken(null)
  try {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  } catch {
    /* 极端环境下没有 window，忽略 */
  }
}

/* -------------------------------- 底层请求 -------------------------------- */

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  /**
   * 允许返回 401 而不触发「登录失效」跳转。
   * 登录接口本身就靠 401 表示口令错误，那不是令牌过期。
   */
  allowUnauthorized?: boolean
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

  const contentType = response.headers.get('content-type') || ''
  const text = await response.text()

  let payload: { data?: T; error?: { code?: string; message?: string } } = {}
  let parseFailed = false

  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      parseFailed = true
    }
  }

  // 拿到 HTML 而不是 JSON，说明接口地址配错了（被 SPA 回退规则接管后返回了首页）
  // 这种情况必须明确报错，绝不能静默变成 undefined —— 那会让页面永远转圈
  if (parseFailed) {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      `接口返回的不是 JSON（Content-Type: ${contentType || '未知'}）。${apiBaseHint()}`,
    )
  }

  if (!response.ok) {
    const error = payload.error ?? {}
    const message = error.message ?? `请求失败（HTTP ${response.status}）`

    // 401 = 令牌无效或缺失：清掉登录态并回到登录页（登录接口除外）
    if (response.status === 401 && !options.allowUnauthorized) {
      handleUnauthorized()
    }

    throw new ApiError(response.status, error.code ?? 'UNKNOWN', `${message}。${apiBaseHint()}`)
  }

  return payload.data as T
}

/**
 * 接口地址相关的提示语
 */
function apiBaseHint(): string {
  return API_BASE
    ? '请确认 VITE_API_BASE 指向的接口层（Cloudflare Pages Functions）地址正确，且跨域设置允许本站点。'
    : '当前部署没有配置 VITE_API_BASE，请到 Cloudflare 的环境变量里填上接口层（Pages Functions）的地址。'
}

/* --------------------------------- 接口 ---------------------------------- */

export const api = {
  /** 管理员登录 */
  login: (password: string) =>
    request<{ token: string; expiresAt: string }>('/api/admin/login', {
      method: 'POST',
      body: { password },
      // 口令错误也是 401，但那不是「令牌失效」，不能跳登录页
      allowUnauthorized: true,
    }),

  /** 校验当前 token */
  me: () => request<{ id: string; name: string; role: string }>('/api/admin/me'),

  /** 数据看板总览 */
  overview: (days = 7) =>
    request<import('./types').Overview>(`/api/admin/overview?days=${days}`),

  /**
   * 树洞列表
   * ------------------------------------------------------------------
   * status: 'active'（默认，只看在用的）| 'deleted'（只看已删除的）| 'all'（全部）
   */
  posts: (page: number, size: number, keyword = '', status: 'active' | 'deleted' | 'all' = 'active') =>
    request<import('./types').Paged<import('./types').AdminPost>>(
      `/api/admin/posts?page=${page}&size=${size}&keyword=${encodeURIComponent(keyword)}&status=${status}`,
    ),

  /**
   * 删除树洞
   * ------------------------------------------------------------------
   * soft = false（默认）：物理删除，内容立即消失，评论与举报一并清除。
   * soft = true：只打「已删除」标记，前台看不见，但可以在后台恢复。
   */
  deletePost: (id: string, soft = false) =>
    request<{ id: string; deleted: boolean; soft: boolean }>(
      `/api/admin/posts/${id}${soft ? '?soft=1' : ''}`,
      { method: 'DELETE' },
    ),

  /** 恢复一条被软删除的树洞 */
  restorePost: (id: string) =>
    request<{ id: string; restored: boolean }>(`/api/admin/posts/${id}/restore`, { method: 'POST' }),

  /** 管理员操作审计日志（最新的在前） */
  audit: (page: number, size: number) =>
    request<import('./types').Paged<import('./types').AdminAudit>>(
      `/api/admin/audit?page=${page}&size=${size}`,
    ),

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

  /** 清掉「处理过的」举报记录（已处理 + 已驳回，待处理的保留） */
  clearProcessedReports: () =>
    request<{ removed: number }>('/api/admin/reports/clear-processed', { method: 'POST' }),
}
