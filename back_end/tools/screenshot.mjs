/**
 * 后台截图工具（CDP）
 * ------------------------------------------------------------------
 * 用法：node tools/screenshot.mjs <输出目录> [站点地址] [宽] [高]
 * 作用：启动无头 Edge，自动登录后台，逐页截图
 *
 * 依赖：Node 24 自带的全局 WebSocket，无需 puppeteer
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
// 用随机调试端口：上一轮的 Edge 进程可能还没退干净，抢占固定端口会连到旧实例
const PORT = 9300 + Math.floor(Math.random() * 600)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const API_BASE = process.env.API_BASE || 'http://127.0.0.1:4100'
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123456'

/** 要截图的页面 */
const PAGES = [
  { name: '01-登录页.png', path: '/login' },
  { name: '02-数据看板.png', path: '/' },
  { name: '03-树洞管理.png', path: '/posts' },
  { name: '04-评论管理.png', path: '/comments' },
  { name: '05-举报处理.png', path: '/reports' },
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForDevTools(retries = 40) {
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (res.ok) return await res.json()
    } catch {
      /* 继续等 */
    }
    await sleep(250)
  }
  throw new Error('DevTools 端口未就绪')
}

/** 极简 CDP 客户端 */
class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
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
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    return result?.result?.value
  }
}

async function main() {
  const outDir = path.resolve(process.argv[2] || './screenshots')
  const BASE_URL = process.argv[3] || 'http://127.0.0.1:5100'
  const width = Number(process.argv[4] || 1440)
  const height = Number(process.argv[5] || 900)

  await mkdir(outDir, { recursive: true })

  // 先用接口换 token
  const login = await fetch(`${API_BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: ADMIN_PASSWORD }),
  })
  if (!login.ok) throw new Error(`登录接口失败：HTTP ${login.status}`)
  const token = (await login.json()).data.token

  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${USER_DATA_DIR}`,
      `--window-size=${width},${height}`,
      '--hide-scrollbars',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  try {
    await waitForDevTools()

    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    const page = targets.find((t) => t.type === 'page')
    if (!page) throw new Error('没有找到可用的页面目标')

    const ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve)
      ws.addEventListener('error', reject)
    })

    const cdp = new CDP(ws)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })

    for (const item of PAGES) {
      await cdp.send('Page.navigate', { url: `${BASE_URL}${item.path}` })
      await sleep(1200)

      // 除登录页外都注入 token，跳过登录界面
      if (item.path !== '/login') {
        await cdp.evaluate(
          `localStorage.setItem('shudong_admin_token', ${JSON.stringify(token)}); true`,
        )
        await cdp.send('Page.navigate', { url: `${BASE_URL}${item.path}` })
        // 后台要等接口返回（看板约 1.5 秒），留足时间
        await sleep(4500)
      } else {
        // 清掉 token，保证截到的是登录表单而不是自动跳走后的看板
        await cdp.evaluate('localStorage.clear(); true')
        await cdp.send('Page.navigate', { url: `${BASE_URL}${item.path}` })
        await sleep(1800)
      }

      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      const file = path.join(outDir, item.name)
      await writeFile(file, Buffer.from(shot.data, 'base64'))
      console.log(`已保存 ${file}`)
    }

    ws.close()
  } finally {
    edge.kill()
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

