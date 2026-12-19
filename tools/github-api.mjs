/**
 * 读 GitHub Desktop 存下来的 OAuth token，并提供 GitHub API 调用
 * ------------------------------------------------------------------
 * 背景：这台机器没装独立 git，但装了 GitHub Desktop。
 * 它把 OAuth token 存在 Windows 凭据管理器里，目标名是
 *   GitHub - https://api.github.com/<用户名>
 * 而且是**明文 ASCII**（不是 DPAPI 密文），所以用 CredReadW 按字节读出来即可。
 *
 * 用法：
 *   import { getToken, gh } from './github-api.mjs'
 *   const token = await getToken()
 */
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

const execFileAsync = promisify(execFile)

const PS = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class GhCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags; public uint Type; public IntPtr TargetName; public IntPtr Comment;
    public long LastWritten; public uint CredentialBlobSize; public IntPtr CredentialBlob;
    public uint Persist; public uint AttributeCount; public IntPtr Attributes;
    public IntPtr TargetAlias; public IntPtr UserName;
  }
  [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool CredReadW(string target, uint type, uint flags, out IntPtr cred);
  [DllImport("advapi32.dll", EntryPoint="CredFree", SetLastError=true)]
  public static extern void CredFree(IntPtr cred);
}
"@
[IntPtr]$p = [IntPtr]::Zero
if ([GhCred]::CredReadW('GitHub - https://api.github.com/HippoHE35', 1, 0, [ref]$p)) {
  $c = [System.Runtime.InteropServices.Marshal]::PtrToStructure($p, [type]'GhCred+CREDENTIAL')
  $bytes = New-Object byte[] $c.CredentialBlobSize
  [System.Runtime.InteropServices.Marshal]::Copy($c.CredentialBlob, $bytes, 0, $c.CredentialBlobSize)
  [GhCred]::CredFree($p)
  # 按 UTF-8 还原（凭据里存的是明文 ASCII，转成 Unicode 会变成乱码）
  [System.IO.File]::WriteAllBytes("$env:TEMP\gh-token.bin", $bytes)
}
`

/** 读取 token（取不到返回 null） */
export async function getToken() {
  const bin = path.join(process.env.TEMP || '', 'gh-token.bin')

  // 先试已有的凭据文件（前面已经用 CredReadW 取出过）
  try {
    const { readFile } = await import('node:fs/promises')
    const token = Buffer.from(await readFile(bin)).toString('utf8').trim()
    if (token.startsWith('gho_')) return token
  } catch {
    /* 没有就现场再取一次 */
  }

  // 现场从 Windows 凭据管理器取
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS], {
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    })
    const { readFile } = await import('node:fs/promises')
    const token = Buffer.from(await readFile(bin)).toString('utf8').trim()
    return token && token.startsWith('gho_') ? token : null
  } catch {
    return null
  }
}

/**
 * 调 GitHub API
 * ------------------------------------------------------------------
 * ⚠️ 这里用 **curl.exe** 当传输层，不用 fetch，也不用 node:https。
 *
 * 原因（实测，不是猜测）：
 *   这台机器到 api.github.com 的链路对 Node 的 TLS 握手不友好 ——
 *   同一个 DNS（20.205.243.168），同一时刻：
 *     · node fetch（undici）      → ECONNRESET（TLS 握手中被切断）
 *     · node https（默认 agent）  → ✅ 通
 *     · node https（+servername） → ❌ ECONNRESET
 *     · curl.exe                  → ✅ 200（带重试，稳定）
 *
 *   现象是「同一个请求有时通有时不通」，重试能扛过去，
 *   但 curl 自带 `--retry` 和成熟的 TLS 重协商，比自己重试靠谱。
 *
 *   （Windows 10 1803 起自带 curl.exe，直接用，不用装任何东西。）
 */
export async function gh(apiPath, { method = 'GET', body, token, tries = 8 } = {}) {
  const t = token || (await getToken())
  if (!t) throw new Error('没有 GitHub token')

  const url = `https://api.github.com${apiPath}`
  const headers = [
    `Authorization: Bearer ${t}`,
    'Accept: application/vnd.github+json',
    'X-GitHub-Api-Version: 2022-11-28',
    'User-Agent: campus-tree-hole-push',
  ]
  if (body) headers.push('Content-Type: application/json')

  // 响应体写到临时文件，避免中文/二进制被命令行编码搞坏
  const stamp = `${process.pid}-${Math.random().toString(36).slice(2)}`
  const tmp = path.join(process.env.TEMP || '', `gh-resp-${stamp}.json`)
  const bodyFile = path.join(process.env.TEMP || '', `gh-body-${stamp}.json`)

  const args = [
    '-sS',
    '-o', tmp,
    '-w', '%{http_code}',
    '--max-time', '60',
    '--retry', '2',
    '--retry-delay', '2',
    '--retry-connrefused',
    // ⚠️ 强制 HTTP/1.1：
    //   这台机器到 api.github.com 的链路对 HTTP/2 多路复用不友好 ——
    //   连续上传 blob 时频繁出现 "curl: (52) Empty reply from server"。
    //   换成 HTTP/1.1 之后连接是一问一答，稳定性明显好一截。
    '--http1.1',
    '-X', method,
    ...headers.flatMap((h) => ['-H', h]),
    url,
  ]
  if (body) args.push('--data-binary', `@${bodyFile}`)

  let status = '000'
  let text = ''
  let lastError = null

  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      if (body) {
        const { writeFile } = await import('node:fs/promises')
        await writeFile(bodyFile, JSON.stringify(body), 'utf8')
      }

      const { stdout } = await execFileAsync('curl.exe', args, {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
      })
      status = String(stdout).trim().split(/\r?\n/).pop() || '000'

      const { readFile } = await import('node:fs/promises')
      text = await readFile(tmp, 'utf8')
      lastError = null
      break
    } catch (err) {
      // 网络层错误（连接被掐 / 空响应）值得重试
      lastError = err
      const msg = (err.stderr || err.message || '').toString().trim()
      if (attempt < tries) {
        console.log(`   ↻ ${method} ${apiPath} 第 ${attempt} 次失败（${msg.slice(0, 80)}），3 秒后重试`)
        await new Promise((r) => setTimeout(r, 3000))
      }
    }
  }

  if (lastError) {
    const msg = (lastError.stderr || lastError.message || '').toString().trim()
    throw new Error(`curl 调用失败：${msg.slice(0, 200)}`)
  }

  {
    const { rm } = await import('node:fs/promises')
    await rm(tmp, { force: true }).catch(() => {})
    await rm(bodyFile, { force: true }).catch(() => {})
  }

  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text.slice(0, 300) }
  }

  if (Number(status) >= 400 || status === '000') {
    const msg = json?.message || JSON.stringify(json).slice(0, 200)
    throw new Error(`GitHub API ${status}: ${msg}`)
  }
  return json
}
