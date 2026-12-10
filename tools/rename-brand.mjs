/**
 * 批量把「树洞」改成「树洞」
 * ------------------------------------------------------------------
 * 用法：node tools/rename-brand.mjs
 *
 * 为什么用 Node 而不是 PowerShell：
 *   PowerShell 5.1 的 Get-Content/Set-Content 默认按 ANSI(GBK) 读写，
 *   中文会被解成乱码再写回去，文件直接损坏。这里全程按 UTF-8 处理。
 *
 * 范围：项目内所有文本文件，跳过 node_modules / dist / .git 等目录。
 * 只做字面量替换，具体语义上的措辞调整在各文件里单独改。
 */
import { readFile, writeFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

/** 要跳过的目录 */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-pages',
  'dist-worker',
  '.git',
  '.wrangler',
  '.edge-profile',
  '.edge-probe',
  'screenshots',
  '_work',
])

/** 要处理的文件后缀 */
const EXT = new Set([
  '.md', '.txt', '.ts', '.tsx', '.js', '.mjs', '.json', '.html',
  '.css', '.sql', '.jsonc', '.yml', '.yaml',
])

/** 替换规则：从长到短，避免先替换短词把长词拆坏 */
const RULES = [
  ['树洞-源码包.zip', '树洞-源码包.zip'],
  ['树洞-源码包/', '树洞-源码包/'],
  ['树洞-源码包', '树洞-源码包'],
  ['树洞', '树洞'],
]

/** 这些文件里「校园」还有别的含义，单独处理 */
const SPECIAL = new Set(['back_end_api/src/store.js'])

let changed = 0
const touched = []

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walk(abs)
      continue
    }
    if (!entry.isFile()) continue

    const ext = path.extname(entry.name)
    if (!EXT.has(ext)) continue
    // 密钥文件一律不动
    if (entry.name.startsWith('.env') || entry.name === '.dev.vars') continue

    const rel = path.relative(ROOT, abs).replace(/\\/g, '/')
    if (SPECIAL.has(rel)) continue

    const raw = await readFile(abs, 'utf8')
    let next = raw
    for (const [from, to] of RULES) {
      next = next.split(from).join(to)
    }
    if (next !== raw) {
      await writeFile(abs, next, 'utf8')
      changed += 1
      touched.push(rel)
    }
  }
}

await walk(ROOT)

console.log(`✅ 改写 ${changed} 个文件：\n`)
for (const f of touched) console.log(`   ${f}`)
