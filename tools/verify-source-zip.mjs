/**
 * 校验源码 ZIP 包
 * ------------------------------------------------------------------
 * 用法：node tools/verify-source-zip.mjs [zip路径]
 *
 * 检查四件事：
 *   1. 条目名必须用正斜杠（Windows 上最容易踩的坑）
 *   2. front_end / back_end / back_end_api 三个目录齐全（结课作业硬要求）
 *   3. 不能包含密钥文件（.env / .env.local）
 *   4. 不能包含构建产物和依赖（node_modules / dist）
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const zipPath = path.resolve(
  process.argv[2] || path.join(__dirname, '..', '..', '树洞-源码包.zip'),
)

const buf = await readFile(zipPath)

/* --------------------------- 解析中央目录 --------------------------- */

// 从尾部找 EOCD
let eocd = -1
for (let i = buf.length - 22; i >= 0; i -= 1) {
  if (buf.readUInt32LE(i) === 0x06054b50) {
    eocd = i
    break
  }
}
if (eocd < 0) throw new Error('不是合法的 ZIP：找不到 EOCD')

const count = buf.readUInt16LE(eocd + 10)
let offset = buf.readUInt32LE(eocd + 16)

const names = []
for (let i = 0; i < count; i += 1) {
  if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('中央目录项损坏')
  const nameLen = buf.readUInt16LE(offset + 28)
  const extraLen = buf.readUInt16LE(offset + 30)
  const commentLen = buf.readUInt16LE(offset + 32)
  names.push(buf.toString('utf8', offset + 46, offset + 46 + nameLen))
  offset += 46 + nameLen + extraLen + commentLen
}

/* ------------------------------ 断言 ------------------------------- */

const results = []
const check = (name, ok, detail = '') => results.push({ name, ok, detail })

// 1. 正斜杠
const backslash = names.filter((n) => n.includes('\\'))
check('条目名全部使用正斜杠', backslash.length === 0, backslash.slice(0, 3).join(', '))

// 2. 三个目录齐全
const tops = ['front_end/', 'back_end/', 'back_end_api/']
const missing = tops.filter((t) => !names.some((n) => n.startsWith(t)))
check('front_end / back_end / back_end_api 三目录齐全', missing.length === 0, missing.join(', '))

// 3. 不得含密钥
// ⚠️ 后台口令明文（.admin-password.txt）和 GitHub 令牌 dump（-token.bin）
//    同样绝不能进包 —— 源码包是要交给别人的
const secretFiles = names.filter(
  (n) =>
    /(^|\/)\.env(\.local)?$/.test(n) ||
    /(^|\/)\.dev\.vars$/.test(n) ||
    /(^|\/)\.admin-password\.txt$/.test(n) ||
    /(^|\/)-token\.bin$/.test(n),
)
check(
  '不含密钥文件（.env / .dev.vars / .admin-password.txt / -token.bin）',
  secretFiles.length === 0,
  secretFiles.join(', '),
)

// 4. 不得含构建产物与依赖
const junk = names.filter((n) =>
  /(^|\/)node_modules\//.test(n) ||
  /(^|\/)dist(-worker|-pages)?\//.test(n) ||
  /(^|\/)\.edge-profile\//.test(n) ||
  /(^|\/)\.wrangler\//.test(n),
)
check('不含 node_modules / dist / 临时目录', junk.length === 0, junk.slice(0, 3).join(', '))

// 5. 关键文件存在
const keyFiles = [
  'front_end/package.json',
  'back_end/package.json',
  'back_end_api/package.json',
  'back_end_api/wrangler.jsonc',
  'back_end_api/src/worker.js',
  'back_end/public/_redirects',
  'front_end/public/_redirects',
  'deploy/部署指南.md',
  'docs/域名说明文档-模板.txt',
  'README-提交说明.md',
  'start.js',
]
const absent = keyFiles.filter((f) => !names.includes(f))
check('关键文件齐全（' + keyFiles.length + ' 项）', absent.length === 0, absent.join(', '))

/* ------------------------------ 输出 ------------------------------- */

console.log(`ZIP：${zipPath}`)
console.log(`条目：${names.length} 个\n`)
for (const r of results) {
  console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? '  →  ' + r.detail : ''}`)
}
const failed = results.filter((r) => !r.ok).length
console.log(`\n${failed === 0 ? '全部通过' : failed + ' 项未通过'}`)
process.exit(failed === 0 ? 0 : 1)
