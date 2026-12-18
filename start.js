/**
 * 一键启动「树洞」全部服务
 * ------------------------------------------------------------------
 * 用法：node start.js
 *
 * 启动三个进程：
 *   1) back_end_api  接口层      http://127.0.0.1:4100
 *   2) front_end     手机端前台  http://127.0.0.1:8100
 *   3) back_end      PC 端后台   http://127.0.0.1:5100
 *
 * 按 Ctrl+C 一次性关闭全部。
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const IS_WINDOWS = process.platform === 'win32'
const NPM = IS_WINDOWS ? 'npm.cmd' : 'npm'

/**
 * 读本机保存的后台口令（明文只在你自己电脑上，不进仓库）
 * ------------------------------------------------------------------
 * 读不到就退回本地开发默认值 —— 那个值本来就写在
 * back_end_api/src/config.js 里，是公开的开发默认值。
 *
 * ⚠️ 这里必须自己处理「口令：xxx」的旧格式和 BOM：
 *    文件里多一行说明或多三个不可见字符，
 *    登录就会莫名其妙地失败。
 */
function readLocalAdminPassword() {
  try {
    const raw = readFileSync(
      path.join(__dirname, 'back_end_api', '.admin-password.txt'),
      'utf8',
    )
    const text = raw.replace(/^\uFEFF/, '').trim()
    const labelled = /^口令[：:]\s*(.+)$/m.exec(text)
    const value = (labelled ? labelled[1] : text.split(/\r?\n/)[0]).trim()
    if (value) return { text: value, fromFile: true }
  } catch {
    /* 文件不存在 = 还没在本机生成过口令 */
  }
  return { text: 'admin123456（本地开发默认值）', fromFile: false }
}

/** 颜色 */
const COLOR = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  api: '\x1b[36m',
  front: '\x1b[32m',
  back: '\x1b[35m',
}

/** 要启动的服务 */
const SERVICES = [
  {
    name: '接口层 back_end_api',
    color: COLOR.api,
    cwd: path.join(__dirname, 'back_end_api'),
    cmd: process.execPath,
    args: ['--env-file-if-exists=.env', 'src/server.js'],
    url: 'http://127.0.0.1:4100',
  },
  {
    name: '手机端前台 front_end',
    color: COLOR.front,
    cwd: path.join(__dirname, 'front_end'),
    cmd: NPM,
    args: ['run', 'dev'],
    url: 'http://127.0.0.1:8100',
  },
  {
    name: 'PC 端后台 back_end',
    color: COLOR.back,
    cwd: path.join(__dirname, 'back_end'),
    cmd: NPM,
    args: ['run', 'dev'],
    url: 'http://127.0.0.1:5100',
  },
]

/** 存活的子进程 */
const children = []

/** 给每个子进程的输出加前缀，方便区分 */
function prefix(color, name, chunk) {
  const lines = chunk.toString().split('\n')
  return lines
    .filter((line, index) => line.trim() !== '' || index < lines.length - 1)
    .map((line) => `${color}${name.padEnd(22, ' ')}${COLOR.reset} ${line}`)
    .join('\n')
}

for (const service of SERVICES) {
  const child = spawn(service.cmd, service.args, {
    cwd: service.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '1' },
  })

  children.push(child)

  child.stdout.on('data', (chunk) => {
    console.log(prefix(service.color, service.name, chunk))
  })
  child.stderr.on('data', (chunk) => {
    console.log(prefix(service.color, service.name, chunk))
  })

  child.on('error', (err) => {
    console.error(`${service.color}${service.name} 启动失败：${err.message}${COLOR.reset}`)
  })

  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(
        `${service.color}${service.name} 已退出（代码 ${code}），其余服务继续运行${COLOR.reset}`,
      )
    }
  })
}

const adminPassword = readLocalAdminPassword()

console.log(`
${COLOR.dim}────────────────────────────────────────────${COLOR.reset}
  树洞已启动
${COLOR.dim}────────────────────────────────────────────${COLOR.reset}
  ${COLOR.api}接口层 back_end_api${COLOR.reset}  http://127.0.0.1:4100
  ${COLOR.front}手机端前台 front_end${COLOR.reset}  http://127.0.0.1:8100
  ${COLOR.back}PC 端后台 back_end${COLOR.reset}   http://127.0.0.1:5100

  后台口令：${adminPassword.text}
  ${COLOR.dim}按 Ctrl+C 关闭全部服务${COLOR.reset}
`)

/** 退出时收尾 */
function shutdown() {
  console.log('\n正在关闭全部服务…')
  for (const child of children) {
    if (!child.killed) child.kill()
  }
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
