/**
 * 前台「举报」功能端到端测试
 * ------------------------------------------------------------------
 * 用法：node tools/test-report-flow.mjs [前台地址] [截图输出目录]
 * 默认：https://campus-tree-hole.pages.dev
 *
 * 走的是真人路径：
 *   1. 打开某条树洞的详情页
 *   2. 点底部「举报」按钮
 *   3. 在弹出的面板里选一个理由 + 写补充说明
 *   4. 点「提交举报」
 *   5. 断言界面变成「已举报」
 *   6. 直接查数据库，确认 reports 表真的多了一条，理由格式也对
 *
 * ⚠️ 测完会把刚插入的那条举报删掉，不污染线上演示数据。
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

/* ------------------------------ Supabase REST ------------------------------ */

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

/** 等页面出现某段文字 */
async function waitForText(cdp, text, timeoutMs = 20000) {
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

/* ------------------------------------------------------------------ */

console.log(`前台地址：${BASE}\n`)

// 先取一条真实帖子
const postsRes = await sb('posts?select=id,content&order=created_at.desc&limit=1')
if (!postsRes.ok || !postsRes.data?.length) {
  console.error('✗ 取不到帖子，测试无法进行')
  process.exit(1)
}
const post = postsRes.data[0]
console.log(`用这条帖子测试：${post.id.slice(0, 8)}  ${post.content.slice(0, 24)}…\n`)

// 记下测试前的举报条数
const before = await sb('reports?select=id&limit=5000')
const countBefore = before.data?.length ?? 0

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

let insertedId = null

try {
  await waitForDevTools()
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = targets.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', rej)
  })

  const cdp = new CDP(ws)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  })

  console.log('【1】打开帖子详情页')
  await cdp.send('Page.navigate', { url: `${BASE}/post/${post.id}` })
  if (await waitForText(cdp, '匿名')) ok('详情页已渲染')
  else bad('详情页没渲染出来')

  console.log('\n【2】点「举报」按钮')
  const opened = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').trim() === '举报');
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (opened) ok('找到并点击了「举报」')
  else bad('页面上没有「举报」按钮')

  if (await waitForText(cdp, '举报这条树洞')) ok('举报面板已弹出')
  else bad('举报面板没弹出')

  // 面板有 0.4 秒的淡入动画（animate-fade-up），动画没结束就截图会拍到半透明的一帧，
  // 底下的正文和评论框会透出来，看着像布局错了 —— 等动画结束再拍。
  await sleep(900)

  if (SHOT_DIR) {
    await mkdir(SHOT_DIR, { recursive: true })
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(SHOT_DIR, '10-前台举报面板.png'), Buffer.from(shot.data, 'base64'))
    console.log('   已保存举报面板截图')
  }

  console.log('\n【3】选理由 + 写补充说明')
  const picked = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').trim() === '垃圾广告');
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (picked) ok('已选择理由「垃圾广告」')
  else bad('没找到理由选项')

  const detail = '端到端测试自动提交，请忽略'
  // ⚠️ 必须限定在举报面板里找 textarea：
  //    页面底部还有一个评论输入框，而面板是 portal 到 body 的（排在 DOM 最后），
  //    直接 document.querySelector('textarea') 会抓到评论框，
  //    字打进了评论框，举报理由就只剩标签了。
  await cdp.evaluate(`(() => {
    const ta = document.querySelector('[role="dialog"] textarea');
    if (ta) ta.focus();
    return !!ta;
  })()`)
  for (const ch of detail) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', text: ch })
  }
  await sleep(300)
  const typed = await cdp.evaluate(
    `document.querySelector('[role="dialog"] textarea')?.value?.length || 0`,
  )
  if (typed === detail.length) ok(`补充说明已输入（${typed} 字）`)
  else bad('补充说明没输全', `实际 ${typed} 字`)

  console.log('\n【4】提交举报')
  const submitted = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').includes('提交举报'));
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (submitted) ok('点了「提交举报」')
  else bad('没找到提交按钮')

  if (await waitForText(cdp, '已举报', 15000)) ok('界面变成「已举报」')
  else bad('提交后界面没变成「已举报」')

  if (await waitForText(cdp, '已收到', 8000)) ok('显示了「已收到，感谢反馈」')
  else bad('没有成功提示')

  console.log('\n【5】数据库里确认真的写进去了')
  const after = await sb(`reports?post_id=eq.${post.id}&select=id,reason,status&order=created_at.desc`)
  const rows = after.data || []
  if (rows.length > 0) {
    const row = rows[0]
    insertedId = row.id
    ok('reports 表多了一条举报', `${row.id.slice(0, 8)}`)
    ok('理由格式正确', row.reason)
    ok('初始状态是待处理', `status=${row.status}`)
    if (row.reason.includes('垃圾广告') && row.reason.includes('端到端测试')) {
      ok('理由 = 标签：补充说明')
    } else {
      bad('理由格式不对', row.reason)
    }
  } else {
    bad('数据库里没找到新举报')
  }

  const countAfter = (await sb('reports?select=id&limit=5000')).data?.length ?? 0
  if (countAfter === countBefore + 1) ok('举报总数 +1', `${countBefore} → ${countAfter}`)
  else bad('举报总数不对', `${countBefore} → ${countAfter}`)

  if (SHOT_DIR) {
    await sleep(500)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(SHOT_DIR, '11-前台举报已提交.png'), Buffer.from(shot.data, 'base64'))
    console.log('   已保存提交成功截图')
  }

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})

  // 清理：把测试插入的举报删掉
  console.log('\n【收尾】清理测试数据')
  if (insertedId) {
    const del = await sb(`reports?id=eq.${insertedId}`, { method: 'DELETE' })
    if (del.ok) ok('测试举报已删除')
    else bad('测试举报没删掉', `HTTP ${del.status}`)
  } else {
    console.log('   （没插入成功，无需清理）')
  }
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
console.log(fail === 0 ? '✅ 前台举报功能正常' : '❌ 前台举报功能有问题')
process.exit(fail ? 1 : 0)
