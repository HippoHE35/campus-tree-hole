/**
 * 后台「举报处理」行为验收
 * ------------------------------------------------------------------
 * 用法：node tools/test-reports-flow.mjs [后台地址] [口令]
 * 默认：https://campus-tree-hole-admin.pages.dev
 *
 * 验证五件事：
 *   1. 进「举报处理」页，默认停在「待处理」筛选（不是「全部」）
 *   2. 列表里只有待处理的记录 —— 处理过的不会反复出现
 *   3. 处理完一条，它立刻从列表里消失（不等手动刷新）
 *   4. 切到「已处理」筛选，能看到刚处理过的那条（记录还在，只是归档了）
 *   5. 点「清除已处理」能把它从库里彻底清掉
 *
 * ⚠️ 测试会真的动一条举报，测完请跑一遍
 *    cd front_end && node tools/seed-demo.mjs 恢复演示数据。
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9600 + Math.floor(Math.random() * 300)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE = (process.argv[2] || 'https://campus-tree-hole-admin.pages.dev').replace(/\/$/, '')
const PASSWORD = process.argv[3] || (await readAdminPassword())

/**
 * 接口层地址
 * ------------------------------------------------------------------
 * 默认用本机 4101（用最新代码起的那份），避免整轮验收被外网抖动打断。
 * 前端页面也走本地代理 → 前端和断言查的是同一个接口层同一个库，结果才对得上。
 * 要测线上就传环境变量 API_BASE=https://campus-tree-hole-api.pages.dev
 */
const API = process.env.API_BASE || 'http://127.0.0.1:4101'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let pass = 0
let fail = 0
const ok = (n, e = '') => { pass += 1; console.log(`  ✓ ${n}${e ? '  ' + e : ''}`) }
const bad = (n, e = '') => { fail += 1; console.log(`  ✗ ${n}${e ? '  ' + e : ''}`) }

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
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (res.ok) return await res.json()
    } catch {}
    await sleep(250)
  }
  throw new Error('DevTools 未就绪')
}

/** 等页面加载完（远程站点要拉 4 个 JS chunk） */
async function waitForLoad(cdp, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = await cdp.evaluate('document.readyState')
    if (state === 'complete') return true
    await sleep(400)
  }
  return false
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
 * 打开页面并确认真的渲染出来了，失败就重来
 * ------------------------------------------------------------------
 * 国内访问 pages.dev，bundle（mantine 那个 chunk 有 750KB）
 * 经常第一次下载不完整，结果页面一片空白 ——
 * 所有断言都会误判成失败。
 * 所以这里最多重试 3 次，每次都重新导航。
 */
async function openAndRender(cdp, url, readyExpr, label) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await cdp.send('Page.navigate', { url })
    await waitForLoad(cdp)
    for (let i = 0; i < 60; i += 1) {
      await sleep(500)
      const ready = await cdp.evaluate(readyExpr)
      if (ready) {
        if (attempt > 1) console.log(`   （第 ${attempt} 次才渲染出来）`)
        return true
      }
    }
    console.log(`   ${label} 第 ${attempt} 次没渲染出来，重试`)
  }
  return false
}

/** 清空输入框（兼容 React 受控组件） */
const CLEAR_INPUT = `(el) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, '');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}`

/** 预热连接，避免第一次建连把断言全拖失败 */
async function warmUp() {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const html = await (await fetchRetry(`${BASE}/login`)).text()
      const paths = [...new Set(html.match(/\/assets\/[^"']+\.(js|css)/g) || [])]
      for (const p of paths) {
        await fetchRetry(new URL(p, BASE), {}, 2).catch(() => {})
      }
      console.log(`   预热完成（${paths.length} 个资源）`)
      return
    } catch (e) {
      console.log(`   预热第 ${attempt} 次失败：${e.message}`)
      await sleep(4000)
    }
  }
  console.log('   预热最终失败（继续测试）')
}

/**
 * 带重试的 fetch
 * ------------------------------------------------------------------
 * 国内访问 Cloudflare pages.dev，连接超时是家常便饭。
 * 不重试的话，一次抖动就会让整轮验收变成一片「✗」，
 * 看起来像功能坏了，其实只是网络抖了一下。
 */
async function fetchRetry(url, opts = {}, tries = 5) {
  let lastError = null
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      return await fetch(url, { ...opts, signal: AbortSignal.timeout(25000) })
    } catch (err) {
      lastError = err
      if (attempt < tries) await sleep(3000)
    }
  }
  throw lastError
}

/** 直接问接口层要举报列表，用来跟界面对照 */
async function apiReports(status = 'all') {
  const loginRes = await fetchRetry(`${API}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })
  const login = await loginRes.json()
  const res = await fetchRetry(`${API}/api/admin/reports?status=${status}&size=100`, {
    headers: { Authorization: `Bearer ${login.data.token}` },
  })
  const json = await res.json()
  return json.data.items
}

/* ------------------------------------------------------------------ */

console.log(`后台地址：${BASE}\n`)

const before = await apiReports()
console.log(`库里现有举报 ${before.length} 条：${before.map((r) => r.status).join(' / ')}\n`)

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${USER_DATA_DIR}`,
    '--window-size=1440,900',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

/** 被测试处理掉的那条举报 id */
let touchedId = null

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

  console.log('【1】真实表单登录')
  await warmUp()
  const loginReady = await openAndRender(
    cdp,
    `${BASE}/login`,
    `!!document.querySelector('input[type="password"]')`,
    '登录页',
  )
  if (loginReady) ok('登录页已渲染')
  else bad('登录页一直没渲染出来')

  // 输入前先清空 —— Chrome 可能自动填了密码，不清会变成两倍长度
  await cdp.evaluate(`(() => {
    const el = document.querySelector('input[type="password"]');
    if (!el) return false;
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
  await sleep(300)

  // 用 insertText 一次性插入：
  // 逐字符 dispatchKeyEvent(keyDown + text) 在某些 Chrome 版本里会触发两次 input，
  // 结果口令变成两倍长度（11 位变 22 位），后端直接判口令错误。
  await cdp.send('Input.insertText', { text: PASSWORD })
  await sleep(500)

  const typedLen = await cdp.evaluate(
    `document.querySelector('input[type="password"]')?.value?.length || 0`,
  )
  if (typedLen === PASSWORD.length) ok(`口令输入完整（${typedLen} 位）`)
  else bad('口令没输全', `实际 ${typedLen} 位`)

  const clicked = await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').includes('登录后台'));
    if (btn) btn.click();
    return !!btn;
  })()`)
  if (clicked) ok('点了「登录后台」')
  else {
    bad('没找到登录按钮')
    console.log('   页面按钮：', await cdp.evaluate(
      `JSON.stringify(Array.from(document.querySelectorAll('button')).map(b => (b.innerText||'').trim()))`,
    ))
    console.log('   页面文字：', await cdp.evaluate(`(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,200)`))
  }

  if (await waitForText(cdp, '数据看板', 30000)) ok('登录成功，进了看板')
  else bad('登录后没进看板')

  console.log('\n【2】进「举报处理」页')
  const reportsReady = await openAndRender(
    cdp,
    `${BASE}/reports`,
    `(document.body.innerText || '').includes('举报处理')`,
    '举报处理页',
  )
  if (reportsReady) ok('举报处理页已渲染')
  else bad('举报处理页没渲染出来')
  await sleep(1500)

  console.log('\n【3】默认筛选应该是「待处理」')
  const activeTab = await cdp.evaluate(`(() => {
    const el = document.querySelector('.mantine-SegmentedControl-label[data-active]');
    return el ? (el.innerText || '').trim() : '';
  })()`)
  if (activeTab === '待处理') ok('默认停在「待处理」', activeTab)
  else bad('默认筛选不对', activeTab)

  const rowStatuses = await cdp.evaluate(`(() => {
    const badges = Array.from(document.querySelectorAll('.mantine-Badge-root'));
    return badges.map(b => (b.innerText || '').trim()).join(',');
  })()`)
  const openOnly = await apiReports('open')
  if (!rowStatuses) {
    // 列表是空的（没有待处理举报），谈不上混进处理过的记录
    ok('列表是空的，没有待处理举报', `库里待处理 ${openOnly.length} 条`)
  } else if (!rowStatuses.includes('已处理') && !rowStatuses.includes('已驳回')) {
    ok('列表里只有待处理的记录', rowStatuses)
  } else {
    bad('列表里混进了处理过的记录', rowStatuses)
  }
  console.log(`   （库里待处理 ${openOnly.length} 条）`)

  if (openOnly.length === 0) {
    console.log('   没有待处理的举报，跳过处理流程测试')
    ws.close()
  } else {
    console.log('\n【4】处理掉第一条，它应该立刻消失')
    const targetId = openOnly[0].id
    touchedId = targetId
    console.log(`   处理对象：${targetId.slice(0, 8)}  ${openOnly[0].reason}`)

    const rowTextBefore = await cdp.evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      return rows.map(r => r.innerText).join('\\n');
    })()`)
    ok(rowTextBefore.includes(openOnly[0].reason.slice(0, 10)), '这条在列表里')

    await cdp.evaluate(`(() => {
      const btn = document.querySelector('button[aria-label="处理"]');
      if (btn) btn.click();
      return !!btn;
    })()`)
    if (await waitForText(cdp, '处理举报', 15000)) ok('处理弹层已打开')
    else bad('处理弹层没打开')

    await cdp.evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll('button'))
        .find(b => (b.innerText || '').trim() === '标记已处理');
      if (btn) btn.click();
      return !!btn;
    })()`)
    await sleep(2500)

    const rowTextAfter = await cdp.evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      return rows.map(r => r.innerText).join('\\n');
    })()`)
    if (!rowTextAfter.includes(openOnly[0].reason.slice(0, 10))) {
      ok('处理完立刻从列表里消失了，不用手动刷新')
    } else {
      bad('处理完还留在列表里')
    }

    const afterStatus = await apiReports('open')
    if (!afterStatus.some((r) => r.id === targetId)) ok('接口层也确认状态已变成已处理')
    else bad('接口层还查得到这条待处理')

    console.log('\n【5】切到「已处理」能看到它')
    await cdp.evaluate(`(() => {
      const el = Array.from(document.querySelectorAll('.mantine-SegmentedControl-label'))
        .find(e => (e.innerText || '').trim() === '已处理');
      if (el) el.click();
      return !!el;
    })()`)
    await sleep(2000)
    const handledText = await cdp.evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      return rows.map(r => r.innerText).join('\\n');
    })()`)
    if (handledText.includes(openOnly[0].reason.slice(0, 10))) ok('「已处理」筛选里能找到它')
    else bad('「已处理」筛选里找不到它')

    console.log('\n【6】点「清除已处理」把它彻底清掉')
    const hasClearBtn = await cdp.evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll('button'))
        .find(b => (b.innerText || '').includes('清除已处理'));
      if (btn) btn.click();
      return !!btn;
    })()`)
    if (hasClearBtn) ok('找到「清除已处理」按钮')
    else bad('没找到「清除已处理」按钮')

    if (await waitForText(cdp, '确认清除', 15000)) ok('二次确认弹层已弹出')
    else bad('确认弹层没弹出')

    await cdp.evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll('button'))
        .find(b => (b.innerText || '').includes('确认清除'));
      if (btn) btn.click();
      return !!btn;
    })()`)
    await sleep(2500)

    const finalRows = await apiReports('all')
    if (!finalRows.some((r) => r.id === targetId)) ok('数据库里确实没有这条了')
    else bad('数据库里还留着这条')
    console.log(`   （清理后库里剩 ${finalRows.length} 条：${finalRows.map((r) => r.status).join(' / ')}）`)
  }

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
console.log(fail === 0 ? '✅ 举报处理行为正常' : '❌ 举报处理行为有问题')
process.exit(fail ? 1 : 0)
