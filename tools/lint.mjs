/**
 * 仓库自检：JS 语法 + 密钥泄漏
 * ------------------------------------------------------------------
 * 用法：node tools/lint.mjs
 *
 * 检查两件事：
 *
 * 1) 语法检查
 *    对仓库里所有 .js / .mjs 跑 `node --check`。
 *    接口层是纯 JavaScript，没有编译步骤 —— 语法错了要到线上跑起来才炸。
 *    这道检查把它提前到提交时。
 *
 * 2) 密钥泄漏
 *    把 back_end_api/.env 里真正的密钥值读出来，
 *    然后在**除 .env 本身以外**的所有文本文件里搜一遍。
 *    搜到就报错。
 *
 *    为什么值得专门写一个脚本：
 *    密钥最容易漏的地方不是代码，是**文档和打包脚本** ——
 *    「后台口令是 xxx」这句话写进 README，一句「方便老师登录」，
 *    提交时谁也不会多想。但只要提交了，全世界都能看到。
 *
 *    顺带检查：
 *      · 真正该出现密钥的文件（.env / .admin-password.txt）必须被 .gitignore 排除
 *      · 源码包 zip 里不能混进密钥文件
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(import.meta.dirname, '..')

/** 跳过的目录 */
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'dist-pages', 'dist-worker', '.git', '.wrangler', '.edge-profile',
  '.edge-probe', 'screenshots', '_work', 'shots', 'out',
])

/** 只读这些文本文件 */
const TEXT_EXT = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.jsonc', '.md', '.txt', '.sql',
  '.css', '.html', '.yml', '.yaml', '.toml', '.env', '.sh', '.bat', '.ps1',
])

/** 收集所有文件 */
async function walk(dir, out = []) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walk(full, out)
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

/* ------------------------------ 1) 语法检查 ------------------------------ */

async function checkSyntax(files) {
  const problems = []
  for (const file of files) {
    const ext = path.extname(file)
    if (ext !== '.js' && ext !== '.mjs' && ext !== '.cjs') continue
    try {
      await execFileAsync(process.execPath, ['--check', file], { windowsHide: true })
    } catch (err) {
      const msg = String(err.stderr || err.message || '')
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, 4)
        .join(' | ')
      problems.push({ file, msg })
    }
  }
  return problems
}

/* ------------------------------ 2) 密钥泄漏 ------------------------------ */

/**
 * 哪些值算「公开的」，不算密钥泄漏
 * ------------------------------------------------------------------
 * Supabase 有两类 key，性质完全不同：
 *   sb_publishable_xxx —— **设计上就是公开的**，前端要拿着它直连数据库，
 *                          安全性靠 RLS 策略兜底，不是靠藏起来。
 *                          把它当密钥来查，整仓都是误报。
 *   sb_secret_xxx      —— 真正的服务端密钥，绝不能出现前端/文档里。
 *
 * 另外还有「开发默认口令」：它本来就写在 config.js 里，是公开的常量，
 * 线上如果还在用它，服务端启动时会打警告。文档里不能把它写成「线上口令」，
 * 但源码里出现它是正常的。
 */
function isPublicValue(value) {
  if (value.startsWith('sb_publishable_')) return true
  if (value === DEV_ADMIN_PASSWORD) return true
  return false
}

/** 开发默认口令（从 config.js 里读，避免两处各写一份对不上） */
async function readDevAdminPassword() {
  try {
    const src = await readFile(path.join(ROOT, 'back_end_api', 'src', 'config.js'), 'utf8')
    const m = /DEV_ADMIN_PASSWORD\s*=\s*'([^']+)'/.exec(src)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

/**
 * 从 .env 里读出所有「值看起来像密钥」的条目
 * @returns {Promise<Array<{ name: string, value: string }>>}
 */
async function readSecretsFromEnv() {
  const envPath = path.join(ROOT, 'back_end_api', '.env')
  let raw = ''
  try {
    raw = await readFile(envPath, 'utf8')
  } catch {
    return []
  }

  const secrets = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const name = trimmed.slice(0, eq).trim()
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
    if (!value) continue

    // 只把「足够长且随机」的当密钥（短的值比如端口号 4100 撞上也没意义）
    if (value.length < 16) continue
    // URL 之类的公开地址不算密钥
    if (/^https?:\/\//i.test(value)) continue
    // 哈希也算密钥（ADMIN_PASSWORD_HASH 泄露 = 口令可被离线爆破）
    secrets.push({ name, value })
  }
  return secrets
}

/** 后台口令明文（只在本机存在） */
async function readPlaintextPassword() {
  const p = path.join(ROOT, 'back_end_api', '.admin-password.txt')
  try {
    const raw = (await readFile(p, 'utf8')).trim()
    return raw.length >= 8 ? raw : ''
  } catch {
    return ''
  }
}

async function checkLeaks(files, secrets, password, devPassword) {
  const problems = []
  const notes = []
  const needles = secrets.map((s) => ({ label: s.name, value: s.value }))
  if (password) needles.push({ label: '后台口令明文', value: password })

  if (!needles.length) {
    return { problems, notes, note: '本机没有找到密钥文件，跳过泄漏检查' }
  }

  for (const file of files) {
    // 密钥文件自己除外 —— 它就是要存明文的地方
    const base = path.basename(file)
    if (base === '.env' || base === '.admin-password.txt' || base === '.env.local') continue
    if (!TEXT_EXT.has(path.extname(file))) continue

    let text = ''
    try {
      text = await readFile(file, 'utf8')
    } catch {
      continue
    }

    for (const needle of needles) {
      if (!text.includes(needle.value)) continue

      // 公开值（publishable key / 开发默认口令）只记一条提示，不算失败
      if (isPublicValue(needle.value)) {
        notes.push({
          file,
          label: needle.label,
          preview: `${needle.value.slice(0, 10)}…（公开值：设计上就是要给人看的）`,
        })
        continue
      }

      problems.push({
        file,
        label: needle.label,
        // 只显示密钥的前 4 个字符，不把密钥再抄一遍到日志里
        preview: `${needle.value.slice(0, 4)}…（长度 ${needle.value.length}）`,
      })
    }
  }

  return { problems, notes, note: '' }
}

/** 检查 .gitignore 是否覆盖了密钥文件 */
async function checkGitignore() {
  const problems = []
  let raw = ''
  try {
    raw = await readFile(path.join(ROOT, '.gitignore'), 'utf8')
  } catch {
    return ['没有找到 .gitignore']
  }
  // .env / .env.local / .dev.vars 要被排除
  for (const pattern of ['.env', '.dev.vars']) {
    if (!raw.includes(pattern)) problems.push(`.gitignore 里没有 ${pattern}`)
  }
  // 口令明文文件：`.admin-password.txt` 或 `**/.admin-password.txt` 任一即可
  if (!raw.includes('.admin-password.txt')) {
    problems.push('.gitignore 里没有 .admin-password.txt')
  }
  return problems
}

/** 检查源码包 zip 里是否混进了密钥文件 */
async function checkZip() {
  const problems = []
  const zipPath = path.join(path.dirname(ROOT), '..', '树洞-源码包.zip')
  const info = await stat(zipPath).catch(() => null)
  if (!info) return problems

  // 用 Node 自带的 zlib 读 zip 的中央目录太麻烦，这里直接扫二进制里的文件名
  const buf = await readFile(zipPath)
  const text = buf.toString('latin1')
  for (const pattern of ['.env', '.admin-password.txt', '.dev.vars']) {
    // 只匹配路径里出现的文件名，且排除 .env.example 这类模板
    const re = new RegExp(`[^\\w/]${pattern.replace('.', '\\.')}(?![\\w.-])`, 'g')
    if (re.test(text)) problems.push(`源码包 zip 里出现了 ${pattern}`)
  }
  return problems
}

/* --------------------------------- 主流程 --------------------------------- */

const allFiles = await walk(ROOT)

console.log('── 1) JavaScript 语法检查 ──')
const syntaxProblems = await checkSyntax(allFiles)
if (syntaxProblems.length) {
  for (const p of syntaxProblems) {
    console.log(`❌ ${path.relative(ROOT, p.file)}`)
    console.log(`   ${p.msg}`)
  }
  console.log(`❌ ${syntaxProblems.length} 个文件语法有问题\n`)
} else {
  console.log('✅ 全部通过\n')
}

console.log('── 2) 密钥泄漏检查 ──')
const secrets = await readSecretsFromEnv()
const password = await readPlaintextPassword()
const devPassword = await readDevAdminPassword()
const leak = await checkLeaks(allFiles, secrets, password, devPassword)

if (leak.note) {
  console.log(`⚠  ${leak.note}\n`)
} else {
  if (leak.problems.length) {
    for (const p of leak.problems) {
      console.log(`❌ ${path.relative(ROOT, p.file)} 含有 ${p.label}（${p.preview}）`)
    }
    console.log(`❌ ${leak.problems.length} 处泄漏\n`)
  } else {
    console.log(`✅ 扫描 ${allFiles.length} 个文件，没有发现密钥泄漏`)
  }

  // 公开值（publishable key / 开发默认口令）出现的位置 —— 只提示，不算失败
  if (leak.notes.length) {
    const files = new Set(leak.notes.map((n) => n.file))
    console.log(
      `ℹ  ${leak.notes.length} 处出现了「设计上就是公开的值」` +
        `（publishable key / 开发默认口令），分布在 ${files.size} 个文件里。`,
    )
    console.log('   这类值靠 RLS 和启动告警兜底，不算泄漏；但文档里别把它写成「线上口令」。')
    console.log('')
  }
}

console.log('── 3) .gitignore 覆盖检查 ──')
const ignoreProblems = await checkGitignore()
if (ignoreProblems.length) {
  for (const p of ignoreProblems) console.log(`❌ ${p}`)
  console.log('')
} else {
  console.log('✅ 密钥文件都已被排除\n')
}

console.log('── 4) 源码包 zip 检查 ──')
const zipProblems = await checkZip()
if (zipProblems.length) {
  for (const p of zipProblems) console.log(`❌ ${p}`)
  console.log('')
} else {
  console.log('✅ zip 里没有密钥文件\n')
}

const failed =
  syntaxProblems.length + leak.problems.length + ignoreProblems.length + zipProblems.length
console.log(failed === 0 ? '✅ 自检全部通过' : `❌ 自检发现 ${failed} 个问题`)
process.exit(failed ? 1 : 0)
