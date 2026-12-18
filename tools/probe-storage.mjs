/**
 * Storage 桶限制实测（上传类型 / 大小）
 * ------------------------------------------------------------------
 * 用法：node tools/probe-storage.mjs
 *
 * 查什么：
 *   1) allowed_mime_types 白名单是否真的在拦
 *      —— 只限制 image/* 的话，.html / .svg 上不去
 *   2) file_size_limit 是否真的在拦（5MB）
 *   3) 公开读是不是真的公开（不带头直接 GET）
 *
 * 每次跑完都会把探针文件删掉。
 */
import https from 'node:https'

const HOST = 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'

function request(path, { method = 'GET', contentType, body } = {}) {
  return new Promise((resolve) => {
    const headers = { apikey: KEY, Authorization: `Bearer ${KEY}` }
    if (contentType) headers['Content-Type'] = contentType

    const req = https.request(`${HOST}${path}`, { method, headers, timeout: 30000 }, (res) => {
      let data = ''
      res.on('data', (c) => (data += c))
      res.on('end', () => resolve({ status: res.statusCode, body: data.slice(0, 240) }))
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

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const probes = [
  { name: '1x1 PNG（合法图片）', file: 'probe-ok.png', type: 'image/png', body: PNG_1x1 },
  { name: 'text/plain', file: 'probe.txt', type: 'text/plain', body: Buffer.from('hello') },
  {
    name: 'text/html（含 script）',
    file: 'probe.html',
    type: 'text/html',
    body: Buffer.from('<script>alert(1)</script>'),
  },
  {
    name: 'image/svg+xml（含 script）',
    file: 'probe.svg',
    type: 'image/svg+xml',
    body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  },
  { name: '6MB PNG（超大小限制）', file: 'probe-big.png', type: 'image/png', body: Buffer.alloc(6 * 1024 * 1024, 0x41) },
]

console.log('=== Storage 上传限制实测 ===\n')
const uploaded = []

for (const p of probes) {
  const res = await request(`/storage/v1/object/images/${p.file}`, {
    method: 'POST',
    contentType: p.type,
    body: p.body,
  })
  const allowed = res.status === 200
  if (allowed) uploaded.push(p.file)
  console.log(
    `  ${allowed ? '✅ 放行' : '⛔ 拦截'}  ${p.name.padEnd(24)} → HTTP ${res.status}` +
      (allowed ? '' : `  ${res.body.slice(0, 120)}`),
  )
}

console.log('\n=== 公开读测试（不带任何凭证）===')
for (const file of uploaded) {
  const res = await request(`/storage/v1/object/public/images/${file}`)
  console.log(`  ${res.status === 200 ? '✅ 无凭证可读' : '⛔ 读不到'}  ${file} → HTTP ${res.status}`)
}

console.log('\n=== 清理探针 ===')
for (const file of [...uploaded, 'probe-ok.png', 'probe.txt', 'probe.html', 'probe.svg', 'probe-big.png']) {
  const res = await request(`/storage/v1/object/images/${file}`, { method: 'DELETE' })
  console.log(`  ${file} → HTTP ${res.status}`)
}
