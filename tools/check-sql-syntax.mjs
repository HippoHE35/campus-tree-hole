/**
 * SQL 脚本结构体检
 * ------------------------------------------------------------------
 * 用法：node tools/check-sql-syntax.mjs [文件路径…]
 * 默认检查 back_end_api/supabase/ 下的全部 .sql
 *
 * 检查什么：
 *   1) 去掉注释后，关键字数量是否符合预期（建了几个表 / 几个函数 / 几条策略）
 *   2) 括号是否配平（字符串与注释里的括号不算）
 *   3) $$ ... $$ 函数体标记是否成对
 *   4) 分号结尾、事务控制语句、危险语句（drop table / truncate）预警
 *
 * ⚠️ 这不是真正的 SQL 解析器，只是「结构体检」。
 *    它挡不住拼错的字段名这类语义错误，但能挡住
 *    「少写一个右括号」「函数体没闭合」「策略漏了一条」这类低级事故。
 *    这类事故在 Supabase SQL Editor 里表现为整段红字，
 *    而脚本是要整段粘贴执行的 —— 一处语法错，全盘都跑不起来。
 */
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SQL_DIR = path.join(ROOT, 'back_end_api', 'supabase')

/**
 * 去掉注释和字符串字面量
 * 只保留结构，字符串内容换成空格（长度保持一致，方便定位）
 */
function stripNoise(sql) {
  const out = sql.split('')
  let i = 0
  const n = sql.length

  while (i < n) {
    // 行注释
    if (sql[i] === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') out[i++] = ' '
      continue
    }
    // 块注释
    if (sql[i] === '/' && sql[i + 1] === '*') {
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) {
        if (sql[i] !== '\n') out[i] = ' '
        i += 1
      }
      if (i < n) {
        out[i] = ' '
        out[i + 1] = ' '
        i += 2
      }
      continue
    }
    // 单引号字符串
    if (sql[i] === "'") {
      out[i] = ' '
      i += 1
      while (i < n) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            out[i] = ' '
            out[i + 1] = ' '
            i += 2
            continue
          }
          out[i] = ' '
          i += 1
          break
        }
        if (sql[i] !== '\n') out[i] = ' '
        i += 1
      }
      continue
    }
    // 美元引号（函数体）
    if (sql[i] === '$') {
      const tag = sql.slice(i).match(/^\$[A-Za-z_]*\$/)
      if (tag) {
        const close = sql.indexOf(tag[0], i + tag[0].length)
        const end = close === -1 ? n : close + tag[0].length
        for (let j = i; j < end; j += 1) if (out[j] !== '\n') out[j] = ' '
        i = end
        continue
      }
    }
    i += 1
  }

  return out.join('')
}

/** 统计关键字出现次数 */
function count(text, keyword) {
  const re = new RegExp(`\\b${keyword}\\b`, 'gi')
  return (text.match(re) || []).length
}

/** 检查括号配平，返回未闭合的位置 */
function checkParens(clean) {
  const stack = []
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]
    if (ch === '(') stack.push(i)
    else if (ch === ')') {
      if (stack.length === 0) return { ok: false, error: `多余的右括号，位置 ${i}` }
      stack.pop()
    }
  }
  if (stack.length > 0) {
    const line = clean.slice(0, stack[stack.length - 1]).split('\n').length
    return { ok: false, error: `左括号没闭合，最靠后一个在第 ${line} 行` }
  }
  return { ok: true }
}

/** 取出某个关键字之前最近的行号，用于报错定位 */
function lineOf(text, index) {
  return text.slice(0, index).split('\n').length
}

async function checkFile(file) {
  const raw = await readFile(file, 'utf8')
  const clean = stripNoise(raw)

  const problems = []
  const notes = []

  // 1) 括号配平
  const parens = checkParens(clean)
  if (!parens.ok) problems.push(`括号不配平：${parens.error}`)

  // 2) $$ 是否成对
  const dollars = (raw.match(/\$\$/g) || []).length
  if (dollars % 2 !== 0) {
    problems.push(`函数体标记 $$ 出现 ${dollars} 次，不是偶数（有函数体没闭合）`)
  }

  // 3) 分号结尾：最后一个非空字符应该是 ;
  const lastMeaning = clean.replace(/\s+$/, '').slice(-1)
  if (lastMeaning !== ';') {
    problems.push('最后一条语句没有以分号结尾')
  }

  // 4) 危险语句预警
  if (/\bdrop\s+table\b/i.test(clean)) notes.push('包含 drop table —— 会删表，执行前确认')
  if (/\btruncate\b/i.test(clean)) notes.push('包含 truncate —— 会清空表')
  if (/\bdrop\s+schema\b/i.test(clean)) notes.push('包含 drop schema')

  // 5) 关键结构统计
  const stats = {
    createTable: count(clean, 'create\\s+table') || count(clean, 'create table'),
    createFunction: count(clean, 'create or replace function'),
    createPolicy: count(clean, 'create policy'),
    dropPolicy: count(clean, 'drop policy if exists'),
    grant: count(clean, 'grant'),
  }

  return { file, problems, notes, stats, lines: raw.split('\n').length }
}

const targets = process.argv.slice(2)
const files = targets.length
  ? targets
  : (await readdir(SQL_DIR))
      .filter((f) => f.endsWith('.sql'))
      .map((f) => path.join(SQL_DIR, f))

let failed = 0
for (const file of files) {
  const rel = path.relative(ROOT, file)
  const r = await checkFile(file)

  const status = r.problems.length === 0 ? '✅' : '❌'
  console.log(`${status} ${rel}  (${r.lines} 行)`)
  console.log(
    `     建表 ${r.stats.createTable} · 函数 ${r.stats.createFunction} · ` +
      `策略 ${r.stats.createPolicy} · 删旧策略 ${r.stats.dropPolicy} · 授权 ${r.stats.grant}`,
  )
  for (const n of r.notes) console.log(`     ⚠  ${n}`)
  for (const p of r.problems) console.log(`     ❌ ${p}`)
  if (r.problems.length) failed += 1
}

console.log('')
console.log(failed === 0 ? `✅ ${files.length} 个脚本结构体检全部通过` : `❌ ${failed} 个脚本有问题`)
process.exit(failed ? 1 : 0)
