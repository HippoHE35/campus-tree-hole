/**
 * 校验某个口令哈希能否通过 verifyPassword
 * 用法：node tools/check-hash.mjs <hash> [口令]
 */
import { verifyPassword, hashPassword } from '../src/auth.js'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

const hash = process.argv[2]
const password = process.argv[3] || (await readAdminPassword())

if (!hash) {
  console.error('用法: node tools/check-hash.mjs <hash> [口令]')
  process.exit(1)
}

console.log('待校验哈希:', JSON.stringify(hash))
console.log('哈希长度  :', hash.length)
console.log('待验口令  :', password)

const ok = await verifyPassword(password, hash)
console.log('验证结果  :', ok ? '✅ 通过' : '❌ 不通过')

// 反向：用当前实现对同一个口令重新哈希，看结果是否一致
const fresh = await hashPassword(password)
console.log('重新哈希  :', fresh)
console.log('是否一致  :', fresh === hash ? '✅ 一致' : '❌ 不一致（说明上传过程中值被改动了）')
