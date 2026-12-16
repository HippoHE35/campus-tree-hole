/**
 * 「找回之前发过的」面板截图（交作业材料用）
 * ------------------------------------------------------------------
 * 用法：node tools/shot-recover-panel.mjs [输出目录] [站点地址]
 * 默认输出：./shots ；默认站点：https://campus-tree-hole.pages.dev
 *
 * 为什么单独写一个脚本：
 *   通用截图工具只能「打开某个路径截一张」，而这个面板要先把
 *   「找回来」展开、切到「按内容找」、真的敲一个关键词、把结果搜出来，
 *   才有内容可截。用真实演示内容（不是测试占位文本）出图，
 *   交作业的材料里看着才像真的。
 *
 * 搜的关键词是「家」—— 演示数据里有多条包含这个字的树洞。
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9520 + Math.floor(Math.random() * 60)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-shot-${process.pid}`)
const OUT_DIR = process.argv[2] || path.join(process.cwd(), 'shots')
const BASE = (process.argv[3] || 'https://campus-tree-hole.pages.dev').replace(/\/$/, '')

/** 要搜的关键词 */
const KEYWORD = '家'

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
      if (res.ok) return res.json()
    } catch {}
    await sleep(250)
  }
  throw new Error('DevTools 未就绪')
}

async function waitForLoad(cdp, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if ((await cdp.evaluate('document.readyState')) === 'complete') return true
    await sleep(400)
  }
  return false
}

async function waitForText(cdp, text, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await cdp.evaluate(`(document.body.innerText||'').includes(${JSON.stringify(text)})`)) return true
    await sleep(300)
  }
  return false
}

console.log(`站点：${BASE}\n输出：${OUT_DIR}\n`)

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
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  })

  await cdp.send('Page.navigate', { url: `${BASE}/my` })
  await waitForLoad(cdp)
  await sleep(2000)

  // 展开「找回来」
  await cdp.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('button'))
      .find(x => (x.innerText || '').includes('把它找回来'));
    if (b) b.click();
    return !!b;
  })()`)
  await sleep(600)

  // 切到「按内容找」
  await cdp.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('button'))
      .find(x => (x.innerText || '').trim() === '按内容找');
    if (b) b.click();
    return !!b;
  })()`)
  await sleep(500)

  // 敲关键词
  await cdp.evaluate(`(() => {
    const el = document.querySelector('input[placeholder^="比如"]');
    if (el) { el.focus(); el.value = ''; }
    return !!el;
  })()`)
  await cdp.send('Input.insertText', { text: KEYWORD })
  await sleep(400)

  // 搜索
  await cdp.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('button'))
      .find(x => (x.innerText || '').trim() === '搜索');
    if (b) b.click();
    return !!b;
  })()`)

  const hit = await waitForText(cdp, '搜到', 20000)
  console.log(hit ? '✅ 搜到结果' : '❌ 没搜到结果')

  await sleep(1200)
  await mkdir(OUT_DIR, { recursive: true })
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
  const file = path.join(OUT_DIR, '15-前台找回之前发过的.png')
  await writeFile(file, Buffer.from(shot.data, 'base64'))
  console.log('✅ 已保存', file)

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}
