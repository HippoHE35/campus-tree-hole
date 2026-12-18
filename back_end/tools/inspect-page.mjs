/**
 * 页面自检工具（临时排查用）
 * ------------------------------------------------------------------
 * 用法：node tools/inspect-page.mjs <站点地址> [要访问的路径]
 * 输出：页面正文文字、localStorage 里的 token、浏览器控制台错误
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

/** 后台管理员口令：环境变量 → .admin-password.txt → 开发默认值 */
const PASSWORD = await readAdminPassword()

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9400 + Math.floor(Math.random() * 400)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE_URL = process.argv[2] || 'http://127.0.0.1:5100'
const TARGET_PATH = process.argv[3] || '/'
const API_BASE = process.env.API_BASE || 'http://127.0.0.1:4100'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForDevTools(retries = 40) {
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (res.ok) return
    } catch {
      /* 等 */
    }
    await sleep(250)
  }
  throw new Error('DevTools 未就绪')
}

const login = await fetch(`${API_BASE}/api/admin/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }),
})
const token = (await login.json()).data?.token

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${USER_DATA_DIR}`,
    '--window-size=1440,900',
    '--disable-gpu',
    '--no-first-run',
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

  let id = 0
  const pending = new Map()
  const consoleErrors = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(' '))
    }
    if (m.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description || ''))
    }
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id)
      pending.delete(m.id)
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
    }
  })
  const send = (method, params = {}) => {
    id += 1
    const current = id
    return new Promise((resolve, reject) => {
      pending.set(current, { resolve, reject })
      ws.send(JSON.stringify({ id: current, method, params }))
    })
  }
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    return r?.result?.value
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  // 先在同源下写入 token（必须等页面真正加载到目标源，否则会写进 about:blank 的存储）
  await send('Page.navigate', { url: `${BASE_URL}/login` })
  await sleep(1200)

  const targetOrigin = new URL(BASE_URL).origin
  let ready = false
  let seenOrigin = '(none)'
  for (let i = 0; i < 60; i += 1) {
    const origin = await evaluate('location.origin')
    seenOrigin = origin || '(empty)'
    if (origin === targetOrigin) {
      ready = true
      break
    }
    await sleep(250)
  }
  if (!ready) throw new Error(`页面没有加载到目标源 ${targetOrigin}（实际读到 ${seenOrigin}）`)

  const written = await evaluate(
    `localStorage.setItem('shudong_admin_token', ${JSON.stringify(token)}); localStorage.getItem('shudong_admin_token') ? 'ok' : 'failed'`,
  )
  if (written !== 'ok') throw new Error('token 写入 localStorage 失败')

  await send('Page.navigate', { url: `${BASE_URL}${TARGET_PATH}` })
  await sleep(4000)

  const info = await evaluate(`
    (() => {
      const out = {
        url: location.href,
        hasToken: !!localStorage.getItem('shudong_admin_token'),
        bodyText: document.body.innerText.slice(0, 700),
      }
      return JSON.stringify(out, null, 2)
    })()
  `)

  console.log('\n=== 页面状态 ===')
  console.log(info)
  console.log('\n=== 控制台错误 ===')
  console.log(consoleErrors.length ? consoleErrors.join('\n---\n') : '（无）')

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}
