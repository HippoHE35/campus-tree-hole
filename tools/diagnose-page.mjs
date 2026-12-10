/**
 * CDP 诊断：打开页面并回报 console 报错 + 失败的网络请求
 * ------------------------------------------------------------------
 * 用法：node tools/diagnose-page.mjs <url> [等待毫秒]
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9800 + Math.floor(Math.random() * 400)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const URL_TO_TEST = process.argv[2]
const WAIT = Number(process.argv[3] || 6000)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.events = []
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data)
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id)
        this.pending.delete(m.id)
        if (m.error) reject(new Error(JSON.stringify(m.error)))
        else resolve(m.result)
      } else if (m.method) {
        this.events.push(m)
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
  await cdp.send('Log.enable')
  await cdp.send('Network.enable')

  await cdp.send('Page.navigate', { url: URL_TO_TEST })
  await sleep(WAIT)

  const info = await cdp.send('Runtime.evaluate', {
    expression:
      'JSON.stringify({ url: location.href, title: document.title, text: document.body.innerText.slice(0,900), htmlLen: document.body.innerHTML.length })',
    returnByValue: true,
  })
  console.log('=== 页面 ===')
  console.log(info.result.value)

  console.log('\n=== console / 页面错误 ===')
  const logs = cdp.events.filter(
    (e) =>
      e.method === 'Runtime.consoleAPICalled' ||
      e.method === 'Runtime.exceptionThrown' ||
      e.method === 'Log.entryAdded',
  )
  if (!logs.length) console.log('（无）')
  for (const e of logs) {
    if (e.method === 'Runtime.consoleAPICalled') {
      const text = (e.params.args || [])
        .map((a) => a.value ?? a.description ?? a.unserializableValue ?? '')
        .join(' ')
      console.log(`[${e.params.type}] ${String(text).slice(0, 400)}`)
    } else if (e.method === 'Runtime.exceptionThrown') {
      const d = e.params.exceptionDetails
      console.log(`[exception] ${d.text} ${d.exception?.description || ''}`.slice(0, 400))
    } else {
      console.log(`[log:${e.params.entry.level}] ${e.params.entry.text}`.slice(0, 400))
    }
  }

  console.log('\n=== 网络请求（supabase / api 相关）===')
  const reqs = cdp.events.filter((e) => e.method === 'Network.responseReceived')
  if (!reqs.length) console.log('（无）')
  for (const e of reqs) {
    const u = e.params.response.url
    if (!/supabase|api\/|workers\.dev|pages\.dev/.test(u)) continue
    console.log(`  HTTP ${e.params.response.status}  ${e.params.response.mimeType}  ${u.slice(0, 150)}`)
  }

  console.log('\n=== 失败请求 ===')
  const failed = cdp.events.filter((e) => e.method === 'Network.loadingFailed')
  if (!failed.length) console.log('（无）')
  for (const e of failed) console.log(`  ${e.params.errorText}  ${e.params.type}`)

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}
