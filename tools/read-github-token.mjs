/**
 * 从 Windows 凭据管理器里取出 GitHub Desktop 存的 OAuth token
 * ------------------------------------------------------------------
 * 用法：node tools/read-github-token.mjs
 * 输出：token（只打到标准输出，调用方自己决定怎么用）
 *
 * 为什么需要它：
 *   GitHub Desktop 把凭据存在 Windows 凭据管理器里，
 *   目标名是「GitHub - https://api.github.com/<用户名>」，
 *   但它用的是自己的凭据助手，命令行 git 取不到。
 *   直接调 CredReadW 把明文 token 读出来，就能用 GitHub API 提交代码。
 */
import { execFileSync } from 'node:child_process'

/* ------------------------- PowerShell 侧：调 CredReadW ------------------------- */

const PS = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Cred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public IntPtr TargetName;
    public IntPtr Comment;
    public long LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public IntPtr TargetAlias;
    public IntPtr UserName;
  }
  [DllImport("advapi32.dll", EntryPoint="CredEnumerateW", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool CredEnumerateW(string filter, uint flag, out uint count, out IntPtr creds);
  [DllImport("advapi32.dll", EntryPoint="CredFree", SetLastError=true)]
  public static extern void CredFree(IntPtr creds);
}
"@
$ptr = [IntPtr]::Zero
$count = 0
if ([Cred]::CredEnumerateW($null, 1, [ref]$count, [ref]$ptr)) {
  $size = [System.Runtime.InteropServices.Marshal]::SizeOf([type]'Cred+CREDENTIAL')
  for ($i = 0; $i -lt $count; $i++) {
    $c = [System.Runtime.InteropServices.Marshal]::PtrToStructure(
      $ptr.ToInt64() + $i * $size, [type]'Cred+CREDENTIAL')
    $target = [System.Runtime.InteropServices.Marshal]::PtrToStringUni($c.TargetName)
    $user = [System.Runtime.InteropServices.Marshal]::PtrToStringUni($c.UserName)
    $tab = [char]9
    Write-Output ("ALL" + $tab + $target + $tab + $user + $tab + $c.Type)
    if ($target -match 'github') {
      $blob = [System.Runtime.InteropServices.Marshal]::PtrToStringUni($c.CredentialBlob, $c.CredentialBlobSize / 2)
      Write-Output ("TARGET" + $tab + $target)
      Write-Output ("USER" + $tab + $user)
      Write-Output ("TOKEN" + $tab + $blob)
    }
  }
  [Cred]::CredFree($ptr)
}
`

const out = execFileSync(
  'powershell.exe',
  ['-NoProfile', '-NonInteractive', '-Command', PS],
  { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
)

let token = ''
let target = ''
let user = ''
for (const line of out.split(/\r?\n/)) {
  const [k, ...rest] = line.split('\t')
  const v = rest.join('\t').trim()
  if (k === 'TOKEN') token = v
  else if (k === 'TARGET') target = v
  else if (k === 'USER') user = v
}

if (!token) {
  console.error('没找到 GitHub 凭据')
  process.exit(1)
}
console.log(JSON.stringify({ target, user, token }))
