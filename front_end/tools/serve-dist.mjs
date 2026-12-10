/**
 * 本地静态服务器（预览生产构建产物）
 * ------------------------------------------------------------------
 * 用法：node tools/serve-dist.mjs [端口]
 * 作用：用零依赖的 Node http 服务托管 dist/，并做 SPA 路由回退，
 *       等价于线上 Cloudflare Pages 的行为，方便本地验收生产包
 *
 * 为什么要自己写：
 *   vite preview 在非交互环境（stdin 立即 EOF）下会自行退出，
 *   写死的小静态服务更稳定，也不引入任何依赖。
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.resolve(__dirname, '../dist')
const PORT = Number(process.argv[2] || 8100)
/** 监听地址：默认只监听本机；设 HOST=0.0.0.0 可用局域网 IP 在手机上访问 */
const HOST = process.env.HOST || '127.0.0.1'

/** 常见 MIME 类型 */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

async function send(res, status, body, headers = {}) {
  res.writeHead(status, headers)
  res.end(body)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    // 归一化路径，禁止穿越到 dist 之外
    const safePath = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '')
    let filePath = path.join(DIST, safePath)

    // 目录或文件不存在 → 回退到 index.html（SPA 路由）
    let target = filePath
    const info = await stat(target).catch(() => null)
    if (!info || info.isDirectory()) {
      target = path.join(DIST, 'index.html')
    }

    const body = await readFile(target)
    const ext = path.extname(target).toLowerCase()
    await send(res, 200, body, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    })
  } catch (err) {
    await send(res, 500, `服务端错误：${err.message}`, { 'content-type': 'text/plain; charset=utf-8' })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`静态服务已启动：http://127.0.0.1:${PORT}  （托管目录 ${DIST}）`)
})
