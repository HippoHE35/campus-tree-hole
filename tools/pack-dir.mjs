/**
 * 通用目录打包脚本（零依赖 ZIP 写入器）
 * ------------------------------------------------------------------
 * 用法：node tools/pack-dir.mjs <源目录> <输出zip> [顶层目录名]
 *
 * 例：把官网提交版里的三个目录各自打成独立压缩包
 *   node tools/pack-dir.mjs "…\公司企业官网-提交版\front_end"     "…\front_end.zip"     front_end
 *   node tools/pack-dir.mjs "…\公司企业官网-提交版\back_end"      "…\back_end.zip"      back_end
 *   node tools/pack-dir.mjs "…\公司企业官网-提交版\back_end_api"  "…\back_end_api.zip"  back_end_api
 *
 * 为什么自己写 ZIP（而不是 PowerShell 的 Compress-Archive）：
 *   Compress-Archive 在 Windows 上会把条目名写成反斜杠（front_end\index.html），
 *   在 Linux / macOS 或部分解压工具里会解成一个带反斜杠的单个文件名。
 *   这里直接按 ZIP 规范写，条目名固定用正斜杠。
 */
import { deflateRawSync } from 'node:zlib'
import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises'
import path from 'node:path'

/** 要排除的目录名（构建产物、缓存、密钥目录不能进包） */
const EXCLUDE_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-pages',
  'dist-worker',
  'screenshots',
  '.edge-profile',
  '.edge-probe',
  '.wrangler',
  '_work',
  '.git',
  '.idea',
  '.vscode',
])

/** 要排除的文件名 */
const EXCLUDE_FILES = new Set(['package-lock.json', '.DS_Store', 'Thumbs.db'])

/** 点开头的文件一律排除（.env / .dev.vars 等密钥文件），只放行 .env.example */
const DOTFILE_ALLOW = new Set(['.env.example', '.gitignore', '.gitattributes', '_redirects'])

/* ------------------------------- CRC32 ---------------------------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 8) : c >>> 8
    }
    table[c] = c
  }
  return table
})()

function crc32(buffer) {
  let c = -1
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ -1) >>> 0
}

/** 把 Date 转成 ZIP 的 DOS 时间/日期 */
function dosDateTime(date) {
  const time =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() / 2) & 0x1f)
  const day =
    (((date.getFullYear() - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f)
  return { time, day }
}

/* ------------------------------ 收集文件 -------------------------------- */

async function collect(dirAbs, prefix) {
  const out = []
  const entries = await readdir(dirAbs, { withFileTypes: true })

  for (const entry of entries) {
    if (entry.name.startsWith('.') && !DOTFILE_ALLOW.has(entry.name)) continue
    if (EXCLUDE_DIRS.has(entry.name) || EXCLUDE_FILES.has(entry.name)) continue

    const abs = path.join(dirAbs, entry.name)
    const name = prefix ? `${prefix}/${entry.name}` : entry.name

    if (entry.isDirectory()) {
      out.push(...(await collect(abs, name)))
    } else if (entry.isFile()) {
      out.push({ name, abs })
    }
  }

  return out
}

/* ------------------------------ 写 ZIP ---------------------------------- */

async function main() {
  const [, , srcArg, outArg, topArg] = process.argv
  if (!srcArg || !outArg) {
    console.error('用法：node tools/pack-dir.mjs <源目录> <输出zip> [顶层目录名]')
    process.exit(1)
  }

  const srcAbs = path.resolve(srcArg)
  const outPath = path.resolve(outArg)
  const top = topArg || path.basename(srcAbs)

  const srcInfo = await stat(srcAbs).catch(() => null)
  if (!srcInfo?.isDirectory()) {
    console.error(`✖ 源目录不存在：${srcAbs}`)
    process.exit(1)
  }

  const files = await collect(srcAbs, top)
  console.log(`准备打包 ${files.length} 个文件 → ${top}`)

  const localParts = []
  const centralParts = []
  let offset = 0

  for (const file of files) {
    const nameBuffer = Buffer.from(file.name, 'utf8')
    const raw = await readFile(file.abs)
    const stats = await stat(file.abs)
    const { time, day } = dosDateTime(stats.mtime)

    const crc = crc32(raw)
    const deflated = deflateRawSync(raw, { level: 9 })
    const useDeflate = deflated.length < raw.length
    const data = useDeflate ? deflated : raw
    const method = useDeflate ? 8 : 0

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 文件名
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(time, 10)
    localHeader.writeUInt16LE(day, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(data.length, 18)
    localHeader.writeUInt32LE(raw.length, 22)
    localHeader.writeUInt16LE(nameBuffer.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localParts.push(localHeader, nameBuffer, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(time, 12)
    central.writeUInt16LE(day, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuffer.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuffer)

    offset += localHeader.length + nameBuffer.length + data.length
  }

  const centralBuffer = Buffer.concat(centralParts)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBuffer.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  const zip = Buffer.concat([...localParts, centralBuffer, end])
  await mkdir(path.dirname(outPath), { recursive: true })
  await writeFile(outPath, zip)

  console.log(`✅ ${outPath}`)
  console.log(`   条目 ${files.length} 个，大小 ${(zip.length / 1024).toFixed(1)} KB`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
