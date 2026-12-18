/**
 * 列出并清理 images 桶里的探针文件
 * ------------------------------------------------------------------
 * 用法：node tools/clean-storage-probes.mjs
 *
 * 为什么需要：
 *   probe-storage.mjs 会上传几个探针文件做限制实测。
 *   Storage 的删除接口对不存在的对象会返回 400，
 *   「400 一律当失败」就会把真正删掉的和没删掉的混在一起，
 *   于是探针文件悄悄留在桶里 —— 演示数据里多出一张看不见的图。
 *   所以这里改成「先列出来，按名字删，删完再列一次核对」。
 */
import https from 'node:https'

const HOST = 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'

function request(path, { method = 'GET', body } = {}) {
  return new Promise((resolve) => {
    const headers = {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
    }
    // ⚠️ 只有真有 body 才声明 application/json。
    //    DELETE 没有 body，却带着 Content-Type: application/json，
    //    Supabase Storage 的 Fastify 会直接 400：
    //    「Body cannot be empty when content-type is set to 'application/json'」
    //    —— 删不掉东西，还很容易被误判成「权限不够」。
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const req = https.request(`${HOST}${path}`, { method, headers, timeout: 30000 }, (res) => {
      let data = ''
      res.on('data', (c) => (data += c))
      res.on('end', () => {
        let parsed = data
        try {
          parsed = JSON.parse(data)
        } catch {}
        resolve({ status: res.statusCode, body: parsed })
      })
    })
    req.on('error', (e) => resolve({ status: 0, body: e.message }))
    req.on('timeout', () => {
      req.destroy()
      resolve({ status: 0, body: 'timeout' })
    })
    if (body) req.write(body)
    req.end()
  })
}

/** 列出桶里所有对象名 */
async function listAll() {
  const names = []
  let prefix = ''
  for (let i = 0; i < 20; i += 1) {
    const res = await request('/storage/v1/object/list/images', {
      method: 'POST',
      body: JSON.stringify({ prefix, limit: 200 }),
    })
    if (!Array.isArray(res.body)) break
    if (!res.body.length) break
    for (const item of res.body) {
      if (item.name) names.push(item.name)
    }
    const last = res.body[res.body.length - 1]
    if (!last.name || last.name === prefix) break
    prefix = last.name
  }
  return names
}

const before = await listAll()
console.log(`桶里现有 ${before.length} 个对象`)
for (const name of before) console.log(`   · ${name}`)

/** 只删名字像探针的 */
const probes = before.filter((n) => /probe/i.test(n))
if (!probes.length) {
  console.log('✅ 没有探针文件残留')
  process.exit(0)
}

console.log(`\n发现 ${probes.length} 个探针文件：`)
for (const name of probes) {
  const res = await request(`/storage/v1/object/images/${name}`, { method: 'DELETE' })
  console.log(`  ${res.status === 200 ? '✅' : '⚠ '} ${name} → HTTP ${res.status}`)
  if (res.status !== 200) {
    console.log(`     ${JSON.stringify(res.body).slice(0, 220)}`)
  }
}

const after = await listAll()
const left = after.filter((n) => /probe/i.test(n))
console.log('')
console.log(left.length === 0 ? '✅ 探针已清干净' : `❌ 还剩 ${left.length} 个：${left.join(', ')}`)
console.log(`（桶里现在共 ${after.length} 个对象）`)
process.exit(left.length === 0 ? 0 : 1)
