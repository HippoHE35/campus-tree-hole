/**
 * 演示数据灌入脚本
 * ------------------------------------------------------------------
 * 用法：node tools/seed-demo.mjs
 * 作用：往 posts / comments 表写入一批演示内容，方便本地预览与答辩演示
 *
 * 设计：
 *   1) 不在正文里留任何标记，避免污染展示效果；
 *   2) 写入后把生成的帖子 ID 记录到 tools/demo-ids.json，
 *      清理时按 ID 精确删除（评论随外键级联一起删）。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ENV_FILE = path.resolve(__dirname, '../.env.local')
const IDS_FILE = path.resolve(__dirname, './demo-ids.json')

/** 读取 .env.local */
async function loadEnv() {
  const raw = await readFile(ENV_FILE, 'utf8')
  const env = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx === -1) continue
    env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim()
  }
  return env
}

/** 生成几分钟前的 ISO 时间 */
function minutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60_000).toISOString()
}

/** 演示帖子：内容 + 可选配图 + 距今分钟数 */
const DEMO_POSTS = [
  {
    content:
      '今天食堂的阿姨多给了我一个鸡腿，说我太瘦了。偷偷记一下，今天也算被温柔对待的一天。',
    ago: 12,
  },
  {
    content: '图书馆四楼那个位置被占了，那是我踩点找到的最佳光线角度。算了，坐窗边也一样。',
    imageUrl: 'https://placehold.co/600x800/EDF2EF/3E8168?text=library',
    ago: 48,
  },
  {
    content: '暗恋了三个月的人今天跟我说话了。他说的是「借支笔」。但我记了一整天。',
    ago: 95,
  },
  {
    content:
      '期末周的书堆得比人高，走廊尽头的落地窗刚好能看见夕阳。我在那里站了十分钟，谁也没告诉。',
    imageUrl: 'https://placehold.co/600x600/F8F1E7/D89A52?text=sunset',
    ago: 160,
  },
  {
    content:
      '在朋友圈发了一条动态，三分钟没人点赞，五分钟后自己删了。原来我不是不想被看见。',
    ago: 300,
  },
  {
    content: '宿舍室友今天半夜给我带了一份夜宵。我们谁都没说话，但那盒饭是热的。',
    ago: 520,
  },
  {
    content: '被现在的自己讨厌，但好像也只能先这样了。明天继续。',
    ago: 900,
  },
  {
    content: '好像有点想家了。给妈妈打了个电话，说的是「挺好的」。',
    imageUrl: 'https://placehold.co/600x900/EAF1F5/4F819F?text=home',
    ago: 1500,
  },
  {
    content: '篮球场有个小孩在学运球，笑得很大声。站在旁边看了一会儿，很治愈。',
    ago: 2200,
  },
  {
    content: '如果可以重来一次，我还是会在那排靠窗的座位上遇见你。',
    ago: 3000,
  },
]

/** 演示评论：挂在第一条帖子下 */
const DEMO_COMMENTS = [
  { content: '看到这条也被治愈了，谢谢你。', ago: 8 },
  { content: '阿姨都看出你瘦了，说明真的该多吃点。', ago: 5 },
  { content: '在的，给你比个大拇指。', ago: 2 },
]

async function main() {
  const env = await loadEnv()
  const url = env.VITE_SUPABASE_URL
  const key = env.VITE_SUPABASE_ANON_KEY

  if (!url || !key) {
    console.error('缺少 .env.local 配置')
    process.exit(1)
  }

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  }

  // 1) 先清掉上一轮演示数据（按记录的 ID）
  try {
    const raw = await readFile(IDS_FILE, 'utf8')
    const oldIds = JSON.parse(raw).ids ?? []
    if (oldIds.length > 0) {
      const list = oldIds.map((id) => `"${id}"`).join(',')
      const del = await fetch(`${url}/rest/v1/posts?id=in.(${list})`, { method: 'DELETE', headers })
      if (del.ok) {
        const removed = await del.json()
        console.log(`已清理上一轮演示帖子 ${removed?.length ?? 0} 条`)
      }
    }
  } catch {
    console.log('没有上一轮演示数据记录')
  }

  // 2) 写入演示帖子
  console.log('写入演示帖子…')
  const rows = DEMO_POSTS.map((item) => ({
    content: item.content,
    image_url: item.imageUrl ?? null,
    created_at: minutesAgo(item.ago),
  }))

  const created = await fetch(`${url}/rest/v1/posts`, {
    method: 'POST',
    headers,
    body: JSON.stringify(rows),
  })
  if (!created.ok) {
    console.error('写入失败：', created.status, await created.text())
    process.exit(1)
  }
  const posts = await created.json()
  console.log(`已写入 ${posts.length} 条演示帖子`)

  // 3) 给第一条帖子挂评论
  if (posts[0]) {
    console.log('写入演示评论…')
    const commentRows = DEMO_COMMENTS.map((item) => ({
      post_id: posts[0].id,
      content: item.content,
      created_at: minutesAgo(item.ago),
    }))
    const res = await fetch(`${url}/rest/v1/comments`, {
      method: 'POST',
      headers,
      body: JSON.stringify(commentRows),
    })
    if (!res.ok) {
      console.error('评论写入失败：', res.status, await res.text())
    } else {
      console.log(`已写入 ${commentRows.length} 条演示评论`)
    }
  }

  // 4) 记录 ID，供清理脚本使用
  await writeFile(
    IDS_FILE,
    JSON.stringify({ ids: posts.map((p) => p.id), createdAt: new Date().toISOString() }, null, 2),
    'utf8',
  )
  console.log(`已记录 ${posts.length} 个帖子 ID 到 tools/demo-ids.json`)

  console.log('\n完成。清理演示数据可执行：node tools/clear-demo.mjs')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
