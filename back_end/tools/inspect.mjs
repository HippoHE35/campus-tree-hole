/**
 * 后台页面 DOM 诊断脚本（临时排查用）
 * 用法：node tools/inspect.mjs
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

/** 后台管理员口令：环境变量 → .admin-password.txt → 开发默认值 */
const PASSWORD = await readAdminPassword()

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9335
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE_URL = process.argv[2] || 'http://127.0.0.1:5100'
const API_BASE = 'http://127.0.0.1:4100'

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
const token = (await login.json()).data.token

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
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })

  await send('Page.navigate', { url: `${BASE_URL}/login` })
  await sleep(1500)
  await evaluate(`localStorage.setItem('shudong_admin_token', ${JSON.stringify(token)}); true`)
  await send('Page.navigate', { url: `${BASE_URL}/posts` })
  await sleep(4000)

  const report = await evaluate(`
    (() => {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      return JSON.stringify({
        rowCount: rows.length,
        firstRows: rows.slice(0, 3).map(tr => Array.from(tr.children).map(td => ({
          text: td.innerText.trim().slice(0, 22),
          hasImg: !!td.querySelector('img'),
          imgSrc: td.querySelector('img')?.getAttribute('src')?.slice(0, 60) || null,
          imgOk: td.querySelector('img') ? (() => { const i = td.querySelector('img'); return i.complete && i.naturalWidth > 0 })() : null,
        }))),
        consoleErrors: window.__errors || [],
      }, null, 2);
    })()
  `)
  console.log(report)
  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}
