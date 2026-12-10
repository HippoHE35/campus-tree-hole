/**
 * CDP 截图工具
 * ------------------------------------------------------------------
 * 用法：node tools/screenshot.mjs <输出目录> [宽] [高] [站点地址]
 * 作用：启动无头 Edge，逐个页面截图，用于生成预览图与回归验证
 *
 * 依赖：Node 24 自带的全局 WebSocket，无需 puppeteer
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9333
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)

/** 要截图的页面 */
const PAGES = [
  { name: '01-首页.png', path: '/', full: false },
  { name: '02-发帖页.png', path: '/create', full: false },
  { name: '03-帖子详情.png', path: '__POST_DETAIL__', full: false },
  { name: '04-首页-长图.png', path: '/', full: true },
]

/** 等待指定毫秒 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 等待页面正文渲染出来
 * ------------------------------------------------------------------
 * 判断依据：document.body.innerText 的长度超过一个阈值，
 * 说明 React 已经把内容挂上去了（不只是空壳背景）。
 */
async function waitForContent(cdp, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const len = await cdp.evaluate('document.body ? document.body.innerText.length : 0')
    if (typeof len === 'number' && len > 40) return true
    await sleep(300)
  }
  return false
}

/** 等待 DevTools 端口就绪 */
async function waitForDevTools(retries = 40) {
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (res.ok) return await res.json()
    } catch {
      /* 还没起来，继续等 */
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

  /** 页面内执行 JS */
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
  const width = Number(process.argv[3] || 390)
  const height = Number(process.argv[4] || 844)
  const BASE_URL = process.argv[5] || 'http://127.0.0.1:8100'

  await mkdir(outDir, { recursive: true })

  // 启动无头 Edge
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

    // 找到页面目标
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
      deviceScaleFactor: 2,
      mobile: true,
    })

    // 拿第一条演示帖子的 id，用于详情页截图
    const detailId = await cdp.evaluate('null')
    void detailId

    for (const item of PAGES) {
      let targetPath = item.path

      if (targetPath === '__POST_DETAIL__') {
        // 从首页点开第一张卡片拿详情页 URL
        await cdp.send('Page.navigate', { url: `${BASE_URL}/` })
        await sleep(1200)
        await waitForContent(cdp, 15000)
        const href = await cdp.evaluate(
          `(() => { const a = document.querySelector('article a'); return a ? a.getAttribute('href') : null })()`,
        )
        if (!href) {
          console.log(`[跳过] ${item.name}：页面上没有可点击的帖子`)
          continue
        }
        targetPath = href
      }

      await cdp.send('Page.navigate', { url: `${BASE_URL}${targetPath}` })
      await sleep(1200)

      // 等正文真正渲染出来再继续。
      // 远程站点的数据要 2~3 秒才到，本地只要几百毫秒；
      // 固定 sleep 在远程站点上会截到「只有背景色、内容还没渲染」的半成品。
      const rendered = await waitForContent(cdp, 15000)
      if (!rendered) console.log(`  ⚠️ ${item.name}：等待 15 秒内容仍未出现，按当前状态截图`)

      // 先整页滚一遍：触发懒加载图片与触底加载，再回到顶部
      await cdp.evaluate(`
        (async () => {
          const step = 600;
          const total = document.body.scrollHeight;
          for (let y = 0; y < total; y += step) {
            window.scrollTo({ top: y, behavior: 'instant' });
            await new Promise(r => setTimeout(r, 120));
          }
          window.scrollTo({ top: 0, behavior: 'instant' });
          return true;
        })()
      `)
      await sleep(1200)

      // 等图片加载完，避免截到半张图
      await cdp.evaluate(`
        (async () => {
          const imgs = Array.from(document.images);
          await Promise.all(imgs.map(img => img.complete
            ? Promise.resolve()
            : new Promise(res => { img.onload = img.onerror = res; setTimeout(res, 3000); })));
          return true;
        })()
      `)
      await sleep(500)

      // 打印图片加载情况，便于排查
      const imgReport = await cdp.evaluate(`
        JSON.stringify(Array.from(document.images).map(i => ({
          src: i.currentSrc.slice(0, 90),
          ok: i.complete && i.naturalWidth > 0,
          w: i.naturalWidth, h: i.naturalHeight
        })))
      `)
      if (imgReport && imgReport !== '[]') console.log('  图片：', imgReport)

      let captureParams = { format: 'png', captureBeyondViewport: false }
      if (item.full) {
        // 长图：取整页高度
        const metrics = await cdp.send('Page.getLayoutMetrics')
        const contentHeight = Math.ceil(metrics.cssContentSize?.height ?? height)
        captureParams = {
          format: 'png',
          captureBeyondViewport: true,
          clip: { x: 0, y: 0, width, height: contentHeight, scale: 1 },
        }
      }

      const shot = await cdp.send('Page.captureScreenshot', captureParams)
      const file = path.join(outDir, item.name)
      await writeFile(file, Buffer.from(shot.data, 'base64'))
      console.log(`已保存 ${file}`)
    }

    // 顺便抓控制台报错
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
