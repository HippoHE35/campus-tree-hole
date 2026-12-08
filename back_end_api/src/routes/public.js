/**
 * 公开接口（无需鉴权）
 */
import { json } from '../http.js'

/**
 * @param {any} router
 * @param {any} config
 */
export function registerPublicRoutes(router, config) {
  /** GET /api/health —— 健康检查 */
  router.get('/api/health', async (ctx) => {
    return json({
      data: {
        ok: true,
        service: 'campus-treehole-api',
        mode: config.mode,
        time: new Date().toISOString(),
      },
    })
  })
}
