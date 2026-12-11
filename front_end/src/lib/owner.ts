/**
 * 本机身份标识（owner_id）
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
 */

/** localStorage 里的键名 */
const OWNER_KEY = 'shudong_owner_id'

/** 本机发过的帖子 id 列表（降级用） */
const MY_POSTS_KEY = 'shudong_my_posts'

/** 身份串长度（十六进制字符），数据库要求至少 16 位 */
const OWNER_LENGTH = 32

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

/* --------------------------- 本机发帖记录（降级用） --------------------------- */

/**
 * 读本机发过的帖子 id 列表
 *
 * 正常情况下归属关系存在数据库的 post_owners 表里（更可靠，换浏览器也能认）。
 * 但数据库还没升级时那张表不存在，界面就会变成「什么帖子都没有」。
 * 所以本机再存一份，作为降级依据 —— 至少保证「自己发的帖子自己能管」。
 */
export function loadMyPostIds(): string[] {
  try {
    const raw = localStorage.getItem(MY_POSTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : []
  } catch {
    return []
  }
}

/** 记下这条是本机发的 */
export function rememberMyPost(postId: string): void {
  try {
    const list = loadMyPostIds()
    if (!list.includes(postId)) {
      // 只留最近 200 条，防止 localStorage 无限膨胀
      localStorage.setItem(MY_POSTS_KEY, JSON.stringify([...list, postId].slice(-200)))
    }
  } catch {
    /* 隐私模式下 localStorage 可能不可用，忽略即可 */
  }
}

/** 某个帖子是不是本机发的（纯本地判断，不查数据库） */
export function isLocallyMine(postId: string): boolean {
  return loadMyPostIds().includes(postId)
}
