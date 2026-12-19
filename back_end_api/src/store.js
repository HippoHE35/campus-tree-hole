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
   *
   * 用 count 查询而不是「拉一堆行回来自己数」——
   * content-range 响应头里直接带总数，只取 1 行就够了。
   *
   * @param {string} table
   * @param {Record<string,string>} [filters] PostgREST 过滤条件，如 { status: 'eq.open' }
   * @returns {Promise<{ count: number, degraded: boolean }>}
   *   degraded = true 表示某个过滤字段在库里不存在（老库没加列），已降级成不过滤
   */
  async function count(table, filters = {}) {
    const base = { select: 'id', limit: 1 }

    let result = await db.request(table, { method: 'GET', query: { ...base, ...filters } })

    // 列不存在（例如 reports.status 还没加）→ 去掉该过滤条件重试
    let degraded = false
    if (result.error) {
      const missing = /column\s+\S+\.(\w+)\s+does not exist/i.exec(result.error.message)
      if (missing && filters[missing[1]]) {
        degraded = true
        const relaxed = { ...filters }
        delete relaxed[missing[1]]
        result = await db.request(table, { method: 'GET', query: { ...base, ...relaxed } })
      }
    }

    if (result.error) throw new Error(result.error.message)
    return { count: result.count ?? 0, degraded }
  }

  /* -------------------------------- 趋势图 -------------------------------- */

  /**
   * 近 N 天每日发帖 / 评论数 + 总数
   *
   * 性能取舍：这里不逐天发 count 查询（7 天就是 14 个请求，实测要 4~5 秒），
   * 而是每张表只拉一次 created_at，在内存里按天聚合。
   *
   * ⚠️ 之前这里是「拉最近 5000 条 created_at，再在内存里分桶」。
   *    那是**全表**扫描 —— 数据涨到几千条之后，
   *    每次打开看板都要传几 MB 的时间戳回来，白白浪费。
   *    现在改成：查询本身就带上时间范围过滤
   *    （created_at >= N 天前），只拉趋势窗口内的数据。
   *    总数改用 count 查询单独拿（content-range 里直接带总数）。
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

    // 趋势窗口的起点：最早那个桶的零点
    const since = new Date(buckets[0].start).toISOString()

    const [postRows, commentRows, totalPosts, totalComments] = await Promise.all([
      db.select('posts', {
        select: 'created_at',
        created_at: `gte.${since}`,
        order: 'created_at.desc',
        limit: 5000,
      }),
      db.select('comments', {
        select: 'created_at',
        created_at: `gte.${since}`,
        order: 'created_at.desc',
        limit: 5000,
      }),
      count('posts'),
      count('comments'),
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
      // 总数单独用 count 查 —— count 查询只取 1 行，
      // 但 content-range 头里带的是整表总数。
      totals: {
        posts: totalPosts.count,
        comments: totalComments.count,
      },
    }
  }

  /**
   * 举报汇总：总数 + 待处理数
   * reports 表还没加 status 列时，全部视为待处理
   *
   * ⚠️ 之前是「拉 5000 条 status 回来在内存里数」——
   *    同样是全表扫描。改成两次 count 查询：
   *    一次总数，一次「status = open」的数。
   */
  async function reportsSummary() {
    // 带 status 过滤的 count（status 列不存在时 count() 会自动降级并置 degraded）
    const openResult = await count('reports', { status: 'eq.open' })
    const totalResult = await count('reports')

    return {
      total: totalResult.count,
      open: openResult.count,
      degraded: openResult.degraded || totalResult.degraded,
    }
  }

  /* ------------------------------- 树洞管理 ------------------------------- */

  /**
   * 分页查询树洞
   *
   * ⚠️ 软删除之后，后台要能看到「已删除」的帖子（才能恢复），
   *    所以查询一律带上 adminHeaders ——
   *    posts 的读取策略在匿名身份下会过滤掉 deleted_at is not null 的行，
   *    只有走后台特权通道才看得见全量。
   *
   * ⚠️ 老库降级：
   *    第 6 段升级脚本还没在数据库上执行时，posts 表里**没有 deleted_at 列**。
   *    这时候 select 里带 deleted_at 会让 PostgREST 直接报错（400），
   *    后台「树洞管理」整页挂掉 —— 这是不可接受的。
   *    所以：正常路径和降级路径的 select 分开两份，
   *    第一次查报错就自动换成老字段重查一次，并把 degraded 标记传给前端。
   *
   * @param {{ page?: number, size?: number, keyword?: string, status?: string }} options
   *   status: 'active'（默认，只看在用的）| 'deleted'（只看已删的）| 'all'
   */
  async function listPosts({ page = 1, size = 20, keyword = '', status = 'active' } = {}) {
    const from = (page - 1) * size

    /** 正常路径：带 deleted_at */
    const buildQuery = (withDeletedAt) => {
      const query = {
        select: withDeletedAt
          ? 'id, content, image_url, created_at, deleted_at'
          : 'id, content, image_url, created_at',
        order: 'created_at.desc',
        limit: size,
        offset: from,
      }

      // 按删除状态过滤（老库没有这一列，就不加这个条件）
      if (withDeletedAt) {
        //   is.null   → 只看没删的
        //   not.is.null → 只看删掉的
        //   想要全部就别加这个条件
        if (status === 'active') query.deleted_at = 'is.null'
        else if (status === 'deleted') query.deleted_at = 'not.is.null'
      }

      const like = likeFilter(keyword)
      if (like) query.content = like

      return query
    }

    let result = await db.request('posts', {
      method: 'GET',
      query: buildQuery(true),
      headers: adminHeaders,
    })

    // 降级：字段不存在导致的报错 → 换老字段重查
    let degraded = false
    if (result.error && isMissingColumn(result.error)) {
      degraded = true
      result = await db.request('posts', {
        method: 'GET',
        query: buildQuery(false),
        headers: adminHeaders,
      })
    }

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
        deletedAt: row.deleted_at || null,
        reportCount: reportMap[row.id] || 0,
      })),
      total,
      page,
      size,
      hasMore: from + items.length < total,
      degraded,
      notice: degraded
        ? '数据库还没有执行第 6 段升级脚本，软删除功能暂不可用'
        : undefined,
    }
  }

  /**
   * 判断报错是不是「列不存在」
   * ------------------------------------------------------------------
   * ⚠️ PostgREST 对「列不存在」有**两种**报错，要一起认：
   *   · SELECT 里 select 一个不存在的列
   *     → {"code":"42703","message":"column posts.deleted_at does not exist"}
   *   · PATCH 的 body 里带一个不存在的列
   *     → {"code":"PGRST204","message":"Could not find the 'deleted_at' column of 'posts' in the schema cache"}
   *
   *   PGRST204 那条的 message 里既没有 "does not exist" 也没有 "PGRST204"
   *   （错误码在 code 字段里，不在 message 里）。
   *   只拿 message 匹配 → 软删除 / 恢复的降级判断永远不成立。
   *
   *   实测（2026-12-19）：第 6 段 SQL 还没跑时，
   *   listPosts（SELECT）能降级成功，而 deletePost({soft})（PATCH）不能 ——
   *   因为它们踩的是两种不同的错误码。
   */
  function isMissingColumn(error) {
    const code = String(error?.code || '')
    const message = String(error?.message || '').toLowerCase()
    return (
      code === '42703' ||
      code === 'PGRST204' ||
      code === '42P01' ||
      message.includes('does not exist') ||
      message.includes('undefined_column') ||
      message.includes('schema cache')
    )
  }

  /** 批量统计每条帖子的举报数 */
  async function countReportsForPosts(ids) {
    if (!ids.length) return {}
    const result = await db.request('reports', {
      method: 'GET',
      query: {
        select: 'post_id',
        post_id: `in.(${ids.join(',')})`,
      },
      headers: adminHeaders,
    })
    if (result.error) return {}

    const map = {}
    for (const row of result.data || []) {
      map[row.post_id] = (map[row.post_id] || 0) + 1
    }
    return map
  }

  /**
   * 删除树洞
   * ------------------------------------------------------------------
   * 前台删的是「软删除」（打 deleted_at 标记，7 天内可恢复）；
   * 后台删的是**物理删除** —— 那是内容审核动作，
   * 违规帖要立刻消失，不能还留着等恢复。
   *
   * @param {string} id
   * @param {{ soft?: boolean }} [options] soft=true 时只打标记
   */
  async function deletePost(id, { soft = false } = {}) {
    if (soft) {
      const result = await db.update(
        'posts',
        { id: `eq.${id}` },
        { deleted_at: new Date().toISOString() },
        adminHeaders,
      )
      if (result.error) {
        // 老库没有 deleted_at 列 → 说清楚原因，别只抛一个 400
        if (isMissingColumn(result.error)) {
          return {
            ok: false,
            message: '数据库还没有执行第 6 段升级脚本，暂不支持软删除',
          }
        }
        return { ok: false, message: result.error.message }
      }
      return { ok: true, soft: true }
    }

    // 物理删除：评论 / 举报由外键 on delete cascade 连带删除
    const result = await db.delete('posts', { id: `eq.${id}` }, adminHeaders)
    if (result.error) return { ok: false, message: result.error.message }
    const removed = Array.isArray(result.data) ? result.data.length : 0
    return { ok: removed > 0 }
  }

  /** 恢复一条被软删除的帖子 */
  async function restorePost(id) {
    const result = await db.update(
      'posts',
      { id: `eq.${id}` },
      { deleted_at: null },
      adminHeaders,
    )
    if (result.error) {
      if (isMissingColumn(result.error)) {
        return {
          ok: false,
          message: '数据库还没有执行第 6 段升级脚本，暂不支持恢复',
        }
      }
      return { ok: false, message: result.error.message }
    }
    return { ok: true }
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

    const result = await db.request('comments', { method: 'GET', query, headers: adminHeaders })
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

    const result = await db.request('posts', {
      method: 'GET',
      query: {
        select: 'id, content',
        id: `in.(${unique.join(',')})`,
      },
      headers: adminHeaders,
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
    const result = await db.request('comments', {
      method: 'GET',
      query: {
        select: 'id, post_id, content, created_at',
        post_id: `eq.${postId}`,
        order: 'created_at.asc',
      },
      headers: adminHeaders,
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

    let result = await db.request('reports', { method: 'GET', query, headers: adminHeaders })

    // 列不存在 → 去掉状态过滤重试，并把状态统一当作 open
    if (result.error && isMissingColumn(result.error)) {
      query = { ...legacyBase }
      result = await db.request('reports', { method: 'GET', query, headers: adminHeaders })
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
        message: isMissingColumn(updated.error)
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

  /* ------------------------------ 操作审计日志 ------------------------------ */

  /**
   * 记一条管理员操作
   * ------------------------------------------------------------------
   * 为什么需要：
   *   后台能删帖、删评、改举报状态 —— 但「谁删的、什么时候删的」查不到。
   *   演示站点是公开的，管理员口令一旦泄露，
   *   没有操作日志就完全查不出痕迹。
   *
   * 写失败不影响主流程（审计写不进去不该让删帖失败），
   * 但会打到服务端日志里，便于事后排查。
   *
   * @param {{ action: string, targetType?: string, targetId?: string, detail?: object, actor?: string }} entry
   */
  async function writeAudit({ action, targetType = '', targetId = '', detail = {}, actor = 'admin' }) {
    try {
      const result = await db.insert('admin_audit_log', {
        actor,
        action,
        target_type: targetType || null,
        target_id: targetId || null,
        detail,
      })
      if (result.error) {
        console.warn('[back_end_api] 写审计日志失败：', result.error.message)
        return { ok: false }
      }
      return { ok: true }
    } catch (err) {
      console.warn('[back_end_api] 写审计日志出错：', err?.message || err)
      return { ok: false }
    }
  }

  /** 查审计日志（最新的在前） */
  async function listAudit({ page = 1, size = 50 } = {}) {
    const from = (page - 1) * size
    const result = await db.request('admin_audit_log', {
      method: 'GET',
      query: {
        select: 'id, actor, action, target_type, target_id, detail, created_at',
        order: 'created_at.desc',
        limit: size,
        offset: from,
      },
      headers: adminHeaders,
    })
    if (result.error) return { items: [], total: 0, degraded: true }

    return {
      items: (result.data || []).map((row) => ({
        id: row.id,
        actor: row.actor,
        action: row.action,
        targetType: row.target_type,
        targetId: row.target_id,
        detail: row.detail || {},
        createdAt: row.created_at,
      })),
      total: result.count ?? (result.data || []).length,
      page,
      size,
    }
  }

  return {
    db,
    count,
    dailyTrend,
    reportsSummary,
    listPosts,
    deletePost,
    restorePost,
    listComments,
    listCommentsByPost,
    deleteComment,
    listReports,
    updateReport,
    clearProcessedReports,
    createReport,
    writeAudit,
    listAudit,
  }
}
