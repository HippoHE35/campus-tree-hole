/**
 * 本地静态服务器（预览生产构建产物）
 * ------------------------------------------------------------------
 * 用法：node tools/serve-dist.mjs [端口] [接口地址]
 * 作用：托管 dist/，并把 /api/* 反向代理到 back_end_api。
 *       等价于线上「Cloudflare Pages 托管后台 + Worker 提供接口」的结构。
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.resolve(__dirname, '../dist')
const PORT = Number(process.argv[2] || 5100)
/** 监听地址：默认只监听本机；设 HOST=0.0.0.0 可用局域网 IP 在手机上访问 */
const HOST = process.env.HOST || '127.0.0.1'
const API_TARGET = process.argv[3] || 'http://127.0.0.1:4100'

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
}

/**
 * 把 /api/* 转发给接口层
 */
async function proxy(req, res, url) {
  const target = new URL(url.pathname + url.search, API_TARGET)
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = chunks.length ? Buffer.concat(chunks) : undefined

  const headers = {}
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    headers[key] = Array.isArray(value) ? value.join(', ') : value
  }

  const response = await fetch(target, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
  })

  const outHeaders = {}
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'content-encoding' || key.toLowerCase() === 'content-length') return
    outHeaders[key] = value
  })

  res.writeHead(response.status, outHeaders)
  res.end(Buffer.from(await response.arrayBuffer()))
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

    // 接口请求走代理
    if (url.pathname.startsWith('/api/')) {
      await proxy(req, res, url)
      return
    }

    // 归一化路径，禁止穿越到 dist 之外
    const safePath = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '')
    let target = path.join(DIST, safePath)

    // 目录或文件不存在 → 回退到 index.html（SPA 路由）
    const info = await stat(target).catch(() => null)
    if (!info || info.isDirectory()) {
      target = path.join(DIST, 'index.html')
    }

    const body = await readFile(target)
    const ext = path.extname(target).toLowerCase()
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    })
    res.end(body)
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: err.message } }))
  }
})

server.listen(PORT, HOST, () => {
  console.log(`后台静态服务：http://127.0.0.1:${PORT}   接口代理：${API_TARGET}`)
})
