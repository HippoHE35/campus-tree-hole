/**
 * 生成管理员口令哈希
 * ------------------------------------------------------------------
 * 用法：node tools/gen-password-hash.mjs [新口令]
 *
 * 不传参数时生成一个随机强口令；传了参数就按该口令生成。
 *
 * 产物有两个：
 *   1) 打印到屏幕的哈希 —— 填到 Cloudflare 的 ADMIN_PASSWORD_HASH（类型选 Secret）
 *   2) 写到 back_end_api/.admin-password.txt 的**明文口令**
 *      （该文件已被 .gitignore 排除，不进仓库、不进源码包）
 *
 * ⚠️ .admin-password.txt 里只放**纯口令一行**，不放任何说明文字。
 *    脚本（tools/lib/credentials.mjs）会把这个文件当纯口令读，
 *    里面混进「哈希：」「口令：」这类说明就会读出一串垃圾，
 *    表现为「明明刚生成的口令却登不上」。
 */
import { hashPassword } from '../src/auth.js'
import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PASSWORD_FILE = path.resolve(__dirname, '..', '.admin-password.txt')

const arg = process.argv[2]
const password = arg || randomBytes(9).toString('base64url')
const hash = await hashPassword(password)

// 明文口令落盘（纯口令一行，UTF-8 无 BOM）
await writeFile(PASSWORD_FILE, `${password}\n`, 'utf8')

console.log('口令：', password)
console.log('哈希：', hash)
console.log('')
console.log(`✅ 明文口令已保存到：${PASSWORD_FILE}`)
console.log('   （该文件不会被提交、不会进源码包）')
console.log('')
console.log('接下来：')
console.log('  1) 把上面的哈希填到 .env 的 ADMIN_PASSWORD_HASH')
console.log('  2) 执行 node tools/set-pages-secrets.mjs 精确上传密钥')
console.log('  3) 执行 node tools/deploy-pages.mjs 重新部署')
console.log('')
console.log('⚠️ 改了 .env 里的哈希以后一定要重新部署 —— 只改 secret 不部署，线上还在用旧的。')
