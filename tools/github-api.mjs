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
import { execFileSync } from 'node:child_process'
import path from 'node:path'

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

/** 调 GitHub API */
export async function gh(path, { method = 'GET', body, token } = {}) {
  const t = token || (await getToken())
  if (!t) throw new Error('没有 GitHub token')
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${t}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'mavis',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text.slice(0, 300) }
  }
  if (!res.ok) {
    const msg = json?.message || JSON.stringify(json).slice(0, 200)
    throw new Error(`GitHub API ${res.status}: ${msg}`)
  }
  return json
}
