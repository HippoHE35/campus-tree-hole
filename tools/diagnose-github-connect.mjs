/**
 * 诊断：到 api.github.com 的几种连法，哪种能通
 * 用法：node tools/diagnose-github-connect.mjs
 */
import https from 'node:https'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import dns from 'node:dns/promises'

const execFileAsync = promisify(execFile)
const HOST = 'api.github.com'

console.log('── DNS ──')
try {
  const v4 = await dns.resolve4(HOST)
  const v6 = await dns.resolve6(HOST).catch(() => [])
  console.log('  IPv4:', v4.join(', '))
  console.log('  IPv6:', v6.join(', ') || '(无)')
} catch (e) {
  console.log('  ❌ DNS 解析失败:', e.message)
}

console.log('\n── 1) node fetch ──')
try {
  const res = await fetch(`https://${HOST}/`, { signal: AbortSignal.timeout(15000) })
  console.log('  ✅ HTTP', res.status)
} catch (e) {
  console.log('  ❌', e.cause?.message || e.message)
}

console.log('\n── 2) node https（默认） ──')
try {
  await new Promise((resolve, reject) => {
    const req = https.request({ hostname: HOST, path: '/', method: 'HEAD', timeout: 15000 },
      (res) => { console.log('  ✅ HTTP', res.statusCode); res.resume(); resolve() })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', (e) => reject(e))
    req.end()
  })
} catch (e) {
  console.log('  ❌', e.message)
}

console.log('\n── 3) node https（强制 IPv4 + 自定义 servername） ──')
try {
  await new Promise((resolve, reject) => {
    const req = https.request(
      { hostname: HOST, servername: HOST, path: '/', method: 'HEAD', timeout: 15000, family: 4 },
      (res) => { console.log('  ✅ HTTP', res.statusCode); res.resume(); resolve() })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', (e) => reject(e))
    req.end()
  })
} catch (e) {
  console.log('  ❌', e.message)
}

console.log('\n── 4) curl.exe（Windows 自带） ──')
try {
  const r = await execFileAsync('curl.exe', ['-sS', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '20', `https://${HOST}/`],
    { windowsHide: true })
  console.log('  ✅ HTTP', r.stdout.trim())
} catch (e) {
  console.log('  ❌', (e.stderr || e.message).toString().slice(0, 160))
}

console.log('\n── 5) curl.exe + 指定 SNI / HTTP1.1 ──')
try {
  const r = await execFileAsync('curl.exe',
    ['-sS', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '20', '--http1.1', `https://${HOST}/`],
    { windowsHide: true })
  console.log('  ✅ HTTP', r.stdout.trim())
} catch (e) {
  console.log('  ❌', (e.stderr || e.message).toString().slice(0, 160))
}
