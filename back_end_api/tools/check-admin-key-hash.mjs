/**
 * 核对 .env 里的 ADMIN_DELETE_KEY 与 SQL 脚本里写死的哈希是否一致
 * ------------------------------------------------------------------
 * 背景：后台删帖 / 删评论 / 改举报状态走的是「特权通道」——
 *   接口层把 ADMIN_DELETE_KEY 明文放进请求头 x-owner-id，
 *   数据库那边只存它的 sha256 哈希做比对。
 *
 * 如果哪天密钥换了、SQL 里的哈希没跟着换，
 * 后台那几个操作会静默失败（权限校验过不去，报的是 403 之类）。
 * 这个脚本就是用来一眼看出两边对不对得上。
 *
 * ⚠️ 只打印长度和哈希，绝不打印明文。
 *
 * 用法：node tools/check-admin-key-hash.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const root = path.resolve(import.meta.dirname, '..')

/** SQL 脚本里写死的那个哈希 */
const SQL_HASH = '7b6e3cae62b72c1c8c137f6c71a88d1fdf306ac10d639180d66d389025fcc1a5'

/** 读 .env（不引第三方依赖，手写解析就够） */
function readEnv(file) {
  const map = new Map()
  if (!fs.existsSync(file)) return map
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (!match) continue
    map.set(match[1], match[2].replace(/^["']|["']$/g, ''))
  }
  return map
}

const env = readEnv(path.join(root, '.env'))
const key = env.get('ADMIN_DELETE_KEY') || ''

if (!key) {
  console.log('❌ .env 里没有 ADMIN_DELETE_KEY')
  process.exit(1)
}

const hash = crypto.createHash('sha256').update(key).digest('hex')

console.log('ADMIN_DELETE_KEY 长度 :', key.length)
console.log('实际 sha256          :', hash)
console.log('SQL 脚本里的哈希     :', SQL_HASH)
console.log('')
console.log(hash === SQL_HASH ? '✅ 两边一致，后台特权通道可用' : '❌ 不一致！需要更新 SQL 脚本里的哈希')

process.exit(hash === SQL_HASH ? 0 : 1)
