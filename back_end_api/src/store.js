/**
 * 数据访问层（store）
 * ------------------------------------------------------------------
 * 所有对 Supabase 的读写都收口在这里，路由层只关心业务语义。
 * 每一张表都对应一组方法，方便将来换成 service_role 或加缓存。
 */
import { SupabaseRest } from './supabase.js'

/** 过滤条件里不允许出现的字符（会破坏 PostgREST 的过滤语法） */
const UNSAFE_FILTER_CHARS = /[,()*%]/g

/** 清掉关键词里的危险字符，并包上 like 通配符 */
export function likeFilter(keyword) {
  const safe = String(keyword || '')
    .trim()
    .replace(UNSAFE_FILTER_CHARS, ' ')
    .trim()
  if (!safe) return null
  return `like.*${safe}*`
}

/**
 * 创建 store
 * @param {{ supabaseUrl: string, supabaseKey: string, adminDeleteKey?: string }} config
 */
export function createStore(config) {
  if (!config.supabaseUrl) {
    throw new Error('缺少 SUPABASE_URL 配置，请在 back_end_api/.env 中填写')
  }
  if (!config.supabaseKey) {
    throw new Error('缺少 Supabase 密钥配置（SUPABASE_KEY），请在 .env 或 Worker secret 中设置')
  }

  const db = new SupabaseRest(config.supabaseUrl, config.supabaseKey)

  /**
   * 后台特权通道的请求头
   * ------------------------------------------------------------------
   * 数据库的 RLS 策略已经收紧成「只有本人能删自己的帖子」，
   * 后台要删违规帖 / 删评论 / 改举报状态，就得有另一条路。
   *
   * 这里把 ADMIN_DELETE_KEY 明文放进 x-owner-id 请求头，
   * 数据库那边比对的是它的 sha256 哈希：
   *   - 明文只存在于 Cloudflare Pages Secrets，浏览器和代码仓库里都没有
   *   - 库里存的哈希是单向的，就算策略被读出来也推不出明文
   *
   * 没配置 ADMIN_DELETE_KEY 时返回空对象 —— 对应的写操作会因权限不足失败，
   * 这是刻意的：宁可明确报错，也不要悄悄用一个宽松身份去写库。
   */
  const adminHeaders = config.adminDeleteKey
    ? { 'x-owner-id': config.adminDeleteKey }
    : {}

  /* --------------------------------- 计数 --------------------------------- */

  /**
   * 统计行数
   * @param {string} table
   * @param {Record<string,string>} [filters] PostgREST 过滤条件，如 { status: 'eq.open' }
   */
  async function count(table, filters = {}) {
    const base = { select: 'id', limit: 1 }

    let result = await db.request(table, { method: 'GET', query: { ...base, ...filters } })

    // 列不存在（例如 reports.status 还没加）→ 去掉该过滤条件重试
    if (result.error) {
      const missing = /column\s+\S+\.(\w+)\s+does not exist/i.exec(result.error.message)
      if (missing && filters[missing[1]]) {
        const relaxed = { ...filters }
        delete relaxed[missing[1]]
        result = await db.request(table, { method: 'GET', query: { ...base, ...relaxed } })
      }
    }

    if (result.error) throw new Error(result.error.message)
    return result.count ?? 0
  }

  /* -------------------------------- 趋势图 -------------------------------- */

  /**
   * 近 N 天每日发帖 / 评论数
   *
   * 性能取舍：这里不逐天发 count 查询（7 天就是 14 个请求，实测要 4~5 秒），
   * 而是每张表只拉一次 created_at，在内存里按天聚合。
   * 本项目的帖子量级（几千条以内）完全撑得住，耗时降到 1 秒以内。
   *
   * @param {number} days 天数
   */
  async function dailyTrend(days = 7) {
    const span = Math.min(30, Math.max(1, days))
    const buckets = []

    for (let i = span - 1; i >= 0; i -= 1) {
      const day = new Date()
      day.setHours(0, 0, 0, 0)
      day.setDate(day.getDate() - i)

      buckets.push({
        date: `${day.getMonth() + 1}/${day.getDate()}`,
        start: day.getTime(),
        end: day.getTime() + 24 * 60 * 60 * 1000,
        posts: 0,
        comments: 0,
      })
    }

    const [postRows, commentRows] = await Promise.all([
      db.select('posts', { select: 'created_at', order: 'created_at.desc', limit: 5000 }),
      db.select('comments', { select: 'created_at', order: 'created_at.desc', limit: 5000 }),
    ])

    /** 把时间戳落到对应的日期桶里 */
    const fill = (rows, key) => {
      for (const row of rows || []) {
        const time = new Date(row.created_at).getTime()
        for (const bucket of buckets) {
          if (time >= bucket.start && time < bucket.end) {
            bucket[key] += 1
            break
          }
        }
      }
    }

    fill(postRows.data, 'posts')
    fill(commentRows.data, 'comments')

    return {
      trend: buckets.map(({ date, posts, comments }) => ({ date, posts, comments })),
      // content-range 里带的是整表总数，正好当总数用，省掉额外的 count 查询
      totals: {
        posts: postRows.count ?? (postRows.data || []).length,
        comments: commentRows.count ?? (commentRows.data || []).length,
      },
    }
  }

  /**
   * 举报汇总：总数 + 待处理数
   * reports 表还没加 status 列时，全部视为待处理
   */
  async function reportsSummary() {
    let result = await db.select('reports', { select: 'status', limit: 5000 })
    let degraded = false

    if (result.error) {
      degraded = true
      result = await db.select('reports', { select: 'id', limit: 5000 })
      if (result.error) throw new Error(result.error.message)
    }

    const rows = result.data || []
    const total = result.count ?? rows.length
    const open = degraded
      ? total
      : rows.filter((row) => (row.status || 'open') === 'open').length

    return { total, open, degraded }
  }

  /* ------------------------------- 树洞管理 ------------------------------- */

  /**
   * 分页查询树洞
   */
  async function listPosts({ page = 1, size = 20, keyword = '' } = {}) {
    const from = (page - 1) * size
    const query = {
      select: 'id, content, image_url, created_at',
      order: 'created_at.desc',
      // PostgREST 的分页用 limit / offset 查询参数
      limit: size,
      offset: from,
    }

    const like = likeFilter(keyword)
    if (like) query.content = like

    const result = await db.select('posts', query)
    if (result.error) throw new Error(result.error.message)

    const items = result.data || []
    const total = result.count ?? items.length

    // 附带这些帖子各有多少条举报
    const reportMap = await countReportsForPosts(items.map((row) => row.id))

    return {
      items: items.map((row) => ({
        id: row.id,
        content: row.content,
        imageUrl: row.image_url,
        createdAt: row.created_at,
        reportCount: reportMap[row.id] || 0,
      })),
      total,
      page,
      size,
      hasMore: from + items.length < total,
    }
  }

  /** 批量统计每条帖子的举报数 */
  async function countReportsForPosts(ids) {
    if (!ids.length) return {}
    const result = await db.select('reports', {
      select: 'post_id',
      post_id: `in.(${ids.join(',')})`,
    })
    if (result.error) return {}

    const map = {}
    for (const row of result.data || []) {
      map[row.post_id] = (map[row.post_id] || 0) + 1
    }
    return map
  }

  /** 删除树洞（comments / reports 由外键 on delete cascade 连带删除） */
  async function deletePost(id) {
    const result = await db.delete('posts', { id: `eq.${id}` }, adminHeaders)
    if (result.error) return { ok: false, message: result.error.message }
    const removed = Array.isArray(result.data) ? result.data.length : 0
    return { ok: removed > 0 }
  }

  /* ------------------------------- 评论管理 ------------------------------- */

  /** 分页查询评论 */
  async function listComments({ page = 1, size = 20, keyword = '' } = {}) {
    const from = (page - 1) * size
    const query = {
      select: 'id, post_id, content, created_at',
      order: 'created_at.desc',
      limit: size,
      offset: from,
    }

    const like = likeFilter(keyword)
    if (like) query.content = like

    const result = await db.select('comments', query)
    if (result.error) throw new Error(result.error.message)

    const items = result.data || []
    const total = result.count ?? items.length

    // 顺带把所属帖子的正文取回来，后台列表要显示上下文
    const postMap = await fetchPostSnippets(items.map((row) => row.post_id))

    return {
      items: items.map((row) => ({
        id: row.id,
        postId: row.post_id,
        content: row.content,
        createdAt: row.created_at,
        postExcerpt: postMap[row.post_id] || '（原帖已被删除）',
      })),
      total,
      page,
      size,
      hasMore: from + items.length < total,
    }
  }

  /** 取若干条帖子的正文摘要 */
  async function fetchPostSnippets(ids) {
    const unique = [...new Set(ids)]
    if (!unique.length) return {}

    const result = await db.select('posts', {
      select: 'id, content',
      id: `in.(${unique.join(',')})`,
    })
    if (result.error) return {}

    const map = {}
    for (const row of result.data || []) {
      map[row.id] = String(row.content || '').slice(0, 40)
    }
    return map
  }

  /** 某条树洞下的评论 */
  async function listCommentsByPost(postId) {
    const result = await db.select('comments', {
      select: 'id, post_id, content, created_at',
      post_id: `eq.${postId}`,
      order: 'created_at.asc',
    })
    if (result.error) throw new Error(result.error.message)

    return {
      items: (result.data || []).map((row) => ({
        id: row.id,
        postId: row.post_id,
        content: row.content,
        createdAt: row.created_at,
      })),
      total: result.count ?? 0,
    }
  }

  /** 删除评论 */
  async function deleteComment(id) {
    const result = await db.delete('comments', { id: `eq.${id}` }, adminHeaders)
    if (result.error) return { ok: false, message: result.error.message }
    const removed = Array.isArray(result.data) ? result.data.length : 0
    return { ok: removed > 0 }
  }

  /* ------------------------------- 举报处理 ------------------------------- */

  /**
   * 举报列表
   * status: all | open | handled | rejected
   *
   * 兼容：reports 表尚未加 status 列时（用户还没执行 02_reports_status.sql），
   *      自动退化为「全部视为 open」，后台照常可用。
   */
  async function listReports({ page = 1, size = 20, status = 'all', keyword = '' } = {}) {
    const from = (page - 1) * size

    // ⚠️ select 里必须把 status / handled_at 取出来：
    //    漏掉它们会让 row.status 恒为 undefined，被下面的 `|| 'open'` 兜底成「待处理」，
    //    结果是已处理 / 已驳回的举报在后台列表里全部显示成待处理（服务端筛选对、显示错）。
    const base = {
      select: 'id, post_id, reason, created_at, status, handled_at',
      order: 'created_at.desc',
      limit: size,
      offset: from,
    }

    // 兼容老库：reports 表还没加 status / handled_at 列时的降级查询
    const legacyBase = {
      select: 'id, post_id, reason, created_at',
      order: 'created_at.desc',
      limit: size,
      offset: from,
    }

    let query = { ...base }
    if (status && status !== 'all') query.status = `eq.${status}`

    let result = await db.select('reports', query)

    // 列不存在 → 去掉状态过滤重试，并把状态统一当作 open
    if (result.error && /column .* does not exist|42703/i.test(result.error.message)) {
      query = { ...legacyBase }
      result = await db.select('reports', query)
      if (result.error) throw new Error(result.error.message)

      const items = result.data || []
      const total = result.count ?? items.length
      const filtered = status === 'all' ? items : []

      return {
        items: filtered.map((row) => this_map(row, 'open')),
        total: status === 'all' ? total : filtered.length,
        page,
        size,
        hasMore: false,
        degraded: true,
        notice: 'reports 表还没有 status 列，请在 Supabase 执行 back_end_api/supabase/02_reports_status.sql',
      }
    }

    if (result.error) throw new Error(result.error.message)

    let items = result.data || []
    const total = result.count ?? items.length

    // 关键词过滤（PostgREST 只对 posts.content 友好，这里在内存里过滤举报原因）
    const like = likeFilter(keyword)
    if (like) {
      const needle = like.replace(/^like\.\*/, '').replace(/\*$/, '').toLowerCase()
      items = items.filter(
        (row) =>
          String(row.reason || '').toLowerCase().includes(needle) ||
          String(row.post_id || '').includes(needle),
      )
    }

    const postMap = await fetchPostSnippets(items.map((row) => row.post_id))

    return {
      items: items.map((row) => ({
        id: row.id,
        postId: row.post_id,
        reason: row.reason,
        createdAt: row.created_at,
        status: row.status || 'open',
        handledAt: row.handled_at || null,
        postExcerpt: postMap[row.post_id] || '（原帖已被删除）',
      })),
      total,
      page,
      size,
      hasMore: from + items.length < total,
    }
  }

  /** 举报行 → DTO（degraded 分支用） */
  function this_map(row, status) {
    return {
      id: row.id,
      postId: row.post_id,
      reason: row.reason,
      createdAt: row.created_at,
      status,
      handledAt: null,
      postExcerpt: '',
    }
  }

  /** 更新举报状态；removePost=true 时连带删除原帖 */
  async function updateReport(id, { status, handled_by: handledBy, handled_at: handledAt, removePost }) {
    // 先取出来，拿到 post_id
    const current = await db.selectOne('reports', { id: `eq.${id}` })
    if (current.error) return { ok: false, message: current.error.message }
    if (!current.data) return { ok: false, message: '举报不存在' }

    const postId = current.data.post_id

    const patch = { status }
    if (handledBy) patch.handled_by = handledBy
    if (handledAt) patch.handled_at = handledAt

    // 退回「待处理」时，把处理人和处理时间一起清掉。
    // 否则一条状态是 open 的举报会带着旧的 handled_at —— 语义上自相矛盾
    // （还没处理却写着处理时间），回退演示数据后也会留下脏值。
    if (status === 'open') {
      patch.handled_at = null
      patch.handled_by = null
    }

    const updated = await db.update('reports', { id: `eq.${id}` }, patch, adminHeaders)
    if (updated.error) {
      return {
        ok: false,
        message:
          /column .* does not exist|42703/i.test(updated.error.message)
            ? 'reports 表缺少 status 列，请先执行 back_end_api/supabase/02_reports_status.sql'
            : updated.error.message,
      }
    }

    // 审核不通过 / 举报成立 → 删除原帖
    if (removePost && postId) {
      await db.delete('posts', { id: `eq.${postId}` }, adminHeaders)
    }

    const row = (updated.data && updated.data[0]) || { ...current.data, ...patch }
    return {
      ok: true,
      report: {
        id: row.id,
        postId: row.post_id,
        reason: row.reason,
        createdAt: row.created_at,
        status: row.status || status,
        // ⚠️ 这里不能写成 `row.handled_at || handledAt || null`：
        //   退回「待处理」时数据库里的 handled_at 是**合法的 null**，
        //   但 || 会把它当成「没取到值」，回退到本次请求传进来的时间戳，
        //   结果数据库已经清空、接口却还报着旧的处理时间（自相矛盾）。
        handledAt: status === 'open' ? null : row.handled_at || handledAt || null,
      },
    }
  }

  /**
   * 清理「处理过的」举报记录
   * ------------------------------------------------------------------
   * 为什么需要它：
   *   举报一旦处理完，这条记录本身就没有再看头的价值了 ——
   *   留着只会一直挂在「举报处理」的列表里，每次刷新都冒出来一遍，
   *   像是没处理干净。
   *
   * 清掉两种「处理完的」：
   *   handled  —— 举报成立，原帖已被删除
   *   rejected —— 举报不成立，原帖保留
   * 待处理（open）的当然保留 —— 那是还没干的活。
   */
  async function clearProcessedReports() {
    const result = await db.delete(
      'reports',
      { status: 'in.(handled,rejected)' },
      adminHeaders,
    )
    if (result.error) return { ok: false, message: result.error.message }
    const removed = Array.isArray(result.data) ? result.data.length : 0
    return { ok: true, removed }
  }

  /** 手动补录举报 */
  async function createReport({ post_id: postId, reason }) {
    const inserted = await db.insert('reports', { post_id: postId, reason })
    if (inserted.error) return { ok: false, message: inserted.error.message }
    const row = (inserted.data && inserted.data[0]) || {}
    return {
      ok: true,
      report: {
        id: row.id,
        postId: row.post_id,
        reason: row.reason,
        createdAt: row.created_at,
        status: row.status || 'open',
        handledAt: row.handled_at || null,
      },
    }
  }

  return {
    db,
    count,
    dailyTrend,
    reportsSummary,
    listPosts,
    deletePost,
    listComments,
    listCommentsByPost,
    deleteComment,
    listReports,
    updateReport,
    clearProcessedReports,
    createReport,
  }
}
