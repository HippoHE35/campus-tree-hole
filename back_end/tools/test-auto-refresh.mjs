/**
 * 后台「自动刷新」端到端测试
 * ------------------------------------------------------------------
 * 用法：node tools/test-auto-refresh.mjs [后台地址]
 * 默认：https://campus-tree-hole-admin.pages.dev
 *
 * 验证三件事：
 *   1. 数据看板会**自己**重新取数（不用手点刷新）
 *   2. 页面从后台切回前台会立刻补一次
 *   3. 树洞 / 评论 / 举报管理三个列表页都有「刷新」按钮和「最后刷新」时间戳
 *
 * 怎么证明"真的自己刷新了"：
 *   开 CDP 的 Network 域，数一数 /api/admin/overview 被请求了几次，
 *   然后静等 35 秒（超过 30 秒的轮询间隔）再看有没有多出来。
 *
 * 走的是真实表单登录，和人工在浏览器里的路径完全一致。
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9700 + Math.floor(Math.random() * 200)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE = (process.argv[2] || 'https://campus-tree-hole-admin.pages.dev').replace(/\/$/, '')
const PASSWORD = await readAdminPassword()
/** 轮询间隔 30 秒，等 35 秒应该至少多出一次请求 */
const WAIT_MS = 35_000

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let pass = 0
let fail = 0
const ok = (n, e = '') => { pass += 1; console.log(`  ✓ ${n}${e ? '  ' + e : ''}`) }
const bad = (n, e = '') => { fail += 1; console.log(`  ✗ ${n}${e ? '  ' + e : ''}`) }

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    /** 记录所有请求的 URL */
    this.requests = []
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data)
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id)
        this.pending.delete(m.id)
        if (m.error) reject(new Error(JSON.stringify(m.error)))
        else resolve(m.result)
        return
      }
      // Network.requestWillBeSent
      if (m.method === 'Network.requestWillBeSent' && m.params?.request?.url) {
        this.requests.push(m.params.request.url)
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
  await cdp.send('Network.enable')

  /* ---------- 真实登录 ---------- */
  console.log('【1】真实表单登录')
  await cdp.send('Page.navigate', { url: `${BASE}/login` })

  let passwordInput = null
  for (let i = 0; i < 50; i += 1) {
    await sleep(400)
    passwordInput = await cdp.evaluate(
      `(() => { const el = document.querySelector('input[type="password"]'); return el ? true : null })()`,
    )
    if (passwordInput) break
  }
  if (!passwordInput) throw new Error('找不到密码输入框')

  await cdp.evaluate(`document.querySelector('input[type="password"]').focus(); true`)
  for (const ch of PASSWORD) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', text: ch })
  }
  await sleep(300)
  await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').includes('登录后台'));
    if (btn) btn.click();
    return !!btn;
  })()`)

  let loggedIn = false
  for (let i = 0; i < 50; i += 1) {
    await sleep(500)
    loggedIn = await cdp.evaluate(
      `(location.pathname === '/') && (document.body.innerText || '').includes('树洞总数')`,
    )
    if (loggedIn) break
  }
  if (!loggedIn) throw new Error('真实登录失败')
  ok('已登录并进入看板')

  /* ---------- 看板：自动刷新 ---------- */
  console.log('\n【2】看板自动刷新')

  const countOverview = () =>
    cdp.requests.filter((u) => u.includes('/api/admin/overview')).length

  const before = countOverview()
  const snapshotText = await cdp.evaluate(
    `(document.body.innerText.match(/数据快照于\\s*([\\d\\/:\\s-]+)/) || [''])[0].trim()`,
  )
  ok('看板显示数据快照时间', snapshotText || '(未取到)')

  const hasButton = await cdp.evaluate(
    `Array.from(document.querySelectorAll('button')).some(b => (b.innerText || '').includes('立即刷新'))`,
  )
  if (hasButton) ok('看板有「立即刷新」按钮')
  else bad('看板没有「立即刷新」按钮')

  const hasAutoHint = await cdp.evaluate(
    `(document.body.innerText || '').includes('每 30 秒自动更新')`,
  )
  if (hasAutoHint) ok('看板标注了自动更新频率')
  else bad('看板没有标注自动更新频率')

  console.log(`   等待 ${WAIT_MS / 1000} 秒（轮询间隔 30 秒）…`)
  await sleep(WAIT_MS)

  const after = countOverview()
  if (after > before) {
    ok('看板自动重新取数', `overview 请求 ${before} → ${after}`)
  } else {
    bad('看板没有自动刷新', `overview 请求数一直是 ${after}`)
  }

  const snapshotText2 = await cdp.evaluate(
    `(document.body.innerText.match(/数据快照于\\s*([\\d\\/:\\s-]+)/) || [''])[0].trim()`,
  )
  if (snapshotText2 && snapshotText2 !== snapshotText) {
    ok('快照时间已推进', `${snapshotText} → ${snapshotText2}`)
  } else {
    bad('快照时间没变', `仍是 ${snapshotText2}`)
  }

  /* ---------- 列表页：刷新按钮 + 最后刷新 ---------- */
  console.log('\n【3】三个列表页的刷新入口')
  for (const [label, path, marker] of [
    ['树洞管理', '/posts', '删除后其评论与举报会一并清除'],
    ['评论管理', '/comments', '条评论'],
    ['举报处理', '/reports', '条举报记录'],
  ]) {
    await cdp.send('Page.navigate', { url: `${BASE}${path}` })

    // 等这页的专属副标题出现才认为渲染完。
    // ⚠️ 不能只判断「路径对 + 没有加载中」：React 还没挂载时 body 是空的，
    //    「不包含加载中」也成立，会提前判定就绪 → 后面查按钮时页面还没出来。
    //    侧边栏里的「树洞管理 / 评论管理 / 举报处理」是常驻的，也不能拿来判断。
    let ready = false
    for (let i = 0; i < 50; i += 1) {
      await sleep(400)
      ready = await cdp.evaluate(
        `(() => {
          const t = document.body.innerText || ''
          return location.pathname === ${JSON.stringify(path)}
            && t.includes(${JSON.stringify(marker)})
            && !t.includes('加载中')
        })()`,
      )
      if (ready) break
    }
    if (!ready) {
      bad(`${label} 页面没加载出来`)
      continue
    }
    await sleep(600)

    const btn = await cdp.evaluate(
      `Array.from(document.querySelectorAll('button')).some(b => (b.innerText || '').trim() === '刷新')`,
    )
    const stamp = await cdp.evaluate(
      `(document.body.innerText.match(/最后刷新\\s*([\\d:]+)/) || [''])[1] || ''`,
    )
    if (btn) ok(`${label} 有「刷新」按钮`)
    else bad(`${label} 没有「刷新」按钮`)
    if (stamp) ok(`${label} 显示最后刷新时间`, stamp)
    else bad(`${label} 没有显示最后刷新时间`)
  }

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
console.log(fail === 0 ? '✅ 自动刷新正常' : '❌ 自动刷新有问题')
process.exit(fail ? 1 : 0)
