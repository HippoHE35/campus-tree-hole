/**
 * 登录失败提示验证脚本
 * ------------------------------------------------------------------
 * 用法：node tools/test-login-error.mjs <站点地址>
 *
 * 场景：接口地址没配 / Worker 没部署 → 接口返回 HTML 而不是 JSON。
 *       验证后台能给出**明确的错误提示**，而不是静默失败或一直转圈。
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

/** 后台管理员口令：环境变量 → .admin-password.txt → 开发默认值 */
const PASSWORD = await readAdminPassword()

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9600 + Math.floor(Math.random() * 300)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE_URL = process.argv[2] || 'http://127.0.0.1:5100'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForDevTools(retries = 60) {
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
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.text)
    return r?.result?.value
  }

  await send('Page.enable')
  await send('Runtime.enable')

  await send('Page.navigate', { url: `${BASE_URL}/login` })
  await sleep(3000)

  const origin = await evaluate('location.origin')
  console.log(`\n页面源站: ${origin}`)
  console.log(`目标源站: ${new URL(BASE_URL).origin}`)

  // 填口令并提交
  await evaluate(`
    (() => {
      const input = document.querySelector('input[type="password"]')
      if (!input) return 'no-input'
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, PASSWORD)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return 'filled'
    })()
  `)
  await sleep(400)

  await evaluate(`
    (() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('登录后台'))
      if (!btn) return 'no-button'
      btn.click()
      return 'clicked'
    })()
  `)
  await sleep(3500)

  const bodyText = await evaluate('document.body.innerText.slice(0, 900)')

  console.log('\n=== 提交登录后页面显示的内容 ===')
  console.log(bodyText)

  const hasClearError = /不是 JSON|VITE_API_BASE|接口地址/i.test(bodyText)
  console.log('\n=== 判定 ===')
  console.log(hasClearError ? '✓ 给出了明确的错误提示（不再静默转圈）' : '✗ 没有明确提示，仍需检查')

  ws.close()
  process.exit(hasClearError ? 0 : 1)
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}
