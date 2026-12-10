/**
 * 在线上 bundle 里搜字符串（自动尝试原文与 \uXXXX 转义两种形式）
 * 用法：node tools/find-in-bundle.mjs <页面地址> <要搜的字符串> [更多字符串...]
 */
const PAGE = process.argv[2]
const NEEDLES = process.argv.slice(3)

const html = await (await fetch(PAGE)).text()
const jsPath = (html.match(/src="(\/assets\/[^"]+\.js)"/) || [])[1]
if (!jsPath) {
  console.error('页面里没找到 JS bundle')
  process.exit(1)
}
const code = await (await fetch(new URL(jsPath, PAGE))).text()

console.log(`bundle: ${jsPath}  (${code.length} 字符)\n`)

for (const needle of NEEDLES) {
  const esc = [...needle]
    .map((ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
    .join('')
  const plainHit = code.includes(needle)
  const escHit = code.includes(esc)
  const hit = plainHit || escHit
  console.log(`${hit ? '✅' : '❌'} ${needle}`)
  if (hit) {
    const idx = plainHit ? code.indexOf(needle) : code.indexOf(esc)
    const s = Math.max(0, idx - 350)
    console.log('   …' + code.slice(s, idx + 250).replace(/\n/g, ' ') + '…\n')
  }
}
