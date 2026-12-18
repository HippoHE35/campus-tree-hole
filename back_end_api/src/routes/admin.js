/**
 * 后台管理接口
 * ------------------------------------------------------------------
 * 鉴权：所有 /api/admin/* 接口都要求带 Authorization: Bearer <token>，
 *       token 由 /api/admin/login 用管理员口令换取（HS256 JWT）。
 *
 * 权限设计原则：后台是「最小权限」入口 —— 即使前端被扒，删帖删评也必须
 * 持有服务端签发的 token 才能执行。
 */
import { json, fail, readJson, queryNumber, queryString } from '../http.js'
import { signToken, verifyPassword, hashPassword } from '../auth.js'

/** 登录失败时的固定提示（不区分「口令错误」与「账号不存在」） */
const LOGIN_ERROR = '管理员口令不正确'

/**
 * 注册管理路由
 * @param {import('../router.js').createRouter extends (...a:any)=>infer R ? R : any} router
 * @param {any} config
 */
export function registerAdminRoutes(router, config) {
  /* ------------------------------- 登录 / 身份 ------------------------------ */

  /**
   * POST /api/admin/login
   * body: { password: string }
   * 返回: { data: { token, expiresAt } }
   */
  router.post('/api/admin/login', async (ctx) => {
    const { password } = await readJson(ctx.request)
    const input = String(password || '')

    if (!input) return fail(400, 'MISSING_PASSWORD', '请输入管理员口令')

    // 口令校验：配了哈希就只认哈希（线上），没配才回退明文（开发）
    const ok = await verifyAdminPassword(input, config)

    if (!ok) return fail(401, 'INVALID_CREDENTIALS', LOGIN_ERROR)

    const token = await signToken(
      { sub: 'admin', role: 'admin', name: '树洞管理员' },
      config.jwtSecret,
      config.tokenTtlSeconds,
    )

    return json({
      data: {
        token,
        expiresAt: new Date(Date.now() + config.tokenTtlSeconds * 1000).toISOString(),
      },
    })
  })

  /** GET /api/admin/me —— 校验 token 是否仍然有效 */
  router.get('/api/admin/me', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')
    return json({ data: { id: ctx.user.sub, name: ctx.user.name, role: ctx.user.role } })
  })

  /** POST /api/admin/password —— 修改管理员口令 */
  router.post('/api/admin/password', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const { oldPassword, newPassword } = await readJson(ctx.request)
    if (!oldPassword || !newPassword) {
      return fail(400, 'MISSING_FIELDS', '请填写原口令与新口令')
    }
    if (String(newPassword).length < 6) {
      return fail(400, 'WEAK_PASSWORD', '新口令至少 6 位')
    }

    const ok = await verifyAdminPassword(String(oldPassword), config)
    if (!ok) return fail(401, 'INVALID_CREDENTIALS', '原口令不正确')

    // 返回新口令的哈希，交给部署者写入环境变量 ADMIN_PASSWORD_HASH
    const hashed = await hashPassword(String(newPassword))
    return json({ data: { passwordHash: hashed, hint: '请把该值写入 back_end_api 的 ADMIN_PASSWORD_HASH 环境变量后重启' } })
  })

  /* -------------------------------- 数据看板 ------------------------------- */

  /** GET /api/admin/overview —— 统计总览 + 近 N 天趋势 */
  router.get('/api/admin/overview', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const days = queryNumber(ctx.url, 'days', 7)
    const store = ctx.store

    const [trendData, reportSummary] = await Promise.all([
      store.dailyTrend(days),
      store.reportsSummary(),
    ])

    return json({
      data: {
        totals: {
          posts: trendData.totals.posts,
          comments: trendData.totals.comments,
          reports: reportSummary.total,
          openReports: reportSummary.open,
        },
        trend: trendData.trend,
        degraded: reportSummary.degraded,
        generatedAt: new Date().toISOString(),
      },
    })
  })

  /* ------------------------------- 树洞管理 ------------------------------- */

  /**
   * GET /api/admin/posts —— 分页 + 关键词搜索
   * query: status = active（默认）| deleted | all
   */
  router.get('/api/admin/posts', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const page = Math.max(1, queryNumber(ctx.url, 'page', 1))
    const size = Math.min(100, Math.max(1, queryNumber(ctx.url, 'size', 20)))
    const keyword = queryString(ctx.url, 'keyword', '').trim()
    const status = queryString(ctx.url, 'status', 'active')

    const result = await ctx.store.listPosts({ page, size, keyword, status })
    return json({ data: result })
  })

  /**
   * DELETE /api/admin/posts/:id —— 删除树洞
   *
   * 默认是**物理删除**（内容审核动作，违规帖要立刻消失）。
   * 加 ?soft=1 则只打 deleted_at 标记（可恢复）。
   */
  router.delete('/api/admin/posts/:id', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const soft = queryString(ctx.url, 'soft', '') === '1'
    const result = await ctx.store.deletePost(ctx.params.id, { soft })
    if (!result.ok) return fail(404, 'NOT_FOUND', '这条树洞不存在或已被删除')

    await ctx.store.writeAudit({
      action: soft ? 'post.soft_delete' : 'post.delete',
      targetType: 'post',
      targetId: ctx.params.id,
      actor: ctx.user.sub,
    })

    return json({ data: { id: ctx.params.id, deleted: true, soft } })
  })

  /** POST /api/admin/posts/:id/restore —— 恢复被软删除的树洞 */
  router.post('/api/admin/posts/:id/restore', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const result = await ctx.store.restorePost(ctx.params.id)
    if (!result.ok) return fail(404, 'NOT_FOUND', '这条树洞不存在或无法恢复')

    await ctx.store.writeAudit({
      action: 'post.restore',
      targetType: 'post',
      targetId: ctx.params.id,
      actor: ctx.user.sub,
    })

    return json({ data: { id: ctx.params.id, restored: true } })
  })

  /** GET /api/admin/posts/:id/comments —— 某条树洞下的评论 */
  router.get('/api/admin/posts/:id/comments', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')
    const result = await ctx.store.listCommentsByPost(ctx.params.id)
    return json({ data: result })
  })

  /* ------------------------------- 评论管理 ------------------------------- */

  /** GET /api/admin/comments —— 分页 + 关键词搜索 */
  router.get('/api/admin/comments', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const page = Math.max(1, queryNumber(ctx.url, 'page', 1))
    const size = Math.min(100, Math.max(1, queryNumber(ctx.url, 'size', 20)))
    const keyword = queryString(ctx.url, 'keyword', '').trim()

    const result = await ctx.store.listComments({ page, size, keyword })
    return json({ data: result })
  })

  /** DELETE /api/admin/comments/:id */
  router.delete('/api/admin/comments/:id', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const result = await ctx.store.deleteComment(ctx.params.id)
    if (!result.ok) return fail(404, 'NOT_FOUND', '这条评论不存在或已被删除')

    await ctx.store.writeAudit({
      action: 'comment.delete',
      targetType: 'comment',
      targetId: ctx.params.id,
      actor: ctx.user.sub,
    })

    return json({ data: { id: ctx.params.id, deleted: true } })
  })

  /* ------------------------------- 举报处理 ------------------------------- */

  /** GET /api/admin/reports —— 举报列表（status: open | handled | rejected | all） */
  router.get('/api/admin/reports', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const page = Math.max(1, queryNumber(ctx.url, 'page', 1))
    const size = Math.min(100, Math.max(1, queryNumber(ctx.url, 'size', 20)))
    const status = queryString(ctx.url, 'status', 'all')
    const keyword = queryString(ctx.url, 'keyword', '').trim()

    const result = await ctx.store.listReports({ page, size, status, keyword })
    return json({ data: result })
  })

  /**
   * PATCH /api/admin/reports/:id —— 更新举报处理状态
   * body: { status: 'handled' | 'rejected' | 'open', removePost?: boolean }
   */
  router.patch('/api/admin/reports/:id', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const { status, removePost } = await readJson(ctx.request)
    const allowed = ['open', 'handled', 'rejected']
    if (!allowed.includes(status)) {
      return fail(400, 'INVALID_STATUS', `状态只能是 ${allowed.join(' / ')}`)
    }

    const result = await ctx.store.updateReport(ctx.params.id, {
      status,
      handled_by: ctx.user.sub,
      handled_at: new Date().toISOString(),
      removePost: Boolean(removePost),
    })
    if (!result.ok) return fail(404, 'NOT_FOUND', '这条举报不存在')

    await ctx.store.writeAudit({
      action: removePost ? 'report.handle_remove_post' : 'report.update',
      targetType: 'report',
      targetId: ctx.params.id,
      detail: { status, removePost: Boolean(removePost) },
      actor: ctx.user.sub,
    })

    return json({ data: result.report })
  })

  /** POST /api/admin/reports —— 后台手动补录一条举报（用于演示与补录） */
  router.post('/api/admin/reports', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const { post_id: postId, reason } = await readJson(ctx.request)
    if (!postId || !reason) return fail(400, 'MISSING_FIELDS', '请填写帖子 ID 与举报原因')

    const result = await ctx.store.createReport({ post_id: postId, reason: String(reason) })
    if (!result.ok) return fail(400, 'CREATE_FAILED', result.message || '创建失败')
    return json({ data: result.report })
  })

  /**
   * POST /api/admin/reports/clear-processed —— 清掉「处理过的」举报记录
   * ------------------------------------------------------------------
   * 处理完的举报没有再看头的价值，留着只会一直挂在列表里，
   * 每次刷新都冒出来一遍，像是没处理干净。
   *
   * 清 status 为 handled（举报成立）和 rejected（举报不成立）两种，
   * 待处理（open）的保留。
   */
  router.post('/api/admin/reports/clear-processed', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const result = await ctx.store.clearProcessedReports()
    if (!result.ok) return fail(500, 'CLEAR_FAILED', result.message || '清理失败')

    await ctx.store.writeAudit({
      action: 'report.clear_processed',
      detail: { removed: result.removed },
      actor: ctx.user.sub,
    })

    return json({ data: { removed: result.removed } })
  })

  /* ------------------------------ 操作审计日志 ------------------------------ */

  /**
   * GET /api/admin/audit —— 管理员操作日志
   *
   * 之前后台删了什么、驳回了谁的举报，全都查不到 ——
   * 站点是公开的，管理员口令一旦泄露就没有任何痕迹。
   * 现在每一次后台写操作都会记一条。
   */
  router.get('/api/admin/audit', async (ctx) => {
    if (!ctx.user) return fail(401, 'UNAUTHORIZED', '登录已失效，请重新登录')

    const page = Math.max(1, queryNumber(ctx.url, 'page', 1))
    const size = Math.min(200, Math.max(1, queryNumber(ctx.url, 'size', 50)))

    const result = await ctx.store.listAudit({ page, size })
    return json({ data: result })
  })
}

/**
 * 校验管理员口令
 * ------------------------------------------------------------------
 * - 配置了 ADMIN_PASSWORD_HASH：只用哈希校验（线上推荐，库里不存明文）
 * - 没配置：回退到明文的恒定时间比较（本地开发方便）
 */
async function verifyAdminPassword(input, config) {
  if (config.adminPasswordHash) {
    return verifyPassword(input, config.adminPasswordHash)
  }
  return constantTimeEquals(input, config.adminPassword)
}

/**
 * 恒定时间字符串比较，避免通过响应时间逐位猜测口令
 */
async function constantTimeEquals(a, b) {
  const encoder = new TextEncoder()
  const bytesA = encoder.encode(a)
  const bytesB = encoder.encode(b)

  // 长度不同也要走一遍固定流程，不能提前 return
  const max = Math.max(bytesA.length, bytesB.length)
  let diff = bytesA.length ^ bytesB.length
  for (let i = 0; i < max; i += 1) {
    diff |= (bytesA[i] || 0) ^ (bytesB[i] || 0)
  }
  return diff === 0
}
