/**
 * 后台「令牌失效」体验测试
 * ------------------------------------------------------------------
 * 用法：node tools/test-session-expired.mjs <后台地址>
 * 默认：http://127.0.0.1:5100
 *
 * 模拟真实故障：浏览器里存着一个失效的 token（服务端换了密钥），
 * 打开后台时接口返回 401。
 *
 * 期望行为（修复后）：
 *   1. 不停留在「看板加载失败」的红框上
 *   2. 自动跳回 /login
 *   3. 登录页给出「登录状态已失效」的提示
 *   4. 重新输入口令能正常登录并回到看板
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9500 + Math.floor(Math.random() * 400)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE = (process.argv[2] || 'http://127.0.0.1:5100').replace(/\/$/, '')
const PASSWORD = process.argv[3] || (await readAdminPassword())
const API = process.env.API_BASE || 'http://127.0.0.1:4100'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

let pass = 0
let fail = 0
const ok = (n, e = '') => { pass += 1; console.log(`  ✓ ${n}${e ? '  ' + e : ''}`) }
const bad = (n, e = '') => { fail += 1; console.log(`  ✗ ${n}${e ? '  ' + e : ''}`) }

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

  console.log('【1】先正常登录一次，确认基线是通的')
  const login = await fetch(`${API}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })
  if (!login.ok) {
    bad('接口层登录失败，测试无法继续', `HTTP ${login.status}`)
    throw new Error('baseline login failed')
  }
  const realToken = (await login.json()).data.token
  ok('接口层登录正常')

  console.log('\n【2】往 localStorage 里塞一个失效的 token')
  await cdp.send('Page.navigate', { url: `${BASE}/login` })
  await sleep(2000)
  await cdp.evaluate(
    `localStorage.setItem('shudong_admin_token', 'stale.token.value.1234567890'); true`,
  )
  ok('已写入失效 token')

  console.log('\n【3】打开看板（接口会返回 401）')
  await cdp.send('Page.navigate', { url: `${BASE}/` })
  await sleep(4000)

  const state = await cdp.evaluate(`JSON.stringify({
    url: location.pathname,
    text: document.body.innerText.slice(0, 400),
  })`)
  const parsed = JSON.parse(state)

  console.log('\n【4】检查行为')
  if (parsed.url === '/login') {
    ok('已自动跳回 /login', `当前路径 ${parsed.url}`)
  } else {
    bad('没有跳回登录页', `当前路径 ${parsed.url}`)
  }

  if (parsed.text.includes('登录状态已失效')) {
    ok('登录页给出了「登录状态已失效」提示')
  } else {
    bad('登录页缺少失效提示', parsed.text.replace(/\n/g, ' ').slice(0, 120))
  }

  if (parsed.text.includes('看板加载失败')) {
    bad('仍然停留在「看板加载失败」红框上')
  } else {
    ok('不再停留在「看板加载失败」红框上')
  }

  console.log('\n【5】重新登录能不能用')
  await cdp.evaluate(`localStorage.removeItem('shudong_admin_token'); true`)
  await cdp.send('Page.navigate', { url: `${BASE}/login` })
  await sleep(2000)
  const hasInput = await cdp.evaluate(
    `!!document.querySelector('input[type="password"]')`,
  )
  if (hasInput) {
    ok('登录表单正常显示')
    await cdp.evaluate(
      `localStorage.setItem('shudong_admin_token', ${JSON.stringify(realToken)}); true`,
    )
    await cdp.send('Page.navigate', { url: `${BASE}/` })
    await sleep(4500)
    const after = await cdp.evaluate(`JSON.stringify({
      url: location.pathname,
      hasNumber: /树洞总数\\s*\\d+/.test(document.body.innerText.replace(/\\n/g,' ')),
      text: document.body.innerText.slice(0, 160),
    })`)
    const p2 = JSON.parse(after)
    if (p2.url === '/' && p2.hasNumber) ok('用新 token 能正常进看板并拿到数据')
    else bad('重新登录后看板仍不正常', p2.text.replace(/\n/g, ' ').slice(0, 120))
  } else {
    bad('没找到登录输入框')
  }

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
process.exit(fail === 0 ? 0 : 1)
