/**
 * 检查线上 bundle 里有没有这一轮的新代码
 * 用法：node tools/check-live-features.mjs
 *
 * 为什么要有这个：
 *   「构建成功」不等于「线上跑的是新代码」。
 *   Cloudflare Pages 是 Git 集成自动构建的，偶尔会构建失败或者部署到旧版本，
 *   这时候页面看起来完全正常 —— 只是少了个功能。
 *   所以直接去线上把 bundle 拉下来，搜关键字。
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
        res.on('end', () => resolve({ status: res.statusCode, body: data }))
      },
    )
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
  })
}

const CHECKS = [
  {
    name: '前台',
    url: 'https://campus-tree-hole.pages.dev',
    marks: [
      ['认领降权（canEdit）', 'canEdit'],
      ['软删除文案', '最近删除'],
      ['弹层无障碍 aria-modal', 'aria-modal'],
      ['焦点管理 focusin', 'focusin'],
      ['恢复入口', '恢复这条树洞'],
      ['弹层组件 Dialog', 'aria-labelledby'],
    ],
  },
  {
    name: '后台',
    url: 'https://campus-tree-hole-admin.pages.dev',
    marks: [
      ['已删除筛选', '已删除'],
      ['恢复操作', '恢复'],
      ['操作日志页', '操作日志'],
      ['审计接口调用', 'admin/audit'],
      ['软删除提示', '仅隐藏'],
    ],
  },
]

let fail = 0

for (const check of CHECKS) {
  let bundle = ''
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const html = (await get(check.url)).body
      const srcs = [...html.matchAll(/src="\/([^"]+\.js)"/g)].map((m) => m[1])
      bundle = html
      for (const src of srcs) {
        try {
          bundle += (await get(`${check.url}/${src}`)).body
        } catch {
          /* 单个 chunk 拿不到就跳过 */
        }
      }
      break
    } catch (err) {
      if (attempt === 4) {
        console.log(`✗ ${check.name} 拿不到：${err.message}`)
        fail += 1
      }
      await sleep(3000)
    }
  }

  if (!bundle) continue
  console.log(`\n=== ${check.name}（bundle ${bundle.length} 字节） ===`)
  for (const [label, needle] of check.marks) {
    const hit = bundle.includes(needle)
    console.log(`  ${hit ? '✅' : '❌'} ${label}`)
    if (!hit) fail += 1
  }
}

console.log('')
console.log(fail === 0 ? '✅ 线上代码已经是最新' : `❌ ${fail} 项对不上（线上可能还是旧版本）`)
process.exit(fail ? 1 : 0)
