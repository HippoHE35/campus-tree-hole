/**
 * 看看线上 index.html 引用了哪些 js，以及这些 js 里有没有新功能
 * 用法：node tools/peek-live-bundle.mjs
 */
import https from 'node:https'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 25000 },
      (res) => {
        let data = ''
        res.on('data', (c) => {
          data += c
        })
        res.on('end', () => resolve({ status: res.statusCode, body: data, ct: res.headers['content-type'] }))
      },
    )
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
  })
}

const SITE = process.argv[2] || 'https://campus-tree-hole.pages.dev'

const html = (await get(SITE)).body
console.log('=== index.html ===')
console.log(html.trim())
console.log('')

const refs = [...html.matchAll(/src="([^"]+)"/g)].map((m) => m[1])
console.log('=== script refs ===')
console.log(refs.join('\n'))
console.log('')

for (const ref of refs) {
  if (!ref.endsWith('.js')) continue
  const url = ref.startsWith('http') ? ref : `${SITE}${ref}`
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const r = await get(url)
      console.log(`${ref}  HTTP ${r.status}  ${r.body.length} 字节  ct=${r.ct}`)
      for (const [label, needle] of [
        ['canEdit', 'canEdit'],
        ['最近删除', '最近删除'],
        ['aria-modal', 'aria-modal'],
        ['focusin', 'focusin'],
        ['恢复这条树洞', '恢复这条树洞'],
        ['软删除', '软删除'],
        ['已删除', '已删除'],
        ['操作日志', '操作日志'],
        ['admin/audit', 'admin/audit'],
      ]) {
        if (r.body.includes(needle)) console.log(`    ✅ 含 ${label}`)
      }
      break
    } catch (err) {
      if (attempt === 4) console.log(`${ref}  ❌ ${err.message}`)
      else await sleep(3000)
    }
  }
}
