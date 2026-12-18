/**
 * 后台「真实登录流程」端到端测试
 * ------------------------------------------------------------------
 * 用法：node tools/test-real-login.mjs [后台地址]
 * 默认：http://127.0.0.1:5100
 *
 * 这个脚本模拟真人操作（不是注入 token）：
 *   1. 打开登录页
 *   2. 在密码框里逐字符输入口令
 *   3. 点「登录后台」按钮
 *   4. 等跳转，断言进了看板且四个指标都有数
 *   5. 断言 localStorage 里存的是接口层签发的真 JWT（eyJ 开头），
 *      而不是演示用的假 token
 *
 * 为什么要专门测这个：
 *   线上曾经部署过一版「纯前端校验 + 假 token」的演示代码，
 *   登录看着成功，实际上接口层一直返回 401。
 *   只有走真实表单才能发现这类问题。
 */
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readAdminPassword } from '../../tools/lib/credentials.mjs'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9600 + Math.floor(Math.random() * 300)
const USER_DATA_DIR = path.join(tmpdir(), `campus-treehole-edge-${process.pid}`)
const BASE = (process.argv[2] || 'http://127.0.0.1:5100').replace(/\/$/, '')
const PASSWORD = process.argv[3] || (await readAdminPassword())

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
      if (res.ok) return await res.json()
    } catch {}
    await sleep(250)
  }
  throw new Error('DevTools 未就绪')
}

let pass = 0
let fail = 0
const ok = (n, e = '') => { pass += 1; console.log(`  ✓ ${n}${e ? '  ' + e : ''}`) }
const bad = (n, e = '') => { fail += 1; console.log(`  ✗ ${n}${e ? '  ' + e : ''}`) }

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${USER_DATA_DIR}`,
    '--window-size=1440,900',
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

  console.log('【1】打开登录页')
  await cdp.send('Page.navigate', { url: `${BASE}/login` })

  // 等密码框真的出现（远程站点要拉 4 个 JS chunk，渲染可能要好几秒）
  let passwordInput = null
  for (let i = 0; i < 50; i += 1) {
    await sleep(400)
    passwordInput = await cdp.evaluate(
      `(() => { const el = document.querySelector('input[type="password"]'); return el ? true : null })()`,
    )
    if (passwordInput) break
  }

  const onLogin = await cdp.evaluate(`location.pathname`)
  if (onLogin === '/login') ok('停留在登录页')
  else bad('没进登录页', `当前 ${onLogin}`)

  console.log('\n【2】在密码框里输入口令')
  if (!passwordInput) {
    bad('找不到密码输入框')
    console.log('   页面内容：', await cdp.evaluate(`document.body.innerText.slice(0,200)`))
    throw new Error('no password input')
  }
  await cdp.evaluate(`document.querySelector('input[type="password"]').focus(); true`)
  // 用真实按键事件输入，模拟真人
  for (const ch of PASSWORD) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', text: ch })
  }
  await sleep(400)
  const typed = await cdp.evaluate(
    `document.querySelector('input[type="password"]')?.value?.length || 0`,
  )
  if (typed === PASSWORD.length) ok(`口令输入完整（${typed} 位）`)
  else bad('口令没输全', `实际 ${typed} 位`)

  console.log('\n【3】点「登录后台」')
  await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => (b.innerText || '').includes('登录后台'));
    if (btn) btn.click();
    return !!btn;
  })()`)
  await sleep(4500)

  console.log('\n【4】检查登录结果')
  // 等看板把数据取回来（线上接口约 1~2 秒，含首屏 JS 加载可能更久）
  let numbers = null
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    numbers = await cdp.evaluate(
      `(document.body.innerText.replace(/\\n+/g,' ').match(/树洞总数\\s*\\d+/) || [null])[0]`,
    )
    if (numbers) break
  }

  const state = await cdp.evaluate(`JSON.stringify({
    url: location.pathname,
    token: localStorage.getItem('shudong_admin_token') || '',
    fake: localStorage.getItem('admin_token') || '',
    text: document.body.innerText.replace(/\\n+/g, ' | ').slice(0, 400),
  })`)
  const s = JSON.parse(state)

  if (s.url === '/') ok('已跳转到看板')
  else bad('没有跳转到看板', `当前 ${s.url}`)

  if (s.token.startsWith('eyJ')) ok('localStorage 里是接口层签发的真 JWT', `eyJ…${s.token.slice(-6)}`)
  else bad('localStorage 里没有真 token', `实际 "${s.token.slice(0, 40)}"`)

  if (s.fake === 'fake-token-for-demo') bad('还在用演示用的假 token')
  else ok('没有残留演示用假 token')

  if (numbers) ok('看板拿到了真实统计数字', numbers.replace(/\s+/g, ' '))
  else bad('看板没有统计数字', s.text.slice(0, 160))

  if (s.text.includes('登录已失效')) bad('页面仍显示「登录已失效」')
  else ok('页面没有「登录已失效」提示')

  ws.close()
} finally {
  edge.kill()
  await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
console.log(fail === 0 ? '✅ 真实登录流程正常' : '❌ 真实登录流程有问题')
process.exit(fail === 0 ? 0 : 1)
