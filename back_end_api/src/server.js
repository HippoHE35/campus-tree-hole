/**
 * 本地开发服务器
 * ------------------------------------------------------------------
 * 把 node:http 的 IncomingMessage 转成 Web 标准 Request，
 * 交给 handler 处理，再把 Response 写回 socket。
 * 生产环境（Cloudflare Workers）直接用 handler，无需这个文件。
 */
import { createServer } from 'node:http'
import { createHandler } from './handler.js'

const PORT = Number(process.env.PORT || 4100)
const HOST = process.env.HOST || '127.0.0.1'

const handle = createHandler(process.env)

const server = createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host || `${HOST}:${PORT}`}${req.url}`

    // 转发请求头
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue
      if (Array.isArray(value)) value.forEach((v) => headers.append(key, v))
      else headers.set(key, value)
    }

    // 读取请求体
    let body
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      body = Buffer.concat(chunks)
    }

    const request = new Request(url, { method: req.method, headers, body })
    const response = await handle(request)

    res.writeHead(response.status, Object.fromEntries(response.headers.entries()))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (err) {
    console.error('[back_end_api] 请求处理异常：', err)
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    res.end(
      JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: err?.message || '服务器内部错误' } }),
    )
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[back_end_api] 接口服务已启动：http://${HOST}:${PORT}`)
  console.log(`[back_end_api] 健康检查：http://${HOST}:${PORT}/api/health`)
})
