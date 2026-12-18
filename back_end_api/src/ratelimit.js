/**
 * 接口层限流
 * ------------------------------------------------------------------
 * 用法：const limiter = createRateLimiter()；limiter.check(request, rule)
 *
 * 为什么需要：
 *   之前接口层对请求量完全不设防 ——
 *   后台登录可以无限试口令，写接口可以无限调，
 *   演示站点的数据随便被人灌。
 *
 * 为什么用内存计数而不是 Redis：
 *   这个接口层是零依赖的（同时要跑在 Node 与 Cloudflare Pages Functions 上），
 *   加一个外部依赖就要处理连接、故障转移、两套运行环境，
 *   对「防暴力破解」这个量级的需求来说太重了。
 *
 * ⚠️ 内存计时的已知局限（必须写进文档）：
 *   Cloudflare Pages Functions 的实例是**短生命**的，
 *   同一个用户连续两次请求可能落在不同实例上，
 *   于是计数会被「摊薄」，限流比预期松。
 *   这对「防口令暴力破解」够用（攻击者要打很多次才可能碰上同一实例），
 *   但不是精确的全局限流。
 *   真要精确，得上 Cloudflare Rate Limiting 规则或 Redis。
 */

/**
 * 限流规则表
 * ------------------------------------------------------------------
 * 按顺序匹配，第一条命中的生效。
 * max   = 窗口内允许的次数
 * windowMs = 窗口长度
 * methods = 限定 HTTP 方法（不写就是不限方法）
 */
export const RATE_RULES = [
  {
    name: '登录',
    pattern: /^\/api\/admin\/login$/,
    methods: ['POST'],
    max: 5,
    windowMs: 10 * 60 * 1000,
    message: '尝试次数过多，请 10 分钟后再试',
  },
  {
    name: '改口令',
    pattern: /^\/api\/admin\/password$/,
    methods: ['POST'],
    max: 5,
    windowMs: 10 * 60 * 1000,
    message: '尝试次数过多，请稍后再试',
  },
  {
    name: '后台写操作',
    pattern: /^\/api\/admin\/(posts|comments|reports)/,
    methods: ['POST', 'PATCH', 'DELETE', 'PUT'],
    max: 30,
    windowMs: 60 * 1000,
    message: '操作太频繁，请稍后再试',
  },
  {
    name: '后台读操作',
    pattern: /^\/api\/admin\//,
    max: 120,
    windowMs: 60 * 1000,
    message: '请求太频繁，请稍后再试',
  },
  {
    name: '公开接口',
    pattern: /^\/api\//,
    max: 300,
    windowMs: 60 * 1000,
    message: '请求太频繁，请稍后再试',
  },
]

/**
 * 取客户端 IP
 * ------------------------------------------------------------------
 * Cloudflare 会把真实 IP 放在 cf-connecting-ip；
 * 本地开发没有这个头，退回 x-forwarded-for，最后才用未知。
 */
export function clientIp(request) {
  const headers = request?.headers
  if (!headers || typeof headers.get !== 'function') return 'unknown'
  return (
    headers.get('cf-connecting-ip') ||
    (headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'unknown'
  )
}

/**
 * 挑一条适用的规则
 * @param {string} pathname
 * @param {string} method
 * @returns {typeof RATE_RULES[number] | null}
 */
export function ruleFor(pathname, method) {
  for (const rule of RATE_RULES) {
    if (!rule.pattern.test(pathname)) continue
    if (rule.methods && !rule.methods.includes(String(method || '').toUpperCase())) continue
    return rule
  }
  return null
}

/**
 * 创建限流器
 * @param {{ enabled?: boolean }} [options]
 */
export function createRateLimiter({ enabled = true } = {}) {
  /** key → { tokens, last, windowMs } */
  const buckets = new Map()

  /**
   * 清理过期的桶
   * 惰性触发：桶太多的时候顺手扫一遍，避免内存无限涨。
   */
  function sweep(now) {
    if (buckets.size < 2000) return
    for (const [key, bucket] of buckets) {
      // 桶早就回满了 → 删掉
      if (now - bucket.last > bucket.windowMs * 2) buckets.delete(key)
    }
  }

  /**
   * 检查一次请求
   *
   * @param {Request} request
   * @param {{ name?: string, max: number, windowMs: number, message?: string }} rule
   * @returns {{ allowed: boolean, remaining: number, retryAfterSec: number, message?: string }}
   */
  function check(request, rule) {
    if (!enabled || !rule) {
      return { allowed: true, remaining: rule?.max ?? 0, retryAfterSec: 0 }
    }

    const now = Date.now()
    sweep(now)

    // 维度：IP + 规则名。不同规则各算各的
    const key = `${rule.name || 'default'}:${clientIp(request)}`

    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { tokens: rule.max, last: now, windowMs: rule.windowMs }
      buckets.set(key, bucket)
    }

    // 补充令牌：过去过了多久，就该还多少
    const elapsed = now - bucket.last
    if (elapsed > 0) {
      const refill = (elapsed / rule.windowMs) * rule.max
      bucket.tokens = Math.min(rule.max, bucket.tokens + refill)
      bucket.last = now
    }

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1
      return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterSec: 0 }
    }

    // 不够用了：算出还要等多久能再试一次
    const deficit = 1 - bucket.tokens
    const waitMs = Math.ceil((deficit / rule.max) * rule.windowMs)

    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)),
      message: rule.message || '请求太频繁，请稍后再试',
    }
  }

  return { check, buckets }
}
