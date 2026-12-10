/**
 * 持续保持 Cloudflare 设备码登录可用
 * ------------------------------------------------------------------
 * 背景：wrangler 的设备码授权窗口只有 5 分钟，用户一旦离开就作废，
 * 反复让人家重试很折磨人。这个脚本在后台循环：
 *   1. 运行 `wrangler login --device`
 *   2. 从输出里抓出当前设备码，写到 cf-device-code.txt
 *   3. 等它成功或超时
 *   4. 成功 → 退出；超时 → 立刻拿一个新码，继续循环
 *
 * 用户什么时候回来，读取文件里的码都是新鲜的（最多落后几十秒）。
 */
import { spawn } from 'node:child_process'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_DIR = path.resolve(__dirname, '..')
const OUT_DIR = path.resolve(API_DIR, '..', '..', '_work-期末大作业备份')
const CODE_FILE = path.join(OUT_DIR, 'cf-device-code.txt')
const LOG_FILE = path.join(OUT_DIR, 'wrangler-login.log')
const WRANGLER_HOME = path.join(
  process.env.APPDATA || '',
  'xdg.config',
  '.wrangler',
  'config',
)

await mkdir(OUT_DIR, { recursive: true })

/** 凭据文件出现 = 登录成功 */
async function hasCredentials() {
  try {
    const files = await readFile(WRANGLER_HOME)
    return true
  } catch {
    /* 目录不存在 */
  }
  try {
    await readFile(path.join(WRANGLER_HOME, 'default.toml'))
    return true
  } catch {
    return false
  }
}

console.log('[keepalive] 启动，持续刷新设备码')
console.log('[keepalive] 当前码文件：' + CODE_FILE)

for (let round = 1; ; round += 1) {
  if (await hasCredentials()) {
    console.log('[keepalive] 检测到登录成功，退出循环')
    break
  }

  console.log(`[keepalive] 第 ${round} 轮：请求新的设备码…`)
  const proc = spawn('npx.cmd', ['wrangler', 'login', '--device'], {
    cwd: API_DIR,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let buf = ''
  const onData = (d) => {
    buf += d.toString()
    // 抓 8 位设备码（形如 iJqDm9Dp）
    const m = buf.match(/enter the code:\s*\n\s*([A-Za-z0-9]{8})/)
    if (m) {
      const code = m[1]
      writeFile(
        CODE_FILE,
        [
          `更新时间：${new Date().toLocaleString('zh-CN')}`,
          `设备码：${code}`,
          `授权网址：https://dash.cloudflare.com/oauth2/device/verify`,
          '',
          '操作：打开上面的网址 → 输入设备码 → 点 Authorize',
        ].join('\n'),
        'utf8',
      ).catch(() => {})
      console.log(`[keepalive] 新设备码：${code}`)
      // 只保留最近一段输出，避免无限增长
      if (buf.length > 4000) buf = buf.slice(-2000)
    }
  }
  proc.stdout.on('data', onData)
  proc.stderr.on('data', onData)

  await new Promise((resolve) => proc.on('close', resolve))

  if (await hasCredentials()) {
    console.log('[keepalive] 登录成功 ✅')
    break
  }
  console.log('[keepalive] 本轮结束（通常是超时），立即换新码')
  await new Promise((r) => setTimeout(r, 1500))
}
