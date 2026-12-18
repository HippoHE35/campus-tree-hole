/**
 * 接口层主处理器
 * ------------------------------------------------------------------
 * 与运行时无关：把一个 Web 标准 Request 交给它，返回 Web 标准 Response。
 * 因此同一份代码可以直接部署到 Cloudflare Workers（export default { fetch }），
 * 本地则由 server.js 用 node:http 包装。
 */
import { readConfig, isUsingDefaultSecret, isUsingDefaultAdminPassword } from './config.js'
import { createRouter } from './router.js'
import { createStore } from './store.js'
import { registerPublicRoutes } from './routes/public.js'
import { registerAdminRoutes } from './routes/admin.js'
import { json, fail, corsHeaders, withCors } from './http.js'
import { verifyToken, extractBearer } from './auth.js'
import { createRateLimiter, ruleFor } from './ratelimit.js'

/**
 * 创建处理函数
 * @param {Record<string, unknown>} env 环境变量（Node 传 process.env，Workers 传 bindings）
 */
export function createHandler(env = {}) {
  const config = readConfig(env)
  const router = createRouter()
  const store = createStore(config)
  const limiter = createRateLimiter({ enabled: config.rateLimitEnabled })

  registerPublicRoutes(router, config)
  registerAdminRoutes(router, config)

  // 安全自检：默认密钥 / 默认口令在线上等于把大门敞开
  if (isUsingDefaultSecret(config)) {
    console.warn(
      '[back_end_api] ⚠️ JWT_SECRET 还是开发默认值 —— 线上任何人都能伪造管理员令牌。请立即更换。',
    )
  }
  if (isUsingDefaultAdminPassword(config)) {
    console.warn(
      '[back_end_api] ⚠️ 管理员口令还是开发默认值 admin123456 —— ' +
        '任何拿到源码的人都能登录后台。请用 node tools/gen-password-hash.mjs 生成随机口令并设置 ADMIN_PASSWORD_HASH。',
    )
  }

  /**
   * 处理一次请求
   * @param {Request} request
   * @returns {Promise<Response>}
   */
  return async function handle(request) {
    const cors = corsHeaders(request, config)

    // 预检请求直接放行
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors })
    }

    try {
      const url = new URL(request.url)

      // 限流：在碰业务之前先拦掉
      //
      // 放在最前面是有意的 —— 限流要保护的是「后端别被算到」，
      // 如果等到鉴权之后才限，被刷的请求已经把 CPU 消耗掉了。
      const rule = ruleFor(url.pathname, request.method)
      if (rule) {
        const verdict = limiter.check(request, rule)
        if (!verdict.allowed) {
          console.warn(
            `[back_end_api] 触发限流：${rule.name} ${request.method} ${url.pathname}`,
          )
          return withCors(
            json(
              {
                error: {
                  code: 'RATE_LIMITED',
                  message: verdict.message,
                  retryAfter: verdict.retryAfterSec,
                },
              },
              {
                status: 429,
                headers: { 'retry-after': String(verdict.retryAfterSec) },
              },
            ),
            cors,
          )
        }
      }

      const route = router.match(request.method, url.pathname)

      if (!route) {
        return withCors(json({ error: { code: 'NOT_FOUND', message: '接口不存在' } }, { status: 404 }), cors)
      }

      const user = await authenticate(request, config)

      const result = await route.handler({
        request,
        url,
        config,
        store,
        user,
        params: route.params,
      })

      return withCors(result, cors)
    } catch (err) {
      console.error('[back_end_api] 处理请求出错：', err)
      return withCors(
        json(
          { error: { code: 'INTERNAL_ERROR', message: err?.message || '服务器内部错误' } },
          { status: 500 },
        ),
        cors,
      )
    }
  }
}

/**
 * 校验管理员身份
 * @returns {Promise<Record<string, unknown>|null>} 校验通过返回 JWT 载荷，否则 null
 */
async function authenticate(request, config) {
  const token = extractBearer(request)
  if (!token) return null

  const payload = await verifyToken(token, config.jwtSecret)
  if (!payload?.sub) return null
  if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) return null

  return payload
}

export { fail }
