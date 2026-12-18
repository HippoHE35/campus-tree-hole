/**
 * HTTP 辅助层
 * ------------------------------------------------------------------
 * 统一响应格式，全站只有两种结构：
 *   成功：{ "data": ... }
 *   失败：{ "error": { "code": "XXX", "message": "中文提示" } }
 * 前端只需判断 `res.ok` 与 `body.error?.message`，不必在每个页面重复解析。
 */

/** 构造成功响应 */
export function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: init.status || 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...(init.headers || {}),
    },
  })
}

/** 构造失败响应 */
export function fail(status, code, message, extra = {}) {
  return json({ error: { code, message, ...extra } }, { status })
}

/**
 * 安全响应头
 * ------------------------------------------------------------------
 * 接口层只返回 JSON，本身不该渲染任何东西，
 * 所以策略可以收得很紧：
 *   default-src 'none' —— 浏览器不许拿这个响应去加载任何资源
 *   frame-ancestors 'none' —— 不许被任何页面套进 iframe（防点击劫持）
 *
 * 之前这些头一个都没有，浏览器只能按自己的默认值猜 ——
 * 比如 nosniff 缺失时，Content-Type 被猜错就可能触发 MIME 混淆。
 */
export function securityHeaders() {
  return {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'permissions-policy': 'geolocation=(), microphone=(), camera=(), interest-cohort=()',
    'content-security-policy':
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  }
}

/**
 * 计算 CORS 响应头
 * @param {Request} request
 * @param {import('./config.js').readConfig extends (...a:any)=>infer R ? R : any} config
 */
export function corsHeaders(request, config) {
  const origin = request.headers.get('origin') || ''
  const allowList = config.allowedOrigins
  const allowAll = allowList.includes('*')

  let allowOrigin = ''
  if (allowAll) {
    allowOrigin = origin || '*'
  } else if (origin && allowList.includes(origin)) {
    allowOrigin = origin
  }

  const headers = {
    ...securityHeaders(),
    'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type,authorization,x-anon-key,x-owner-id',
    'access-control-max-age': '86400',
    vary: 'Origin',
  }

  // ⚠️ 白名单模式下，**不在名单里的来源不给这个头**。
  //    之前写的是 `allowOrigin || '*'` ——
  //    白名单形同虚设：配了名单，非名单里的来源照样拿到 '*'，
  //    浏览器照样放行。等于白配。
  //    现在改成：不在名单 → 压根不给这个头 → 浏览器直接拦掉。
  if (allowOrigin) {
    headers['access-control-allow-origin'] = allowOrigin
  }

  // 只有明确配了来源白名单才允许带凭证，避免 '*' 与 credentials 冲突
  if (!allowAll && allowOrigin) {
    headers['access-control-allow-credentials'] = 'true'
  }
  return headers
}

/** 把 CORS 头合并进响应 */
export function withCors(response, cors) {
  const merged = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: { ...cors, ...Object.fromEntries(response.headers.entries()) },
  })
  return merged
}

/** 读取并解析 JSON 请求体 */
export async function readJson(request) {
  try {
    const text = await request.text()
    if (!text) return {}
    return JSON.parse(text)
  } catch {
    return {}
  }
}

/** URL 查询参数助手 */
export function queryNumber(url, key, fallback) {
  const raw = url.searchParams.get(key)
  if (raw === null || raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

export function queryString(url, key, fallback = '') {
  const raw = url.searchParams.get(key)
  return raw === null ? fallback : raw
}
