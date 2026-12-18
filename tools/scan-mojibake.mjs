/**
 * 全仓乱码扫描
 * ------------------------------------------------------------------
 * 用法：node tools/scan-mojibake.mjs [目录…]
 *
 * 查什么：
 *   UTF-8 内容被当成 GBK 解码后再存回去，产生的乱码。
 *   这台机器的 PowerShell 5.1 默认 GBK，
 *   任何「从控制台读出来再写回文件」的操作都可能把中文写坏。
 *
 * 为什么要有这个脚本：
 *   乱码不只是难看 —— 乱码会**吃掉换行**。
 *   实测：一句中文注释被 GBK 解码后，末尾的字节恰好组成了一个
 *   能被 GBK 继续解释的字符，原本的换行符就被吃掉了，
 *   下一行 SQL 被整行注释掉。脚本语法看起来没变，行为却变了。
 *
 * 检测方式：
 *   1) U+FFFD 替换符（真正的解码失败）
 *   2) 常见 UTF-8→GBK 误解码特征字（见下面的 MOJIBAKE_MARKERS；
 *      注释里也不能写出这些字的字面量，否则扫描器会扫到自己）
 *   3) 误解码后换行被吃掉 —— 一行以「--」或「//」开头的注释，
 *      后面却跟着明显的代码/关键字，且该行超长
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

/** 只读这些文本文件 */
const TEXT_EXT = new Set([
  '.js', '.mjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt', '.sql', '.css', '.html', '.yml', '.yaml',
])

/** 跳过的目录 */
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'dist-pages', 'dist-worker', '.git', '.wrangler', '.edge-profile',
  '.edge-probe', 'screenshots', '_work', 'shots',
])

/**
 * UTF-8 被误当 GBK 解码后最常见的特征字。
 * 这些字在正常中文里几乎不会出现，出现即说明这个文件被 GBK 加工过。
 *
 * ⚠️ 两个坑都踩过：
 *
 *   1) 不能直接写字面量 ——
 *      扫描器会扫到自己，字表里的字全是「特征字」，
 *      自己会把自己报成乱码文件。
 *      （踩过一次：第一次跑就命中了它自己的字表。）
 *      所以这里用码点拼出来；连注释里也不能出现这些字的字面量，
 *      注释同样会被扫。
 *
 *   2) 不能把「碰巧码点相同」的正常汉字收进来 ——
 *      最初这份字表里有 素 / 繁 / 索 / 璃 / 璋 / 锈 / 綔 这几个字，
 *      它们本身是常用汉字（搜索、繁星、素描、琉璃…），
 *      收进来以后正常文档一律误报。
 *      修掉之后误报归零，同时用「故意写坏」的自测确认还抓得住真乱码。
 */
const MOJIBAKE_MARKERS = [
  0x951b, // 最典型的全角逗号误解码
  0x9286, // 经典的句号误解码
  0x9225, // 经典的书名号误解码
  0x9428, // 经典的「的」误解码
  0x9319,
  0x9420,
  0x6d63,
  0x7441,
  0x95ab,
  0x9332,
  0x9451,
  0x9427,
  0x93c2,
  0x942f,
  0x93b4,
  0x9350,
  0x9475,
  0x93ba,
].map((code) => String.fromCharCode(code))

/** 收集所有文件 */
async function walk(dir, out = []) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walk(full, out)
    } else if (entry.isFile()) {
      if (TEXT_EXT.has(path.extname(entry.name))) out.push(full)
    }
  }
  return out
}

const targets = process.argv.slice(2)
const dirs = targets.length ? targets : [ROOT]
const files = []
for (const d of dirs) {
  const abs = path.isAbsolute(d) ? d : path.join(ROOT, d)
  const info = await stat(abs).catch(() => null)
  if (!info) continue
  if (info.isDirectory()) await walk(abs, files)
  else files.push(abs)
}

const problems = []

for (const file of files) {
  const buf = await readFile(file)
  const text = buf.toString('utf8')
  const lines = text.split(/\r?\n/)
  const hits = []

  lines.forEach((line, i) => {
    // 1) 真正的解码失败
    if (line.includes('\uFFFD')) {
      hits.push({ line: i + 1, kind: '替换符', text: line.slice(0, 90) })
      return
    }
    // 2) 误解码特征字
    const marker = MOJIBAKE_MARKERS.find((m) => line.includes(m))
    if (marker) {
      hits.push({ line: i + 1, kind: `特征字「${marker}」`, text: line.slice(0, 90) })
      return
    }
    // 3) 注释行超长 —— 可能是换行被吃掉，后面的代码被注释了
    const trimmed = line.trim()
    if ((trimmed.startsWith('--') || trimmed.startsWith('//')) && line.length > 220) {
      const tail = trimmed.slice(-60)
      if (/[;,)]\s*$/.test(tail) || /\b(select|from|values|create|insert|update|where)\b/i.test(tail)) {
        hits.push({ line: i + 1, kind: '换行疑似被吃掉（超长注释行）', text: line.slice(0, 90) })
      }
    }
  })

  if (hits.length) {
    problems.push({ file, hits })
  }
}

if (!problems.length) {
  console.log(`✅ 扫描 ${files.length} 个文件，没有发现乱码`)
  process.exit(0)
}

console.log(`❌ 发现 ${problems.length} 个文件有乱码问题（共扫描 ${files.length} 个文件）\n`)
for (const p of problems) {
  console.log(`── ${path.relative(ROOT, p.file)}  （${p.hits.length} 处）`)
  for (const h of p.hits.slice(0, 6)) {
    console.log(`   第 ${h.line} 行 [${h.kind}]`)
    console.log(`     ${h.text}`)
  }
  if (p.hits.length > 6) console.log(`   …… 还有 ${p.hits.length - 6} 处`)
  console.log('')
}
process.exit(1)
