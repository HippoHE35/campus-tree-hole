/**
 * 前台「找回之前发过的树洞」端到端测试
 * ------------------------------------------------------------------
 * 用法：node tools/test-recover-flow.mjs [前台地址]
 * 默认：https://campus-tree-hole.pages.dev
 *
 * 测的是什么：
 *   用户在「我的树洞」里看不到自己以前发过的帖子（换了设备 / 清了缓存 /
 *   发帖时还没有这个功能），要能把那条找回来，并且找回来之后还能删掉。
 *
 * 走的是真人路径：
 *   1. 用另一个「设备」的身份直接发一条树洞（模拟别人 / 另一台设备）
 *   2. 打开「我的树洞」，确认它是空的
 *   3. 点「找回来」→「按内容找」，真的敲关键词搜
 *   4. 勾选搜到的那条 → 认领
 *   5. 断言这条已经出现在「我的树洞」里
 *   6. 在「我的树洞」里把它删掉，断言数据库里也没了
 *   7. 再测一遍「按链接找」的路径
 *
 * ⚠️ 全程只动自己造出来的测试帖，不会碰演示数据。
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9600 + Math.floor(Math.random() * 150)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-recover-${process.pid}`)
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

async function waitForText(cdp, text, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const hit = await cdp.evaluate(`(document.body.innerText || '').includes(${JSON.stringify(text)})`)
    if (hit) return true
    await sleep(300)
  }
  return false
}

async function waitForLoad(cdp, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = await cdp.evaluate('document.readyState')
    if (state === 'complete') return true
    await sleep(400)
  }
  return false
}

/** 用一次真实输入事件把文字打进输入框 */
async function typeInto(cdp, selector, text) {
  const focused = await cdp.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (el) { el.focus(); el.value = ''; }
    return !!el;
  })()`)
  if (!focused) return false

  // Input.insertText 走的是真实文本插入 + input 事件，
  // React 的 onChange 一样能收到，而且不会像逐字符敲那样偶尔重复。
  await cdp.send('Input.insertText', { text })
  await sleep(300)
  return true
}

/** 点一个 innerText 完全匹配的按钮 */
async function clickByText(cdp, text, scope = 'button') {
  return cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll(${JSON.stringify(scope)}))
      .find(b => (b.innerText || '').trim() === ${JSON.stringify(text)});
    if (btn) btn.click();
    return !!btn;
  })()`)
}

/* ------------------------------------------------------------------ */

console.log(`前台地址：${BASE}\n`)

const stamp = Date.now()
/** 搜索关键词 —— 用随机戳保证每次都不一样，搜出来只有自己造的那条 */
const KEYWORD = `找回验收${stamp}`
const CONTENT_A = `【找回验收】${KEYWORD} 这条是别的设备发的`
const CONTENT_B = `【链接验收】${stamp} 这条靠链接收回来`

/** 造出来的两条帖子 id */
let postA = null
let postB = null
/**
 * 浏览器这次会话的身份串（localStorage 的 shudong_owner_id）
 *
 * ⚠️ 必须声明在 try 外面：
 *    收尾的清理逻辑在 finally 里要用它，
 *    如果声明在 try 块内部，测试在中途失败时 finally 会撞上
 *    「变量还没初始化」的 TDZ 报错，把真正的失败原因盖掉。
 */
let ownerId = ''
/** CDP 连接（收尾清理时要用，声明在 try 外面避免 TDZ 报错） */
let cdp = null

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

try {
  // ---- 造数据：用另一个身份直接插一条帖子（模拟另一台设备发的）----
  console.log('【准备】造两条「别的设备发的」树洞')
  const made = await sb('posts', {
    method: 'POST',
    headers: {
      Prefer: 'return=representation',
      'x-owner-id': `other-device-${stamp}-aaaaaaaaaaaaaaaa`,
    },
    body: JSON.stringify({ content: CONTENT_A }),
  })
  if (made.ok && made.data?.[0]?.id) {
    postA = made.data[0].id
    ok('造出第一条测试帖', postA)
  } else {
    bad('造第一条测试帖失败', JSON.stringify(made.data))
  }

  const made2 = await sb('posts', {
    method: 'POST',
    headers: {
      Prefer: 'return=representation',
      'x-owner-id': `other-device-${stamp}-bbbbbbbbbbbbbbbb`,
    },
    body: JSON.stringify({ content: CONTENT_B }),
  })
  if (made2.ok && made2.data?.[0]?.id) {
    postB = made2.data[0].id
    ok('造出第二条测试帖', postB)
  } else {
    bad('造第二条测试帖失败', JSON.stringify(made2.data))
  }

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

  console.log('\n【1】打开「我的树洞」')
  await cdp.send('Page.navigate', { url: `${BASE}/my` })
  await waitForLoad(cdp)
  await sleep(1500)

  const emptyText = await cdp.evaluate(`document.body.innerText || ''`)
  if (emptyText.includes('这里还没有你的树洞')) ok('「我的树洞」是空的（符合预期）')
  else bad('「我的树洞」不是空的，可能有残留数据')
  if (emptyText.includes('找回来')) ok('页面上有「找回来」入口')
  else bad('没找到「找回来」入口')

  console.log('\n【2】展开「找回来」→ 切到「按内容找」')
  const opened = await clickByText(cdp, '之前发的树洞不在这儿？把它找回来')
  if (opened) ok('点开了「找回来」')
  else bad('没找到「找回来」按钮')

  await sleep(400)
  const switched = await clickByText(cdp, '按内容找')
  if (switched) ok('切到「按内容找」')
  else bad('没找到「按内容找」')

  console.log('\n【3】敲关键词搜索')
  const typed = await typeInto(cdp, 'input[placeholder^="比如"]', KEYWORD)
  if (typed) ok('关键词已输入')
  else bad('没找到搜索输入框')

  const inputValue = await cdp.evaluate(
    `document.querySelector('input[placeholder^="比如"]')?.value || ''`,
  )
  if (inputValue === KEYWORD) ok('输入框里的内容是对的', inputValue)
  else bad('输入框内容不对', inputValue)

  const searched = await clickByText(cdp, '搜索')
  if (searched) ok('点了「搜索」')
  else bad('没找到搜索按钮')

  if (await waitForText(cdp, KEYWORD, 20000)) ok('搜到了那条树洞')
  else bad('没搜到那条树洞')

  console.log('\n【4】勾选并认领')
  const checked = await cdp.evaluate(`(() => {
    const box = document.querySelector('input[type="checkbox"]');
    if (!box) return 'no-checkbox';
    box.click();
    return 'clicked';
  })()`)
  if (checked === 'clicked') ok('勾上了第一条结果')
  else bad('没找到结果里的勾选框', String(checked))

  await sleep(300)
  const claimBtnText = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').includes('认领选中的'));
    return btn ? (btn.innerText || '').trim() : '';
  })()`)
  if (claimBtnText.includes('1')) ok('认领按钮上的计数是对的', claimBtnText)
  else bad('认领按钮计数不对', claimBtnText)

  const claimed = await clickByText(cdp, claimBtnText)
  if (claimed) ok('点了认领')
  else bad('没找到认领按钮')

  await sleep(2500)
  const claimMsg = await cdp.evaluate(`document.body.innerText || ''`)
  if (claimMsg.includes('认领了') || claimMsg.includes('已记在这台设备上')) {
    ok('认领有明确的回执', claimMsg.match(/.{0,20}(认领了|已记在这台设备上).{0,40}/)?.[0] || '')
  } else {
    bad('认领之后没有回执提示')
  }

  console.log('\n【5】断言它进了「我的树洞」')
  const inList = await cdp.evaluate(
    `Array.from(document.querySelectorAll('li')).some(li => (li.innerText || '').includes(${JSON.stringify(KEYWORD)}))`,
  )
  if (inList) ok('「我的树洞」列表里出现这条了')
  else bad('「我的树洞」列表里没有这条')

  // 数据库侧：归属表建好之后，这里应该能查到归属
  //
  // ⚠️ 必须带上浏览器的身份串去查：
  //    post_owners 开了行级安全，只允许「本人」读到自己那一行。
  //    不带 x-owner-id 的话，查询会返回空数组 ——
  //    那是权限在正确工作，不是数据没写进去。
  //    身份串从浏览器 localStorage 里取（shudong_owner_id）。
  ownerId = await cdp.evaluate(`localStorage.getItem('shudong_owner_id') || ''`)
  if (ownerId) ok('读到浏览器身份串', `${ownerId.slice(0, 8)}…`)
  const ownerRow = await sb(`post_owners?post_id=eq.${postA}&select=post_id`, {
    headers: ownerId ? { 'x-owner-id': ownerId } : {},
  })
  if (ownerRow.ok && ownerRow.data?.length) ok('数据库里已经登记了归属（RLS 放行，说明确实写进去了）')
  else {
    const missing = /could not find the table|PGRST205|schema cache/i.test(
      JSON.stringify(ownerRow.data),
    )
    if (missing) ok('归属表还没建（本机已记下，等数据库升级后自动补登记）')
    else bad('数据库里没有归属记录', JSON.stringify(ownerRow.data))
  }

  // 反向验证：换个身份串查，同一条记录就看不到了（证明 RLS 真的生效）
  if (ownerId) {
    const otherView = await sb(`post_owners?post_id=eq.${postA}&select=post_id`, {
      headers: { 'x-owner-id': 'somebody-else-000000000000' },
    })
    if (otherView.ok && !otherView.data?.length) ok('换身份串就查不到（行级安全确实生效）')
    else bad('换身份串还能查到归属，权限没生效', JSON.stringify(otherView.data))
  }

  if (SHOT_DIR) {
    await mkdir(SHOT_DIR, { recursive: true })
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(SHOT_DIR, '15-前台找回之前发过的.png'), Buffer.from(shot.data, 'base64'))
    console.log('   已保存找回截图')
  }

  console.log('\n【6】测「按链接找」')
  await clickByText(cdp, '按链接找')
  await sleep(500)
  const linkTyped = await typeInto(cdp, 'input[placeholder^="https://"]', `${BASE}/post/${postB}`)
  if (linkTyped) ok('帖子链接已输入')
  else bad('没找到链接输入框')

  const linkBtn = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').trim() === '收进来');
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (linkBtn) ok('点了「收进来」')
  else bad('没找到「收进来」按钮')

  await sleep(2500)
  const linkMsg = await cdp.evaluate(`document.body.innerText || ''`)
  if (linkMsg.includes('已收进')) ok('链接导入有回执')
  else bad('链接导入没有回执')

  const bothIn = await cdp.evaluate(
    `Array.from(document.querySelectorAll('li')).some(li => (li.innerText || '').includes('链接验收'))`,
  )
  if (bothIn) ok('链接导入的那条也进了列表')
  else bad('链接导入的那条没进列表')

  console.log('\n【7】在「我的树洞」里删掉它们')
  const deleted = await cdp.evaluate(`(() => {
    const li = Array.from(document.querySelectorAll('li'))
      .find(el => (el.innerText || '').includes(${JSON.stringify(KEYWORD)}));
    if (!li) return 'no-item';
    const btn = Array.from(li.querySelectorAll('button'))
      .find(b => (b.innerText || '').trim() === '删除');
    if (btn) { btn.click(); return 'clicked'; }
    return 'no-button';
  })()`)
  if (deleted === 'clicked') ok('点了「删除」')
  else bad('没找到列表里的删除按钮', String(deleted))

  if (await waitForText(cdp, '删除这条树洞？', 8000)) ok('删除确认弹层弹出来了')
  else bad('删除确认弹层没弹出')

  const confirmed = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('[role="dialog"] button'))
      .find(b => (b.innerText || '').includes('确认删除'));
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (confirmed) ok('点了「确认删除」')
  else bad('没找到确认删除按钮')

  await sleep(2500)
  const goneFromList = await cdp.evaluate(
    `!Array.from(document.querySelectorAll('li')).some(li => (li.innerText || '').includes(${JSON.stringify(KEYWORD)}))`,
  )
  if (goneFromList) ok('列表里已经没有这条了')
  else bad('列表里还留着这条')

  const goneFromDb = await sb(`posts?id=eq.${postA}&select=id`)
  if (!goneFromDb.data?.length) ok('数据库里也已经删掉了')
  else bad('数据库里还留着这条')

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})

  console.log('\n【收尾】清理测试数据')
  for (const id of [postA, postB]) {
    if (!id) continue

    // ⚠️ 必须带上浏览器的身份串来删：
    //    数据库权限收紧之后（posts 的删除只认「本人」或后台特权通道），
    //    不带 x-owner-id 的裸请求会被行级安全挡掉 ——
    //    返回 204 看着像成功，实际一行都没删，测试帖就残留在库里了。
    const del = await sb(`posts?id=eq.${id}`, {
      method: 'DELETE',
      headers: ownerId ? { 'x-owner-id': ownerId } : {},
    })

    // 再查一次确认真的删掉了（不靠状态码，靠事实）
    const check = await sb(`posts?id=eq.${id}&select=id`)
    const reallyGone = !check.data?.length

    if (del.ok && reallyGone) ok(`测试帖已删除 ${id.slice(0, 8)}…`)
    else {
      bad(`测试帖没删掉 ${id.slice(0, 8)}…`, `HTTP ${del.status}`)
      console.log('   提示：可以跑 node tools/cleanup-test-posts.mjs 走后台通道清残留')
    }
  }
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
console.log(fail === 0 ? '✅ 「找回之前发过的」功能正常' : '❌ 「找回之前发过的」功能有问题')
process.exit(fail ? 1 : 0)
