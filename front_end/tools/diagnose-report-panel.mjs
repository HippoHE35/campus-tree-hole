/**
 * 诊断：打开举报面板，量一下它的实际位置和计算样式
 * 用法：node tools/diagnose-report-panel.mjs [前台地址]
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9860 + Math.floor(Math.random() * 100)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE = (process.argv[2] || 'https://campus-tree-hole.pages.dev').replace(/\/$/, '')

const SUPABASE_URL = 'https://nhxgiyxxotcgrdpeiqrl.supabase.co'
const SUPABASE_KEY = 'sb_publishable_kduIZWp0GnOr_3A1Thy95Q_caI3XKlS'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const posts = await (
  await fetch(`${SUPABASE_URL}/rest/v1/posts?select=id&order=created_at.desc&limit=1`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  })
).json()
const postId = posts[0].id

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
    'about:blank',
  ],
  { stdio: 'ignore' },
)

try {
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (r.ok) break
    } catch {}
    await sleep(250)
  }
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

  await cdp.send('Page.navigate', { url: `${BASE}/post/${postId}` })
  await sleep(4000)

  await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').trim() === '举报');
    if (btn) btn.click();
    return !!btn;
  })()`)
  await sleep(1500)

  const info = await cdp.evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return { found: false };
    const sheet = dialog.lastElementChild;
    const cs = getComputedStyle(dialog);
    const ss = getComputedStyle(sheet);
    const dr = dialog.getBoundingClientRect();
    const sr = sheet.getBoundingClientRect();
    return {
      found: true,
      viewport: { w: innerWidth, h: innerHeight },
      scrollY,
      dialog: {
        className: dialog.className,
        position: cs.position,
        inset: [cs.top, cs.right, cs.bottom, cs.left].join(' '),
        display: cs.display,
        alignItems: cs.alignItems,
        rect: { x: dr.x, y: dr.y, w: dr.width, h: dr.height },
      },
      sheet: {
        className: sheet.className,
        position: ss.position,
        display: ss.display,
        opacity: ss.opacity,
        transform: ss.transform,
        background: ss.backgroundColor,
        rect: { x: sr.x, y: sr.y, w: sr.width, h: sr.height },
      },
    };
  })()`)

  console.log(JSON.stringify(info, null, 2))
  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}
