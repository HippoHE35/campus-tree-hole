/**
 * 检查线上后台站点的前端 bundle 里有没有某几个字符串
 * ------------------------------------------------------------------
 * 用法：node tools/check-live-bundle.mjs [站点地址]
 *
 * 为什么不能用 PowerShell 的 Invoke-WebRequest 来查：
 *   Windows PowerShell 5.1 默认按 ANSI(GBK) 解码响应体，
 *   打包后的 JS 里中文字符串会被解成乱码，Contains() 一律返回 False，
 *   看起来就像「没部署上去」。这里统一用 Node 按 UTF-8 读。
 */
const BASE = (process.argv[2] || 'https://campus-tree-hole-admin.pages.dev').replace(/\/$/, '')

/** 要找的字符串 */
const MARKS = ['立即刷新', '每 30 秒自动更新', '数据快照于', '最后刷新', '刷新']

console.log(`站点：${BASE}\n`)

const html = await (await fetch(BASE)).text()
const jsPaths = [...html.matchAll(/src="([^"]*\.js)"/g)].map((m) => m[1])

if (!jsPaths.length) {
  console.log('❌ 没在 HTML 里找到 JS 引用')
  process.exit(1)
}

let found = 0
for (const p of jsPaths) {
  const url = p.startsWith('http') ? p : BASE + p
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer())
  const code = buf.toString('utf8')

  console.log(`${p}  （${buf.length} 字节）`)
  for (const m of MARKS) {
    const hit = code.includes(m)
    if (hit) found += 1
    console.log(`   ${hit ? '✓' : '·'} ${m}`)
  }
  console.log('')
}

console.log(found > 0 ? '✅ 新代码已上线' : '❌ 线上还是旧版本')
process.exit(found > 0 ? 0 : 1)
