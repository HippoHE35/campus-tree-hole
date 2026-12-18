/**
 * 管理员凭据读取（各工具脚本共用）
 * ------------------------------------------------------------------
 * 为什么要有这个模块：
 *   以前每个测试脚本里都写死着后台口令。改一次口令要改二十多个文件，
 *   漏改一个就出现「有的脚本能登录、有的不能」的灵异现象；
 *   更糟的是 —— 只要有一个脚本把口令提交进仓库，仓库里就等于公开了口令。
 *
 * 现在的取口令顺序：
 *   1) 环境变量 ADMIN_PASSWORD（CI、临时调试用）
 *   2) back_end_api/.admin-password.txt（真实口令只留在本机，已被 .gitignore 排除）
 *   3) 开发默认值（仅本地开发用，线上配了 ADMIN_PASSWORD_HASH 就走不到这里）
 *
 * ⚠️ 第 3 步的默认值是**公开的开发默认值**，跟 back_end_api/src/config.js
 *    里的 DEV_ADMIN_PASSWORD 是同一个值 —— 它写在源码里本来就是公开的，
 *    线上如果还在用它，服务端启动时会打一条显眼的警告。
 *    脚本把它当最后兜底，是为了本地开发开箱即用；
 *    **文档里绝不能把它写成「线上口令」** —— 线上口令在 .admin-password.txt 里。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

/** 仓库根目录（本文件在 <root>/tools/lib/ 下） */
const ROOT = path.resolve(import.meta.dirname, '..', '..')

/** 开发态默认口令 —— 与 back_end_api/src/config.js 的 DEV_ADMIN_PASSWORD 保持一致 */
export const DEV_ADMIN_PASSWORD = 'admin123456'

/**
 * 从 .admin-password.txt 里解析出口令
 * ------------------------------------------------------------------
 * 兼容两种内容：
 *   1) 纯口令一行（现在 gen-password-hash.mjs 写的就是这种）
 *   2) 带说明的旧格式 —— 第一行是「口令： xxxxxx」，后面还有哈希和说明
 *
 * ⚠️ 为什么要兼容：
 *    早先那个文件里存的是一整段人话（"口令：… / 哈希：… / 注意…"）。
 *    脚本直接读整个文件当口令，读出来的是一串 189 字符的垃圾，
 *    表现是「刚生成的口令怎么登不上」—— 现场极难定位。
 *    现在新生成的文件只放纯口令，但老的文件还在，
 *    解析时先按「口令：」那一行取，取不到再退回纯口令。
 *
 * 另外要去掉 BOM：这台机器上有些工具写文件会带 UTF-8 BOM，
 * 不去掉的话口令开头会多出三个不可见字符，登录必然失败。
 */
export function parseAdminPassword(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim()
  if (!text) return ''

  // 带说明的旧格式：找「口令：」那一行
  const labelled = /^口令[：:]\s*(.+)$/m.exec(text)
  if (labelled) return labelled[1].trim()

  // 纯口令：可能有多行（多行说明），取第一行
  const firstLine = text.split(/\r?\n/)[0].trim()
  return firstLine
}

/**
 * 读取后台管理员口令
 * @returns {Promise<string>}
 */
export async function readAdminPassword() {
  const fromEnv = process.env.ADMIN_PASSWORD
  if (fromEnv) return fromEnv

  try {
    const file = path.join(ROOT, 'back_end_api', '.admin-password.txt')
    const raw = await readFile(file, 'utf8')
    const parsed = parseAdminPassword(raw)
    if (parsed) return parsed
  } catch {
    /* 文件不存在 = 还没在本机生成过口令，走开发默认值 */
  }

  return DEV_ADMIN_PASSWORD
}

/**
 * 同上，但拿不到就明确报错（用于「必须用真实口令」的脚本）
 * @returns {Promise<string>}
 */
export async function requireAdminPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD

  const file = path.join(ROOT, 'back_end_api', '.admin-password.txt')
  try {
    const raw = await readFile(file, 'utf8')
    const parsed = parseAdminPassword(raw)
    if (parsed) return parsed
  } catch {
    /* 继续往下走 */
  }

  throw new Error(
    '没有找到后台口令。请任选一种方式提供：\n' +
      '  1) 设置环境变量 ADMIN_PASSWORD\n' +
      '  2) 在 back_end_api/.admin-password.txt 里写入口令（该文件不会被提交）\n' +
      '  3) 先运行 node back_end_api/tools/gen-password-hash.mjs 你的口令 生成哈希并保存口令',
  )
}
