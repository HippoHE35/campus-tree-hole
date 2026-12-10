/**
 * 生成管理员口令哈希
 * ------------------------------------------------------------------
 * 用法：node tools/gen-password-hash.mjs [新口令]
 *
 * 不传参数时生成一个随机强口令；传了参数就按该口令生成。
 * 输出的哈希填到 Worker 的 ADMIN_PASSWORD_HASH 变量里，
 * 这样线上环境不需要保留明文口令。
 */
import { hashPassword } from '../src/auth.js'
import { randomBytes } from 'node:crypto'

const arg = process.argv[2]
const password = arg || randomBytes(9).toString('base64url')
const hash = await hashPassword(password)

console.log('口令：', password)
console.log('哈希：', hash)
console.log('')
console.log('把「哈希」这一行填到 Cloudflare Worker 的 ADMIN_PASSWORD_HASH 变量（类型选 Secret）')
if (!arg) console.log('注意：口令只打印这一次，请自己抄下来保存')
