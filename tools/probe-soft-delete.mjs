/**
 * 探针：模拟前台的软删除调用，看降级路径到底报什么错
 * 用法：node tools/probe-soft-delete.mjs
 *
 * 为什么要探：
 *   前台「删除自己的树洞」在第 6 段 SQL 还没执行时，
 *   软删除（update deleted_at）必然失败，应该退回物理删除。
 *   实测却没退回去 —— 帖子根本没删掉。
 *   这里把两种调用分开打，把真实报错抓出来。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

const ROOT = path.resolve(import.meta.dirname, '..')
const env = await readFile(path.join(ROOT, 'back_end_api', '.env'), 'utf8')
const get = (k) => {
  const m = new RegExp(`^${k}=(.*)$`, 'm').exec(env)
  return m ? m[1].trim() : ''
}

const API = get('SUPABASE_URL')
const KEY = get('SUPABASE_KEY')
const OWNER = 'probe_' + randomBytes(12).toString('hex')

console.log(`接口：${API}`)
console.log(`身份串：${OWNER}\n`)

async function call(pathname, { method = 'GET', query = {}, body, headers = {} } = {}) {
  const url = new globalThis.URL(`${API}/rest/v1/${pathname}`)
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue
    url.searchParams.set(k, String(v))
  }
  const res = await fetch(url, {
    method,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      'x-owner-id': OWNER,
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000),
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = text.slice(0, 300)
  }
  return { status: res.status, json }
}

/* -------------------- 1) 发一条帖子（走 create_post 函数） -------------------- */

console.log('【1】发一条测试帖')
const created = await call('rpc/create_post', {
  method: 'POST',
  body: { p_content: '探针测试帖 · 用来验证软删除降级路径', p_image_url: null },
})
console.log('   HTTP', created.status, JSON.stringify(created.json).slice(0, 160))

// create_post 返回的是**裸 uuid 字符串**（不是 {data:…} 包着的）
const raw = created.json
const postId = typeof raw === 'string' ? raw : raw?.data || raw?.result || raw?.id
if (!postId) {
  console.log('   ❌ 发帖失败，看不到 id，后面的步骤做不了')
  process.exit(1)
}
console.log('   帖子 id：', postId)

/* -------------------- 2) 软删除（update deleted_at） -------------------- */

console.log('\n【2】软删除：update deleted_at')
const soft = await call('posts', {
  method: 'PATCH',
  query: { id: `eq.${postId}` },
  body: { deleted_at: new Date().toISOString() },
})
console.log('   HTTP', soft.status)
console.log('   响应：', JSON.stringify(soft.json).slice(0, 400))

/* -------------------- 3) 降级判断能不能识别出来 -------------------- */

console.log('\n【3】降级判断')
const message = String(soft.json?.message || '')
console.log('   前台的 isMissing() 正则：/column .* does not exist|PGRST204|42703/i')
console.log('   实际 message：', JSON.stringify(message))
console.log('   错误码：', soft.json?.code ?? '(无)')
const isMissing = /column .* does not exist|PGRST204|42703/i.test(message)
console.log('   → 识别成「列不存在」？', isMissing ? '✅ 会退回物理删除' : '❌ 不会退，直接抛错')

/* -------------------- 4) 物理删除（降级目标） -------------------- */

console.log('\n【4】物理删除（降级目标）')
const hard = await call('posts', { method: 'DELETE', query: { id: `eq.${postId}` } })
console.log('   HTTP', hard.status, '|', JSON.stringify(hard.json).slice(0, 200))

/* -------------------- 5) 确认真的删掉了 -------------------- */

console.log('\n【5】回查')
const after = await call('posts', { method: 'GET', query: { id: `eq.${postId}`, select: 'id' } })
console.log('   HTTP', after.status, '|', JSON.stringify(after.json).slice(0, 200))
console.log('   →', Array.isArray(after.json) && after.json.length === 0 ? '✅ 已经删掉了' : '❌ 还在库里')

/* -------------------- 6) 归属行也查一下 -------------------- */

const owner = await call('post_owners', { method: 'GET', query: { post_id: `eq.${postId}`, select: 'post_id,trusted' } })
console.log('\n【6】归属行：', JSON.stringify(owner.json).slice(0, 200))
