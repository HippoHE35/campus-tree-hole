/**
 * 读取本地的环境变量文件（.env / .dev.vars）
 * ------------------------------------------------------------------
 * 为什么单独抽出来：
 *   之前 set-pages-secrets.mjs 和 deploy-worker.mjs 都是这么写的：
 *
 *     const env = {
 *       ...(await readEnvFile('.env')),
 *       ...(await readEnvFile('.dev.vars')),   // ← 后展开的覆盖前面的
 *     }
 *
 *   看着没问题，实际埋了个大雷：
 *   **.dev.vars 会覆盖 .env**。
 *
 *   踩坑经过：换了新的管理员口令，哈希写进了 .env；
 *   但 .dev.vars 里还留着上一版的旧哈希（那是给 wrangler dev 本地用的），
 *   于是上传到 Cloudflare 的是旧哈希 ——
 *   脚本打印「✅ 全部密钥已精确上传」，看起来一切正常，
 *   线上却还在认旧口令。
 *
 *   脚本层（读文件 → 上传）没有错，错的是**优先级规则没说清楚**，
 *   而且没有任何一处会告诉你「这两个文件打架了」。
 *
 * 现在的规则（写死在这里，不给各处自行发挥）：
 *   1. .env 是部署用的权威来源
 *   2. .dev.vars 只补充 .env 里没有的键
 *   3. 同一个键在两个文件里值不一样 → 打印显眼的冲突警告，并按 .env 的值走
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * 解析一个 env 风格的文件
 * @param {string} file
 * @returns {Promise<Record<string,string>>}
 */
export async function readEnvFile(file) {
  const out = {}
  let text = ''
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return out
  }

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}

/**
 * 读取 .env 与 .dev.vars，合并成一份
 * @param {string} apiDir back_end_api 目录的绝对路径
 * @returns {Promise<{ env: Record<string,string>, conflicts: Array<{key:string, envValue:string, devVarsValue:string}> }>}
 */
export async function loadEnvFiles(apiDir) {
  const main = await readEnvFile(path.join(apiDir, '.env'))
  const dev = await readEnvFile(path.join(apiDir, '.dev.vars'))

  const env = { ...dev, ...main } // .env 覆盖 .dev.vars
  const conflicts = []

  for (const [key, envValue] of Object.entries(main)) {
    if (key in dev && dev[key] !== envValue) {
      conflicts.push({ key, envValue, devVarsValue: dev[key] })
    }
  }

  if (conflicts.length) {
    console.warn('')
    console.warn('⚠️  .env 与 .dev.vars 有冲突的键（已按 .env 的值走）：')
    for (const c of conflicts) {
      console.warn(`   · ${c.key}：.env 与 .dev.vars 不是同一个值`)
    }
    console.warn('   .dev.vars 通常是 wrangler dev 的本地副本，改了 .env 记得同步它，')
    console.warn('   否则本地跑出来的行为和线上对不上。')
    console.warn('')
  }

  return { env, conflicts }
}
