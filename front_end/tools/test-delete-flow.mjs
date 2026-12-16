/**
 * 前台「删除自己的树洞」端到端测试
 * ------------------------------------------------------------------
 * 用法：node tools/test-delete-flow.mjs [前台地址] [截图输出目录]
 * 默认：https://campus-tree-hole.pages.dev
 *
 * 走的是真人路径：
 *   1. 打开发帖页，真的敲一段文字，发布
 *   2. 跳到新帖子的详情页，断言右上角出现「⋯」
 *   3. 点「⋯」，断言菜单里有「编辑」和「删除」
 *   4. 用「编辑」改掉正文，断言正文真的变了
 *   5. 用「删除」删掉它，断言跳回广场、数据库里也没了
 *   6. 打开「我的树洞」页，断言这条已经不在列表里
 *
 * ⚠️ 全程用自己发的那条测试帖，不会碰到演示数据。
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9800 + Math.floor(Math.random() * 150)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE = (process.argv[2] || 'https://campus-tree-hole.pages.dev').replace(/\/$/, '')
const SHOT_DIR = process.argv[3] || ''

const SUPABASE_URL = 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let pass = 0
let fail = 0
const ok = (n, e = '') => { pass += 1; console.log(`  ✓ ${n}${e ? '  ' + e : ''}`) }
const bad = (n, e = '') => { fail += 1; console.log(`  ✗ ${n}${e ? '  ' + e : ''}`) }

async function sb(pathname, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    ...init,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { ok: res.ok, status: res.status, data }
}

/* --------------------------------- CDP ---------------------------------- */

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data)
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id)
        this.pending.delete(m.id)
        if (m.error) reject(new Error(JSON.stringify(m.error)))
        else resolve(m.result)
      }
    })
  }
  send(method, params = {}) {
    this.id += 1
    const id = this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    return r?.result?.value
  }
}

async function waitForDevTools() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (res.ok) return await res.json()
    } catch {}
    await sleep(250)
  }
  throw new Error('DevTools 未就绪')
}

async function waitForText(cdp, text, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const hit = await cdp.evaluate(
      `(document.body.innerText || '').includes(${JSON.stringify(text)})`,
    )
    if (hit) return true
    await sleep(300)
  }
  return false
}

/**
 * 等页面真正加载完
 * ------------------------------------------------------------------
 * ⚠️ 国内访问 Cloudflare pages.dev 首次建连经常要 5~7 秒，
 *    bundle 下载完之前 document.readyState 还停在 interactive，
 *    这时候 body 是空的，断言全会误判成失败。
 *    所以必须等到 complete，不能只 sleep 一下就开始断言。
 */
async function waitForLoad(cdp, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = await cdp.evaluate('document.readyState')
    if (state === 'complete') return true
    await sleep(400)
  }
  return false
}

/**
 * 预热连接
 * ------------------------------------------------------------------
 * 浏览器第一次连 Cloudflare 要握手 + 下载 470KB 的 bundle，
 * 冷启动可能要十几秒。先在 Node 里把首页和 bundle 拉一遍，
 * 让 DNS、TLS 和 HTTP 连接都热起来，浏览器打开就快得多。
 */
async function warmUp() {
  try {
    const html = await (await fetch(`${BASE}/`)).text()
    const paths = [...new Set(html.match(/\/assets\/[^"']+\.(js|css)/g) || [])]
    for (const p of paths) {
      await fetch(new URL(p, BASE)).catch(() => {})
    }
    console.log(`   预热完成（${paths.length} 个资源）`)
  } catch (e) {
    console.log(`   预热失败（不影响测试）：${e.message}`)
  }
}

/* ------------------------------------------------------------------ */

console.log(`前台地址：${BASE}\n`)

const stamp = Date.now()
const CONTENT = `【删除功能验收】${stamp} 这条待会会被删掉`
const EDITED = `【删除功能验收】${stamp} 这条被改过`

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${USER_DATA_DIR}`,
    '--window-size=390,844',
    '--hide-scrollbars',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

/** 测试帖子的 id（从地址栏拿） */
let postId = null
/**
 * 浏览器这次会话的身份串
 * ⚠️ 声明在 try 外面 —— 收尾清理在 finally 里要用它，
 *    声明在 try 内部的话，测试中途失败时 finally 会撞上 TDZ 报错，
 *    把真正的失败原因盖掉。
 */
let ownerId = ''
/** CDP 连接（收尾清理时要用，声明在 try 外面避免 TDZ 报错） */
let cdp = null

try {
  await waitForDevTools()
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = targets.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', rej)
  })

  cdp = new CDP(ws)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  })

  console.log('【1】打开发帖页并真的发一条')
  await warmUp()
  await cdp.send('Page.navigate', { url: `${BASE}/create` })
  await waitForLoad(cdp)
  if (await waitForText(cdp, '投递到树洞')) ok('发帖页已渲染')
  else bad('发帖页没渲染出来')

  await cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea');
    if (ta) ta.focus();
    return !!ta;
  })()`)
  for (const ch of CONTENT) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', text: ch })
  }
  await sleep(300)

  const typed = await cdp.evaluate(`document.querySelector('textarea')?.value?.length || 0`)
  if (typed === CONTENT.length) ok(`正文已输入（${typed} 字）`)
  else bad('正文没输全', `实际 ${typed} 字`)

  const sent = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').includes('投递到树洞'));
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (sent) ok('点了「投递到树洞」')
  else bad('没找到发布按钮')

  // 发布后应该跳到详情页
  let url = ''
  for (let i = 0; i < 40; i += 1) {
    url = await cdp.evaluate('location.pathname')
    if (url.includes('/post/')) break
    await sleep(300)
  }
  postId = url.split('/post/')[1] || null
  if (postId) ok(`已跳到新帖详情页`, url)
  else bad('发布后没跳到详情页', url)

  if (postId) {
    const row = await sb(`posts?id=eq.${postId}&select=id,content`)
    if (row.ok && row.data?.length) ok('数据库里确实多了一条帖子')
    else bad('数据库里没找到新帖子')
  }

  console.log('\n【2】右上角出现「⋯」菜单')
  await sleep(1800)
  const hasDots = await cdp.evaluate(
    `!!document.querySelector('button[aria-label="更多操作"]')`,
  )
  if (hasDots) ok('自己发的帖子上出现了「⋯」按钮')
  else bad('没找到「⋯」按钮')

  console.log('\n【3】点开菜单')
  await cdp.evaluate(`(() => {
    const btn = document.querySelector('button[aria-label="更多操作"]');
    if (btn) btn.click();
    return !!btn;
  })()`)
  await sleep(400)

  const menu = await cdp.evaluate(`(() => {
    const items = Array.from(document.querySelectorAll('[role="menuitem"]'))
      .map(el => (el.innerText || '').trim());
    return items.join(',');
  })()`)
  if (menu.includes('编辑') && menu.includes('删除')) ok('菜单里有「编辑」和「删除」', menu)
  else bad('菜单内容不对', menu)

  if (SHOT_DIR) {
    await mkdir(SHOT_DIR, { recursive: true })
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(SHOT_DIR, '12-前台帖子操作菜单.png'), Buffer.from(shot.data, 'base64'))
    console.log('   已保存菜单截图')
  }

  console.log('\n【4】用「编辑」改正文')
  await cdp.evaluate(`(() => {
    const item = Array.from(document.querySelectorAll('[role="menuitem"]'))
      .find(el => (el.innerText || '').trim() === '编辑');
    if (item) item.click();
    return !!item;
  })()`)
  if (await waitForText(cdp, '编辑这条树洞')) ok('编辑弹层已打开')
  else bad('编辑弹层没打开')

  await cdp.evaluate(`(() => {
    const ta = document.querySelector('[role="dialog"] textarea');
    if (ta) { ta.focus(); ta.value = ''; }
    return !!ta;
  })()`)
  for (const ch of EDITED) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', text: ch })
  }
  await sleep(300)

  const saved = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('[role="dialog"] button'))
      .find(b => (b.innerText || '').trim() === '保存');
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (saved) ok('点了「保存」')
  else bad('没找到保存按钮')

  await sleep(1500)
  const shown = await cdp.evaluate(`(document.body.innerText || '').includes('这条被改过')`)
  if (shown) ok('页面上的正文已经变了')
  else bad('页面正文没更新')

  const row2 = await sb(`posts?id=eq.${postId}&select=content`)
  if (row2.data?.[0]?.content?.includes('这条被改过')) ok('数据库里的正文也变了')
  else bad('数据库正文没更新', row2.data?.[0]?.content)

  console.log('\n【5】用「删除」删掉它')
  // 删之前先拍「我的树洞」——
  // 这时候列表里正好有这一条，能拍到真实内容（而不是空状态）
  if (SHOT_DIR) {
    await cdp.send('Page.navigate', { url: `${BASE}/my` })
    await waitForLoad(cdp)
    await sleep(1800)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(SHOT_DIR, '14-前台我的树洞.png'), Buffer.from(shot.data, 'base64'))
    console.log('   已保存我的树洞截图')
    // 回到详情页继续测删除
    await cdp.send('Page.navigate', { url: `${BASE}/post/${postId}` })
    await waitForLoad(cdp)
    await sleep(1500)
  }

  await cdp.evaluate(`(() => {
    const btn = document.querySelector('button[aria-label="更多操作"]');
    if (btn) btn.click();
    return !!btn;
  })()`)
  await sleep(400)
  await cdp.evaluate(`(() => {
    const item = Array.from(document.querySelectorAll('[role="menuitem"]'))
      .find(el => (el.innerText || '').trim() === '删除');
    if (item) item.click();
    return !!item;
  })()`)

  if (await waitForText(cdp, '删除这条树洞？')) ok('删除确认弹层已弹出')
  else bad('删除确认弹层没弹出')

  if (SHOT_DIR) {
    await sleep(900)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(SHOT_DIR, '13-前台删除确认.png'), Buffer.from(shot.data, 'base64'))
    console.log('   已保存删除确认截图')
  }

  const confirmed = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('[role="dialog"] button'))
      .find(b => (b.innerText || '').includes('确认删除'));
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (confirmed) ok('点了「确认删除」')
  else bad('没找到确认删除按钮')

  await sleep(2000)
  const backHome = await cdp.evaluate('location.pathname')
  if (backHome === '/') ok('删除后跳回了树洞广场', backHome)
  else bad('删除后没跳回广场', backHome)

  console.log('\n【6】数据库里确认真的删掉了')
  const gone = await sb(`posts?id=eq.${postId}&select=id`)
  if (!gone.data?.length) ok('帖子已从数据库消失')
  else bad('帖子还在库里')

  console.log('\n【7】「我的树洞」页')
  await cdp.send('Page.navigate', { url: `${BASE}/my` })
  await waitForLoad(cdp)
  await sleep(1500)
  const myText = await cdp.evaluate(`(document.body.innerText || '')`)
  if (!myText.includes('这条被改过')) ok('「我的树洞」里已经没有这条了')
  else bad('「我的树洞」里还留着这条')

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})

  console.log('\n【收尾】清理测试数据')
  if (postId) {
    // ⚠️ 必须带上浏览器的身份串来删：
    //    数据库权限收紧之后（posts 的删除只认「本人」或后台特权通道），
    //    不带 x-owner-id 的裸请求会被行级安全挡掉 ——
    //    返回 204 看着像成功，实际一行都没删，测试帖就残留在库里了。
    if (!ownerId && cdp) {
      ownerId = await cdp.evaluate(`localStorage.getItem('shudong_owner_id') || ''`)
    }
    const del = await sb(`posts?id=eq.${postId}`, {
      method: 'DELETE',
      headers: ownerId ? { 'x-owner-id': ownerId } : {},
    })
    // 再查一次确认真的删掉了（不靠状态码，靠事实）
    const check = await sb(`posts?id=eq.${postId}&select=id`)
    if (del.ok && !check.data?.length) ok('测试帖子已删除')
    else {
      bad('测试帖子没删掉', `HTTP ${del.status}`)
      console.log('   提示：可以跑 node tools/cleanup-test-posts.mjs 走后台通道清残留')
    }
  } else {
    console.log('   （没发成功，无需清理）')
  }
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
console.log(fail === 0 ? '✅ 前台删除功能正常' : '❌ 前台删除功能有问题')
process.exit(fail ? 1 : 0)
