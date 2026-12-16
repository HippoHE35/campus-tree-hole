/**
 * 本机身份标识（owner_id） + 本机发帖档案
 * ------------------------------------------------------------------
 * 树洞是匿名的，前台没有账号体系。那「这条是我发的」怎么判定？
 *
 * 做法：每个浏览器第一次打开时生成一个随机身份串，存在 localStorage 里，
 * 之后每次请求都带上它（请求头 x-owner-id）。
 * 数据库的 post_owners 表记录「哪条帖子属于哪个身份串」，
 * 删帖时数据库拿两者比对，一致才放行。
 *
 * 这个身份串不是密码：
 *   - 它不暴露任何个人信息，只是个随机串
 *   - 它只存在本机，换浏览器 / 清缓存就丢了，
 *     那时之前发的帖子就管不了了（匿名的固有代价，不是 bug）
 *   - 别人的帖子拿不到这个串，所以删不掉
 *
 * 除了身份串，本机还存一份「发帖档案」（shudong_my_posts）：
 *   记录本机发过的每条帖子的 id、正文摘要、发布时间。
 *   用途有三个：
 *     1) 数据库的 post_owners 表还没建好时的降级依据
 *        （至少保证「自己发的帖子自己能管」这件事一直成立）
 *     2) 「找回之前发过的」——把本机档案作为可核对的内容依据
 *     3) 换设备/清缓存之后，靠正文关键词还能把老帖子找回来
 */

/** localStorage 里的键名（身份串） */
const OWNER_KEY = 'shudong_owner_id'

/** localStorage 里的键名（本机发帖档案） */
const MY_POSTS_KEY = 'shudong_my_posts'

/** 身份串长度（十六进制字符），数据库要求至少 16 位 */
const OWNER_LENGTH = 32

/** 档案里正文摘要的最大长度（防止 localStorage 无限膨胀） */
const CONTENT_SNIPPET_MAX = 200

/** 本机档案最多保留多少条 */
const MAX_LOCAL_POSTS = 200

/** 本机发过的一条帖子的档案 */
export interface LocalPostRecord {
  /** 帖子 id */
  id: string
  /** 正文摘要（最多 200 字） */
  content: string
  /** 发布时间（ISO 字符串，可能为空 —— 老版本只存了 id） */
  createdAt: string
}

/**
 * 生成一个随机身份串
 * 用 crypto.getRandomValues 而不是 Math.random —— 后者不是密码学安全的，
 * 而这个串是权限判定的一部分，不能让 Math.random 参与。
 */
function generateOwnerId(): string {
  const bytes = new Uint8Array(OWNER_LENGTH / 2)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    // 极老的环境兜底（正常浏览器不会走到）
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 读取本机身份串；没有就生成一个并记下来
 *
 * ⚠️ 这个函数在模块加载时就会被调用（supabaseClient 要用它拼请求头），
 *    所以必须保证：
 *      1) 同一个浏览器会话里多次调用返回同一个值
 *      2) 隐私模式下 localStorage 不可用时不能抛异常导致整页白屏
 */
export function getOwnerId(): string {
  try {
    const stored = localStorage.getItem(OWNER_KEY)
    if (stored && stored.length >= 16) return stored
    const fresh = generateOwnerId()
    localStorage.setItem(OWNER_KEY, fresh)
    return fresh
  } catch {
    // 隐私模式 / localStorage 被禁用：用一个临时的内存身份，
    // 本次会话内仍然自洽（发的帖本次能删），只是刷新后会变。
    return generateOwnerId()
  }
}

/** 本机身份串（模块加载时确定一次，全应用共用） */
export const OWNER_ID = getOwnerId()

/** 请求头名：数据库的 RLS 策略靠它识别「谁在请求」 */
export const OWNER_HEADER = 'x-owner-id'

/* ------------------------------ 本机发帖档案 ------------------------------ */

/**
 * 读本机发过的帖子档案
 *
 * 兼容两种历史格式：
 *   · 老版本：["uuid1", "uuid2"]（只存 id）
 *   · 新版本：[{ id, content, createdAt }]
 * 老格式读到后仍然能用（content / createdAt 为空，列表里从数据库补正文）。
 */
export function loadMyPostRecords(): LocalPostRecord[] {
  try {
    const raw = localStorage.getItem(MY_POSTS_KEY)
    if (!raw) return []

    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []

    const records: LocalPostRecord[] = []
    for (const item of parsed) {
      if (typeof item === 'string') {
        // 老格式：只有 id
        if (item) records.push({ id: item, content: '', createdAt: '' })
      } else if (item && typeof item === 'object' && typeof item.id === 'string') {
        records.push({
          id: item.id,
          content: typeof item.content === 'string' ? item.content : '',
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
        })
      }
    }
    return records
  } catch {
    return []
  }
}

/** 读本机发过的帖子 id 列表 */
export function loadMyPostIds(): string[] {
  return loadMyPostRecords().map((record) => record.id)
}

/**
 * 记下这条是本机发的
 *
 * @param postId    帖子 id
 * @param content   正文（可省略；省略时只记 id）
 * @param createdAt 发布时间 ISO 字符串（可省略，默认取当前时间）
 */
export function rememberMyPost(postId: string, content = '', createdAt = ''): void {
  if (!postId) return
  try {
    // 同一条帖子重复记录时用新的覆盖旧的（内容摘要可能被更新过）
    const records = loadMyPostRecords().filter((record) => record.id !== postId)
    records.push({
      id: postId,
      content: content.slice(0, CONTENT_SNIPPET_MAX),
      createdAt: createdAt || new Date().toISOString(),
    })
    localStorage.setItem(MY_POSTS_KEY, JSON.stringify(records.slice(-MAX_LOCAL_POSTS)))
  } catch {
    /* 隐私模式下 localStorage 可能不可用，忽略即可 */
  }
}

/** 帖子被删掉后，从本机档案里移除 */
export function forgetMyPost(postId: string): void {
  try {
    const records = loadMyPostRecords().filter((record) => record.id !== postId)
    localStorage.setItem(MY_POSTS_KEY, JSON.stringify(records))
  } catch {
    /* 忽略 */
  }
}

/** 某个帖子是不是本机发的（纯本地判断，不查数据库） */
export function isLocallyMine(postId: string): boolean {
  return loadMyPostIds().includes(postId)
}
