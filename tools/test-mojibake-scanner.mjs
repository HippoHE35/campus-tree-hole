/**
 * 乱码扫描器的自测
 * ------------------------------------------------------------------
 * 用法：node tools/test-mojibake-scanner.mjs
 *
 * 为什么需要这个自测：
 *   扫描器的「特征字表」既要抓得住真乱码，又不能误伤正常汉字。
 *   之前修过一次误报（把「搜索」「繁星」「素描」这种常用字误收进字表），
 *   修完必须确认**还抓得住真乱码** ——
 *   否则就是把扫描器改哑了，绿灯是假的。
 *
 * 做法：
 *   1) 拿一段正常中文，用 TextDecoder('gbk') 把它的 UTF-8 字节按 GBK 解一遍
 *      —— 这正是「PowerShell 5.1 用 GBK 读 UTF-8 文件」的效果
 *   2) 把结果写成临时文件，扫描器必须报出来
 *   3) 把正常中文写成临时文件，扫描器必须**不**报
 */
import { execFile } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import path from 'node:path'

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(import.meta.dirname, '..')

/** 造一段「正常中文」——特意包含几个容易被误判的常用字 */
const NORMAL_TEXT = `/**
 * 树洞管理：查看 / 搜索 / 删除
 * 搜索框支持繁星、琉璃、素描、印章、搜索结果等常用词。
 * 这段文字是正常的，不该被判成乱码。
 */
const 搜索 = '搜索结果'
`

/** 用 GBK 去解 UTF-8 字节 —— 模拟 PowerShell 5.1 的行为 */
function corrupt(text) {
  const utf8Bytes = Buffer.from(text, 'utf8')
  return new TextDecoder('gbk').decode(utf8Bytes)
}

async function scanFile(file) {
  try {
    const r = await execFileAsync(process.execPath, [path.join(ROOT, 'tools', 'scan-mojibake.mjs'), file], {
      windowsHide: true,
    })
    return { caught: false, output: r.stdout }
  } catch (err) {
    return { caught: true, output: `${err.stdout || ''}${err.stderr || ''}` }
  }
}

const dir = await mkdtemp(path.join(tmpdir(), 'mojibake-test-'))
let failed = 0

try {
  // 1) 真乱码必须被抓到
  const badFile = path.join(dir, 'bad.txt')
  await writeFile(badFile, corrupt(NORMAL_TEXT), 'utf8')
  const bad = await scanFile(badFile)
  if (bad.caught) {
    console.log('✅ 真乱码被扫描器抓到了')
  } else {
    console.log('❌ 真乱码没被抓到 —— 扫描器被改哑了！')
    console.log(bad.output)
    failed += 1
  }

  // 2) 正常中文不能误报
  const goodFile = path.join(dir, 'good.txt')
  await writeFile(goodFile, NORMAL_TEXT, 'utf8')
  const good = await scanFile(goodFile)
  if (!good.caught) {
    console.log('✅ 正常中文没有误报')
  } else {
    console.log('❌ 正常中文被误报了 —— 字表里混进了常用汉字')
    console.log(good.output)
    failed += 1
  }

  // 3) 扫描器自己的文件不能被自己报出来
  const self = await scanFile(path.join(ROOT, 'tools', 'scan-mojibake.mjs'))
  if (!self.caught) {
    console.log('✅ 扫描器没有自报')
  } else {
    console.log('❌ 扫描器把自己报成乱码了')
    console.log(self.output)
    failed += 1
  }
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log('')
console.log(failed === 0 ? '✅ 乱码扫描器自测全部通过' : `❌ ${failed} 项没通过`)
process.exit(failed ? 1 : 0)
