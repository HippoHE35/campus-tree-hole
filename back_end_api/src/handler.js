/**
 * 接口层主处理器
 * ------------------------------------------------------------------
 * 与运行时无关：把一个 Web 标准 Request 交给它，返回 Web 标准 Response。
 * 因此同一份代码可以直接部署到 Cloudflare Workers（export default { fetch }），
 * 本地则由 server.js 用 node:http 包装。
 */
import { readConfig } from './config.js'
import { createRouter } from './router.js'
import { createStore } from './store.js'
import { registerPublicRoutes } from './routes/public.js'
import { registerAdminRoutes } from './routes/admin.js'
import { json, fail, corsHeaders, withCors } from './http.js'
import { verifyToken, extractBearer } from './auth.js'

/**
 * 创建处理函数
 * @param {Record<string, unknown>} env 环境变量（Node 传 process.env，Workers 传 bindings）
 */
export function createHandler(env = {}) {
  const config = readConfig(env)
  const router = createRouter()
  const store = createStore(config)

  registerPublicRoutes(router, config)
  registerAdminRoutes(router, config)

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
