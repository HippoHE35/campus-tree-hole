/**
 * 快速诊断：打开某个页面，看渲染结果和 console 报错
 * 用法：node tools/diagnose-page.mjs <路径> [宽度] [高度]
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { tmpdir } from 'node:os'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9800 + Math.floor(Math.random() * 150)
const USER_DATA_DIR = path.join(tmpdir(), `diag-edge-${process.pid}`)
const BASE = 'https://campus-tree-hole.pages.dev'
const TARGET = process.argv[2] || '/'
const W = Number(process.argv[3] || 390)
const H = Number(process.argv[4] || 844)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.logs = []
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data)
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id)
        this.pending.delete(m.id)
        if (m.error) reject(new Error(JSON.stringify(m.error)))
        else resolve(m.result)
      }
      if (m.method === 'Runtime.consoleAPICalled') {
        this.logs.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
      }
      if (m.method === 'Runtime.exceptionThrown') {
        this.logs.push('[异常] ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text))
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
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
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

const edge = spawn(EDGE, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${USER_DATA_DIR}`,
  `--window-size=${W},${H}`,
  '--hide-scrollbars',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  'about:blank',
], { stdio: 'ignore' })

try {
  await waitForDevTools()
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = targets.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })

  const cdp = new CDP(ws)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true })

  await cdp.send('Page.navigate', { url: BASE + TARGET })

  // 等页面彻底加载完（网络慢的时候要等久一点）
  for (let i = 0; i < 60; i += 1) {
    const state = await cdp.evaluate('document.readyState')
    if (state === 'complete') break
    await sleep(500)
  }
  await sleep(2500)

  console.log('URL   :', await cdp.evaluate('location.href'))
  console.log('标题  :', await cdp.evaluate('document.title'))
  console.log('ready :', await cdp.evaluate('document.readyState'))
  console.log('正文长度:', await cdp.evaluate('(document.body.innerText||"").length'))
  console.log('正文前 200 字:\n---\n' + (await cdp.evaluate('(document.body.innerText||"").slice(0,200)')) + '\n---')
  console.log('「⋯」按钮:', await cdp.evaluate(`!!document.querySelector('button[aria-label="更多操作"]')`))
  console.log('「我的树洞」链接:', await cdp.evaluate(`!!Array.from(document.querySelectorAll('a')).find(a => (a.innerText||'').includes('我的树洞'))`))
  console.log('\nconsole 输出:')
  for (const l of cdp.logs.slice(0, 20)) console.log('  ', l)
  if (!cdp.logs.length) console.log('   （无）')

  ws.close()
} finally {
  edge.kill()
}
