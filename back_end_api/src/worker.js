/**
 * Cloudflare Workers 入口
 * ------------------------------------------------------------------
 * 把接口层原样搬到 Cloudflare Workers：
 *   - handler.js 是与运行时无关的（只用 Web 标准 API），这里只做一层适配
 *   - 配置从 Workers 的 vars / secrets 读，通过 env 传进去
 *
 * 部署（命令行）：
 *   npx wrangler login
 *   npx wrangler secret put SUPABASE_KEY
 *   npx wrangler secret put JWT_SECRET
 *   npx wrangler deploy
 *
 * 部署（Git 集成）：
 *   在 Cloudflare Workers Builds 里把构建命令设为 `npx wrangler deploy`
 */
import { createHandler } from './handler.js'

export default {
  /**
   * @param {Request} request
   * @param {Record<string, unknown>} env Workers 的 vars + secrets
   * @param {unknown} ctx
   */
  async fetch(request, env, ctx) {
    void ctx
    const handler = createHandler(env)
    return handler(request)
  },
}
