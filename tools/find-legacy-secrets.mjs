/**
 * 扫描仓库里「已知旧凭据」的残留
 * 用法：node tools/find-legacy-secrets.mjs
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

const SKIP = new Set([
  'node_modules', 'dist', 'dist-pages', 'dist-worker', '.git', '.wrangler',
  '.edge-profile', '.edge-probe', 'screenshots', '_work', 'shots',
])

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP.has(entry.name)) continue
      await walk(full, out)
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

const PATTERNS = [
  ['旧明文口令', 'admin123456'],
  ['旧 JWT 密钥', 'shudong-prod-8f3a9c2e1b7d4f6a0c5e9b2d8f1a4c7e3'],
  ['旧口令哈希', 'pbkdf2$100000$nzApMlmTF-nFMp8aWCxXmg$GuY4Xa9qUPjdBiJ_9FJwdserWutU3UUaqIkVk8vorAE'],
]

const files = await walk(ROOT)
const hits = new Map()

for (const file of files) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    continue
  }
  const lines = text.split(/\r?\n/)
  for (const [label, needle] of PATTERNS) {
    lines.forEach((line, i) => {
      if (!line.includes(needle)) return
      const rel = path.relative(ROOT, file)
      const key = `${label}|${rel}`
      if (!hits.has(key)) hits.set(key, { label, rel, lines: [] })
      hits.get(key).lines.push(i + 1)
    })
  }
}

if (!hits.size) {
  console.log('✅ 没有发现旧凭据残留')
  process.exit(0)
}

const grouped = new Map()
for (const { label, rel, lines } of hits.values()) {
  const key = `${label}|${rel}`
  if (!grouped.has(key)) grouped.set(key, { label, rel, lines: [] })
  grouped.get(key).lines.push(...lines)
}

for (const { label, rel, lines } of grouped.values()) {
  console.log(`${label}  ${rel}  → 第 ${lines.join(', ')} 行`)
}

console.log(`\n共 ${grouped.size} 处需要处理`)
