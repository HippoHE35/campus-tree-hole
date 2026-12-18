/**
 * 本地核对：.admin-password.txt 里的明文 与 .env 里的哈希 是否真的对应
 * 用法：node tools/check-admin-credentials.mjs
 *
 * 为什么需要：
 *   口令明文和哈希是分开存的（一个在 .admin-password.txt，一个在 .env）。
 *   万一其中一个是旧的，登录就会莫名其妙地失败，
 *   而且现场很难看出「是明文和哈希对不上」。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { verifyPassword, hashPassword } from '../back_end_api/src/auth.js'
import { parseAdminPassword } from './lib/credentials.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')

const readText = async (p) => {
  try {
    return await readFile(p, 'utf8')
  } catch {
    return ''
  }
}

const getValue = (text, key) => {
  const m = new RegExp(`^${key}=(.*)$`, 'm').exec(text)
  return m ? m[1].trim() : ''
}

const env = await readText(path.join(ROOT, 'back_end_api', '.env'))
// 用统一的解析函数读口令（兼容「口令：xxx」的老格式，去 BOM）
const password = parseAdminPassword(await readText(path.join(ROOT, 'back_end_api', '.admin-password.txt')))
const hash = getValue(env, 'ADMIN_PASSWORD_HASH')

console.log('')
console.log(`明文口令文件：${password ? `有（长度 ${password.length}）` : '❌ 没有'}`)
console.log(`.env 里的哈希：${hash ? `有（长度 ${hash.length}）` : '❌ 没有'}`)

if (!password || !hash) {
  console.log('\n❌ 缺东西，没法核对')
  process.exit(1)
}

const matched = await verifyPassword(password, hash)
console.log(`\n${matched ? '✅' : '❌'} 明文口令与哈希${matched ? '对应' : '不对应'}`)

if (!matched) {
  // 再算一遍，看这个明文算出来的哈希长什么样
  const fresh = await hashPassword(password)
  console.log(`   用当前明文算出来的新哈希：${fresh}`)
  console.log('   → 说明 .env 里存的是别的口令的哈希，需要重新生成：')
  console.log('     node back_end_api/tools/gen-password-hash.mjs 你的口令')
}

console.log('')
process.exit(matched ? 0 : 1)
