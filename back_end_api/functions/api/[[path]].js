/**
 * Cloudflare Pages Functions —— 接口层入口
 * ------------------------------------------------------------------
 * 为什么有这一层：
 *   Cloudflare Workers 的默认域名是 xxx.workers.dev，
 *   而 workers.dev 在中国大陆被 DNS 污染 + SNI 封禁，国内根本连不上。
 *   同属 Cloudflare 的 xxx.pages.dev 没有这个问题（已实测可访问）。
 *   所以接口层改用 Pages Functions 部署，域名变成 *.pages.dev。
 *
 * 路由规则：
 *   functions/api/[[path]].js  →  接管 /api 下的所有路径
 *   [[path]] 是「捕获全部」参数，/api、/api/health、/api/admin/login 都能命中。
 *
 * 接口层主体逻辑没有改动，只是把 Worker 的
 *   export default { fetch(request, env) }
 * 换成 Pages 的
 *   export async function onRequest(context)
 */
import { createHandler } from '../../src/handler.js'

/**
 * @param {{ request: Request, env: Record<string, unknown> }} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
  const handler = createHandler(context.env)
  return handler(context.request)
}
