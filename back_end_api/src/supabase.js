/**
 * Supabase REST（PostgREST）极简客户端
 * ------------------------------------------------------------------
 * 为什么不用 @supabase/supabase-js：
 *   1) 接口层要能同时跑在 Node 与 Cloudflare Workers 上，零依赖最好维护；
 *   2) 后台只需要「查 / 增 / 删」三类操作，手写这几个请求更可控；
 *   3) 换成 service_role 只需要改一个 header，不用动业务代码。
 *
 * 官方文档：https://supabase.com/docs/reference/javascript/select
 */
export class SupabaseRest {
  /**
   * @param {string} baseUrl 项目地址，例如 https://xxxx.supabase.co
   * @param {string} apiKey  anon / publishable key 或 service_role key
   */
  constructor(baseUrl, apiKey) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '')
    this.apiKey = String(apiKey || '')
  }

  /** 基础请求头 */
  headers(extra = {}) {
    return {
      apikey: this.apiKey,
      Authorization: `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
      ...extra,
    }
  }

  /**
   * 发起请求
   * @param {string} table 表名
   * @param {Object} options
   * @param {string} [options.method='GET']
   * @param {Record<string,string>} [options.query] 查询参数
   * @param {unknown} [options.body] 请求体
   * @param {Record<string,string>} [options.headers]
   * @returns {Promise<{ data: any, error: { message: string, code?: string } | null, count: number | null }>}
   */
  async request(table, { method = 'GET', query = {}, body, headers = {} } = {}) {
    const url = new URL(`${this.baseUrl}/rest/v1/${table}`)

    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue
      url.searchParams.set(key, String(value))
    }

    const response = await fetch(url, {
      method,
      headers: this.headers({
        // 让 PostgREST 返回精确行数（配合 Content-Range 读总数）
        Prefer: 'count=exact',
        ...headers,
      }),
      body: body === undefined ? undefined : JSON.stringify(body),
    })

    const text = await response.text()
    let data = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    }

    if (!response.ok) {
      const message =
        (data && typeof data === 'object' && data.message) || `请求失败（HTTP ${response.status}）`
      return {
        data: null,
        error: { message, code: data?.code || String(response.status) },
        count: null,
      }
    }

    // 从 Content-Range 头解析总数：content-range: 0-9/123
    const range = response.headers.get('content-range') || ''
    const total = range.includes('/') ? Number(range.split('/')[1]) : null

    return { data, error: null, count: Number.isFinite(total) ? total : null }
  }

  /** 查询多行 */
  select(table, query) {
    return this.request(table, { method: 'GET', query })
  }

  /** 查询单行（不存在返回 null，不报错） */
  async selectOne(table, query) {
    const result = await this.request(table, {
      method: 'GET',
      query: { ...query, limit: 1 },
      headers: { Accept: 'application/vnd.pgrst.object+json' },
    })
    // PostgREST 对 0 行返回 406，用 data 为空表示「没有」
    if (result.error && result.error.code === 'PGRST116') return { data: null, error: null, count: 0 }
    return result
  }

  /** 插入一行或多行 */
  insert(table, rows) {
    return this.request(table, {
      method: 'POST',
      body: Array.isArray(rows) ? rows : [rows],
      headers: { Prefer: 'return=representation' },
    })
  }

  /** 按条件更新 */
  update(table, query, patch, headers = {}) {
    return this.request(table, {
      method: 'PATCH',
      query,
      body: patch,
      headers: { Prefer: 'return=representation', ...headers },
    })
  }

  /**
   * 按条件删除
   * @param {string} table 表名
   * @param {Record<string,string>} query 查询条件
   * @param {Record<string,string>} [headers] 额外请求头
   */
  delete(table, query, headers = {}) {
    return this.request(table, {
      method: 'DELETE',
      query,
      headers: { Prefer: 'return=representation', ...headers },
    })
  }
}
