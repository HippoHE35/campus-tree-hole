/**
 * 运行配置
 * ------------------------------------------------------------------
 * 同一份接口层代码要能在两个地方跑：
 *   1) 本地 Node 开发（node src/server.js）—— 配置来自 .env / 进程环境变量
 *   2) Cloudflare Workers 线上部署        —— 配置来自 wrangler.jsonc 的 vars
 * 因此这里只做「纯读取 + 归一化」，不引入任何 Node 专属 API。
 */

/** 开发态默认密钥：线上必须在环境变量里覆盖 */
const DEV_JWT_SECRET = 'shudong-dev-insecure-secret-please-change';

/**
 * 读取并归一化配置
 * @param {Record<string, unknown>} env 环境变量集合（Node 为 process.env，Workers 为 bindings）
 */
export function readConfig(env = {}) {
  const e = env || {};

  const supabaseUrl = String(e.SUPABASE_URL || '').trim();
  // 密钥优先级：service_role（服务端专用，绕过 RLS） > anon / publishable
  const serviceKey = String(
    e.SUPABASE_SERVICE_ROLE_KEY || e.SUPABASE_SERVICE_KEY || e.SUPABASE_KEY || '',
  ).trim();

  // API_MODE: mock | supabase | auto(默认)
  //   auto 模式下，只要同时配置了 Supabase 地址与 service_role key 就自动切真库
  const requested = String(e.API_MODE || '').trim().toLowerCase();
  const hasRealCredentials = Boolean(supabaseUrl && serviceKey);
  const mode =
    requested === 'mock'
      ? 'mock'
      : requested === 'supabase'
        ? 'supabase'
        : hasRealCredentials
          ? 'supabase'
          : 'mock';

  const allowedOrigins = String(e.ALLOWED_ORIGINS || '*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    /** 'mock' = 本地 JSON 假数据；'supabase' = 连真实云库 */
    mode,
    supabaseUrl,
    serviceKey,
    /**
     * 后台删帖 / 删评论 / 改举报状态用的特权密钥。
     *
     * 为什么需要它：数据库的 RLS 策略已经收紧成
     *   「只有自己发的帖子本人能删，后台另有一条特权通道」。
     * 这条通道靠请求头 x-owner-id 的 sha256 哈希比对来认，
     * 所以明文密钥必须由服务端持有 —— 放在 Cloudflare Pages Secrets 里，
     * 代码仓库里只有哈希（单向函数，泄露了也推不出明文）。
     */
    adminDeleteKey: String(e.ADMIN_DELETE_KEY || '').trim(),
    /** JWT 签名密钥 */
    jwtSecret: String(e.JWT_SECRET || DEV_JWT_SECRET),
    /** token 有效期（秒），默认 7 天 */
    tokenTtlSeconds: Number(e.TOKEN_TTL_SECONDS || 60 * 60 * 24 * 7),
    /** mock 模式下自动创建的初始管理员账号 */
    adminEmail: String(e.ADMIN_EMAIL || 'admin@shudong.dev'),
    adminPassword: String(e.ADMIN_PASSWORD || 'admin123456'),
    /** 管理员口令哈希（推荐线上使用），格式 pbkdf2$迭代次数$salt$hash */
    adminPasswordHash: String(e.ADMIN_PASSWORD_HASH || ''),
    /** 实际用来访问 Supabase 的密钥 */
    supabaseKey: serviceKey,
    /** mock 模式数据落盘目录（仅 Node 有效，Workers 上退化为纯内存） */
    dataDir: String(e.MOCK_DATA_DIR || ''),
    /** 允许跨域的来源；'*' 表示不限制 */
    allowedOrigins: allowedOrigins.length ? allowedOrigins : ['*'],
    /**
     * 数据持久化回调。由 server.js 注入（Node 写 JSON 文件）；
     * Workers 环境下没有这个函数，数据只存在于实例内存中。
     */
    persist: typeof e.persist === 'function' ? e.persist : null,
    /** 是否输出版本与模式信息（/api/health） */
    exposeHealth: true,
  };
}

/** 配置是否使用了开发默认密钥（生产环境应告警） */
export function isUsingDefaultSecret(config) {
  return config.jwtSecret === DEV_JWT_SECRET;
}
