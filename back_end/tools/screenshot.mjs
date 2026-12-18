/**
 * 后台截图工具（CDP）
 * ------------------------------------------------------------------
 * 用法：node tools/screenshot.mjs <输出目录> [站点地址] [宽] [高]
 * 作用：启动无头 Edge，**真实填写表单登录**后台，逐页截图
 *
 * 依赖：Node 24 自带的全局 WebSocket，无需 puppeteer
 *
 * ⚠️ 为什么不注入 token：
 *   早期版本是「先调接口换 token → localStorage.setItem 注入 → 刷新」，
 *   结果把「线上跑的不是我写的代码」这类问题全掩盖了：
 *   注入的 token 一旦和线上的 JWT 密钥对不上，页面会跳回登录页，
 *   而截图工具照样"成功"退出，产出的是登录页图。
 *   现在改成走真人路径：打开登录页 → 逐字符敲口令 → 点「登录后台」，
 *   登录成功后再逐页截图。截出来不对就是不对，不会自欺欺人。
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
// 用随机调试端口：上一轮的 Edge 进程可能还没退干净，抢占固定端口会连到旧实例
const PORT = 9300 + Math.floor(Math.random() * 600)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const PASSWORD = await readAdminPassword()

/** 要截图的页面：waitFor 是「等这行字出现才认为渲染完成」 */
const PAGES = [
  { name: '01-登录页.png', path: '/login', waitFor: '登录后台' },
  { name: '02-数据看板.png', path: '/', waitFor: '树洞总数' },
  { name: '03-树洞管理.png', path: '/posts', waitFor: '树洞管理' },
  { name: '04-评论管理.png', path: '/comments', waitFor: '评论管理' },
  { name: '05-举报处理.png', path: '/reports', waitFor: '举报处理' },
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForDevTools(retries = 60) {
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
  const BASE_URL = (process.argv[3] || 'http://127.0.0.1:5100').replace(/\/$/, '')
  const width = Number(process.argv[4] || 1440)
  const height = Number(process.argv[5] || 900)

  await mkdir(outDir, { recursive: true })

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

    /* ---------------- 1. 先截登录页（清空登录态） ---------------- */
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login` })
    await sleep(1500)
    await cdp.evaluate('localStorage.clear(); true')
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login` })

    // 等「登录后台」按钮出现才算渲染完（远程站点要拉 JS chunk）
    let ready = false
    for (let i = 0; i < 50; i += 1) {
      await sleep(400)
      ready = await cdp.evaluate(
        `(document.body.innerText || '').includes('登录后台')`,
      )
      if (ready) break
    }
    if (!ready) throw new Error('登录页没渲染出来')

    const loginShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(
      path.join(outDir, PAGES[0].name),
      Buffer.from(loginShot.data, 'base64'),
    )
    console.log(`已保存 ${path.join(outDir, PAGES[0].name)}`)

    /* ---------------- 2. 真实填写表单登录 ---------------- */
    // 等密码框出现
    let passwordInput = null
    for (let i = 0; i < 60; i += 1) {
      await sleep(400)
      passwordInput = await cdp.evaluate(
        `(() => { const el = document.querySelector('input[type="password"]'); return el ? true : null })()`,
      )
      if (passwordInput) break
    }
    if (!passwordInput) throw new Error('找不到密码输入框')

    await cdp.evaluate(`document.querySelector('input[type="password"]').focus(); true`)
    // 用 insertText 一次性插入，而不是逐字符 dispatchKeyEvent：
    // 某些 Chrome 版本里 keyDown+text 会触发两次 input，
    // 11 位口令会变成 22 位，后端直接判口令错误，截出来的全是登录页。
    await cdp.send('Input.insertText', { text: PASSWORD })
    await sleep(400)

    const typed = await cdp.evaluate(
      `document.querySelector('input[type="password"]')?.value?.length || 0`,
    )
    if (typed !== PASSWORD.length) {
      throw new Error(`口令没输全（实际 ${typed} 位）`)
    }
    console.log(`口令已逐字符输入（${typed} 位）`)

    // 点「登录后台」
    await cdp.evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll('button'))
        .find(b => (b.innerText || '').includes('登录后台'));
      if (btn) btn.click();
      return !!btn;
    })()`)

    // 等跳转到看板且数字出现
    let loggedIn = false
    for (let i = 0; i < 50; i += 1) {
      await sleep(500)
      loggedIn = await cdp.evaluate(
        `(location.pathname === '/') && (document.body.innerText || '').includes('树洞总数')`,
      )
      if (loggedIn) break
    }
    if (!loggedIn) {
      const state = await cdp.evaluate(
        `JSON.stringify({ url: location.pathname, text: (document.body.innerText || '').replace(/\\n+/g, ' | ').slice(0, 300) })`,
      )
      throw new Error(`真实登录失败：${state}`)
    }
    console.log('✅ 真实表单登录成功，已进入看板')

    /* ---------------- 3. 逐页截图 ---------------- */
    for (const item of PAGES.slice(1)) {
      await cdp.send('Page.navigate', { url: `${BASE_URL}${item.path}` })

      // 等这页的数据加载完再截。
      // ⚠️ 不能只等标题文字：侧边栏里的「树洞管理 / 评论管理 / 举报处理」
      //    从进页面就一直在，等它会截到「加载中…」的空壳。
      //    正确做法是等加载指示器消失，同时页面文字已经出现。
      let ok = false
      for (let i = 0; i < 60; i += 1) {
        await sleep(400)
        ok = await cdp.evaluate(
          `(() => {
            const t = document.body.innerText || ''
            return location.pathname === ${JSON.stringify(item.path)}
              && t.includes(${JSON.stringify(item.waitFor)})
              && !t.includes('加载中')
          })()`,
        )
        if (ok) break
      }
      if (!ok) {
        const state = await cdp.evaluate(
          `JSON.stringify({ url: location.pathname, text: (document.body.innerText || '').replace(/\\n+/g, ' | ').slice(0, 300) })`,
        )
        throw new Error(`${item.path} 数据没加载出来（等不到「${item.waitFor}」且加载中未消失）：${state}`)
      }
      // 表格渲染完再稳一点，避免截到动画中间态
      await sleep(1500)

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
  console.error('❌', err.message || err)
  process.exit(1)
})
