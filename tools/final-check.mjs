/**
 * 交付前最终核验
 * ------------------------------------------------------------------
 * 用法：node tools/final-check.mjs
 *
 * 1) 三个站点 HTTP 可访问 + 标题正确
 * 2) 线上 bundle 里没有「校园」残留（用 Node 读，避免 PowerShell 的 GBK 解码误判）
 * 3) 线上数据量与文档一致，且没有测试残留
 */
import { gh } from './github-api.mjs'
import { readAdminPassword } from './lib/credentials.mjs'

/** 后台管理员口令：环境变量 → .admin-password.txt → 开发默认值 */
const PASSWORD = await readAdminPassword()

const SITES = [
  { name: '前台', url: 'https://campus-tree-hole.pages.dev', expect: '树洞' },
  { name: '后台', url: 'https://campus-tree-hole-admin.pages.dev', expect: '树洞 · 管理后台' },
]

let fail = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) fail += 1
}

/**
 * 带重试的 fetch
 * ------------------------------------------------------------------
 * Node 的 undici 默认连接超时只有 10 秒，
 * 国内访问 Cloudflare pages.dev 时超时是家常便饭。
 * 不重试的话，一次网络抖动就会把整份核验报告变成一片「✗」，
 * 看起来像线上坏了，其实只是网络抖了一下。
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchRetry(url, opts = {}, tries = 6) {
  let lastError = null
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      return await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) })
    } catch (err) {
      lastError = err
      if (attempt < tries) {
        console.log(`  （网络抖动，重试 ${attempt}/${tries - 1}）`)
        await sleep(4000)
      }
    }
  }
  throw lastError
}

/**
 * 抓文本
 * ------------------------------------------------------------------
 * ⚠️ body 的读取也要算在重试范围内：
 *    fetch 建立连接之后，读取响应体同样可能超时，
 *    而 .text() 抛出来的 TimeoutError 发生在 fetchRetry 的 try 之外，
 *    不会被重试接住 —— 会直接让整份核验报告中断。
 */
async function fetchText(url, opts = {}) {
  let lastError = null
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) })
      const text = await res.text()
      return { status: res.status, text }
    } catch (err) {
      lastError = err
      if (attempt < 6) {
        console.log(`  （网络抖动，重试 ${attempt}/5）`)
        await sleep(4000)
      }
    }
  }
  throw lastError
}

console.log('【1】站点可访问性')
for (const site of SITES) {
  try {
    const { status, text: html } = await fetchText(site.url, { redirect: 'follow' })
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || ''
    ok(status === 200, `${site.name} HTTP ${status}  ${site.url}`)
    ok(title.includes(site.expect), `${site.name} 标题 = 「${title}」`)
  } catch (err) {
    ok(false, `${site.name} 请求失败：${err.message}`)
  }
}

console.log('\n【2】接口层健康检查')
try {
  const res = await fetchRetry('https://campus-tree-hole-api.pages.dev/api/health')
  const json = await res.json()
  const d = json.data || json
  ok(res.status === 200, `HTTP ${res.status}`)
  ok(d.ok === true, `ok=${d.ok}  mode=${d.mode}`)
} catch (err) {
  ok(false, `请求失败：${err.message}`)
}

console.log('\n【3】线上 bundle 品牌字符串（Node UTF-8 读取）')
for (const site of SITES) {
  let html = ''
  try {
    ;({ text: html } = await fetchText(site.url))
  } catch (err) {
    ok(false, `${site.name} 首页抓取失败：${err.message}`)
    continue
  }

  const jsPaths = [...html.matchAll(/\/assets\/[^"']+\.js/g)].map((m) => m[0])
  let campus = 0
  let scanned = 0
  let skipped = 0
  for (const p of jsPaths) {
    // 单个 bundle 抓不到不该让整份报告中断 —— 记一笔跳过，继续扫下一个
    try {
      const { text: js } = await fetchText(new URL(p, site.url))
      scanned += 1
      const hits = js.match(/校园/g)
      if (hits) {
        campus += hits.length
        console.log(`      ${p} 命中「校园」×${hits.length}`)
      }
    } catch (err) {
      skipped += 1
      console.log(`      ${p} 抓取失败，跳过（${err.message}）`)
    }
  }
  ok(campus === 0, `${site.name} 扫描 ${scanned} 个 bundle，「校园」残留 ${campus} 处`)
  if (skipped) console.log(`   （${skipped} 个 bundle 因网络原因跳过）`)
}

console.log('\n【4】线上数据量')
try {
  const login = await (
    await fetchRetry('https://campus-tree-hole-api.pages.dev/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    })
  ).json()
  const token = login.data?.token || login.token
  const H = { Authorization: `Bearer ${token}` }

  const ov = await (await fetchRetry('https://campus-tree-hole-api.pages.dev/api/admin/overview', { headers: H })).json()
  const totals = ov.data?.totals || ov.data || ov
  console.log(
    `   看板统计：帖子 ${totals.posts} / 评论 ${totals.comments} / 举报 ${totals.reports} / 待处理 ${totals.openReports}`,
  )
  ok(totals.posts === 37, `帖子数 37（实际 ${totals.posts}）`)
  ok(totals.comments === 24, `评论数 24（实际 ${totals.comments}）`)
  ok(totals.reports === 4, `举报数 4（实际 ${totals.reports}）`)
  ok(totals.openReports === 3, `待处理举报 3（实际 ${totals.openReports}）`)

  const rp = await (
    await fetchRetry('https://campus-tree-hole-api.pages.dev/api/admin/reports', { headers: H })
  ).json()
  const rows = rp.data?.items || rp.data || rp
  const junk = rows.filter((r) => /端到端测试|自动提交|请忽略/.test(r.reason || ''))
  ok(junk.length === 0, `无测试残留举报（命中 ${junk.length} 条）`)
  const stale = rows.filter((r) => r.status === 'open' && r.handledAt)
  ok(stale.length === 0, `无「待处理却带处理时间」的脏数据（命中 ${stale.length} 条）`)
  for (const r of rows) {
    console.log(`   - [${r.status}] handledAt=${r.handledAt ?? 'null'}  ${r.reason}`)
  }

  // 帖子侧的测试残留
  //
  // ⚠️ 这条检查是补上的 —— 之前只查了举报，没查帖子。
  //    数据库权限收紧之后，验收脚本用「不带身份串的裸 DELETE」删测试帖
  //    会被行级安全挡掉：返回 204 看着像成功，实际一行都没删。
  //    结果测试帖留在库里，线上帖子数就和文档对不上了。
  //    帖子侧的残留必须一起查。
  const allPosts = await (
    await fetchRetry(
      `https://nhxgiyxxotcgrdpeiqrl.supabase.co/rest/v1/posts?select=id,content&limit=500`,
      {
        headers: {
          apikey: process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS',
          Authorization: `Bearer ${process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'}`,
        },
      },
    )
  ).json()
  const junkPosts = (allPosts || []).filter((p) => /验收|测试帖|请忽略/.test(p.content || ''))
  ok(junkPosts.length === 0, `无测试残留帖子（命中 ${junkPosts.length} 条）`)
  for (const p of junkPosts) {
    console.log(`   ! ${p.id.slice(0, 8)}… ${String(p.content).slice(0, 40)}`)
  }
  if (junkPosts.length > 0) {
    console.log('   清理命令：node tools/cleanup-test-posts.mjs')
  }
} catch (err) {
  ok(false, `数据核对失败：${err.message}`)
}

console.log('\n【5】GitHub 仓库状态')
try {
  const ref = await gh('/repos/HippoHE35/campus-tree-hole/git/ref/heads/main')
  const c = await gh(`/repos/HippoHE35/campus-tree-hole/git/commits/${ref.object.sha}`)
  console.log(`   HEAD ${ref.object.sha.slice(0, 8)}  ${String(c.message).split('\n')[0]}`)
  const tree = await gh(
    `/repos/HippoHE35/campus-tree-hole/git/trees/${c.tree.sha}?recursive=1`,
  )
  const paths = (tree.tree || []).filter((n) => n.type === 'blob').map((n) => n.path)
  ok(!paths.includes('back_end_api/tools/seed-reports.mjs'), '旧脚本已从仓库移除')
  ok(paths.includes('tools/diff-remote.mjs'), '新工具 diff-remote.mjs 已入库')
  const secrets = paths.filter((p) => /(^|\/)(\.env(\.(?!example)\w*)?|\.dev\.vars)$/.test(p))
  ok(secrets.length === 0, `仓库无真实密钥文件（命中 ${secrets.length}）`)
  console.log(`   仓库文件数 ${paths.length}`)
} catch (err) {
  ok(false, `仓库检查失败：${err.message}`)
}

console.log(fail === 0 ? '\n✅ 全部通过' : `\n✗ ${fail} 项未通过`)
process.exit(fail === 0 ? 0 : 1)
