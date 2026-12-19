/**
 * 检查线上站点的前端 bundle 里有没有某几个字符串
 * ------------------------------------------------------------------
 * 用法：
 *   node tools/check-live-bundle.mjs [站点地址] [要查的字符串…]
 *   node tools/check-live-bundle.mjs https://campus-tree-hole.pages.dev canEdit 最近删除
 *
 * 不传站点地址时，检查默认的前台 + 后台两个站点，用内置的功能清单。
 *
 * 为什么不能用 PowerShell 的 Invoke-WebRequest 来查：
 *   Windows PowerShell 5.1 默认按 ANSI(GBK) 解码响应体，
 *   打包后的 JS 里中文字符串会被解成乱码，Contains() 一律返回 False，
 *   看起来就像「没部署上去」。这里统一用 Node 按 UTF-8 读。
 *
 * ⚠️ 国内访问 pages.dev 会被重置（ECONNRESET），所有请求都带重试。
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 带重试的 fetch */
async function get(url, tries = 5) {
  let last = null
  for (let i = 1; i <= tries; i += 1) {
    try {
      // bundle 有 500KB 上下，国内网络下 25 秒经常不够，给到 60 秒
      const res = await fetch(url, { signal: AbortSignal.timeout(60000) })
      return res
    } catch (err) {
      last = err
      if (i < tries) await sleep(2500)
    }
  }
  throw last
}

/** 读一个 URL 的 UTF-8 文本 */
async function getText(url) {
  const res = await get(url)
  const buf = Buffer.from(await res.arrayBuffer())
  return buf.toString('utf8')
}

/** 默认要查的功能清单 */
const DEFAULT_MARKS = [
  'canEdit',
  '最近删除',
  'aria-modal',
  '恢复这条树洞',
  '已删除',
  '操作日志',
  'admin/audit',
]

const args = process.argv.slice(2)
let sites
let marks

if (args[0] && args[0].startsWith('http')) {
  sites = [args[0].replace(/\/$/, '')]
  marks = args.slice(1)
  if (!marks.length) marks = DEFAULT_MARKS
} else {
  sites = ['https://campus-tree-hole.pages.dev', 'https://campus-tree-hole-admin.pages.dev']
  marks = args.length ? args : DEFAULT_MARKS
}

let failed = 0

for (const BASE of sites) {
  console.log(`\n站点：${BASE}`)
  console.log(`要找：${marks.join(' / ')}\n`)

  let html
  try {
    html = await getText(BASE)
  } catch (err) {
    console.log(`❌ 站点打不开：${err.message}\n`)
    failed += 1
    continue
  }

  const jsPaths = [...html.matchAll(/src="([^"]*\.js)"/g)].map((m) => m[1])
  if (!jsPaths.length) {
    console.log('❌ 没在 HTML 里找到 JS 引用\n')
    failed += 1
    continue
  }

  let found = 0
  for (const p of jsPaths) {
    const url = p.startsWith('http') ? p : BASE + p
    let code
    try {
      code = await getText(url)
    } catch (err) {
      console.log(`  ${p}  ❌ 拉取失败：${err.message}`)
      continue
    }

    console.log(`  ${p}  （${code.length} 字节）`)
    for (const m of marks) {
      const hit = code.includes(m)
      if (hit) found += 1
      console.log(`     ${hit ? '✓' : '·'} ${m}`)
    }
    console.log('')
  }

  if (found === 0) {
    console.log('❌ 这个站点的 bundle 里一个关键字都没找到\n')
    failed += 1
  } else {
    console.log(`✅ 命中 ${found} 处\n`)
  }
}

process.exit(failed ? 1 : 0)
