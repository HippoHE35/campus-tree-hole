# 树洞 · 手机端前台（front_end）

匿名倾诉平台的用户端，**移动端优先**，React 18 + TypeScript + Vite + Tailwind CSS + React Router v6，数据层直接对接 Supabase。

## 快速开始

```bash
cd front_end
npm install

# 1) 复制环境变量模板并填入自己的 Supabase 配置
copy .env.example .env.local      # Windows
# cp .env.example .env.local      # macOS / Linux

# 2) 启动开发服务器（默认 8100 端口）
npm run dev
```

浏览器打开 http://localhost:8100 ，手机真机调试用同一局域网的 `Network` 地址。

> 端口说明：`8000 / 5000 / 4000` 已被「公司企业官网」作业占用，本项目改用 **8100**，避免端口冲突。

## 环境变量

| 变量 | 说明 |
|---|---|
| `VITE_SUPABASE_URL` | Supabase 项目地址，如 `https://xxxx.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | 匿名 / publishable 密钥（可公开在前端） |

两个变量必须在 `front_end/.env.local` 中配置（该文件不进版本库）。
若未配置，页面会显示引导页而不是白屏。

## 目录结构

```
front_end/
├─ index.html                  # 移动端 viewport 配置
├─ vite.config.ts              # 端口 8100、@ 路径别名
├─ tailwind.config.js          # 设计令牌：夜色 / 暖灯 / 苔绿
├─ .env.local                  # 本地 Supabase 配置（勿提交）
└─ src/
   ├─ main.tsx                 # 入口：配置检查 + 渲染
   ├─ App.tsx                  # 路由表（createBrowserRouter）
   ├─ index.css                # Tailwind 指令 + 全局基础样式
   ├─ lib/
   │  └─ supabaseClient.ts     # 全局唯一 Supabase 实例
   ├─ types/
   │  ├─ database.ts           # 数据库表类型（编译期校验）
   │  └─ index.ts              # 业务类型
   ├─ utils/
   │  ├─ mappers.ts            # 数据库行 → 前端对象
   │  └─ time.ts               # 中文相对时间
   ├─ hooks/
   │  ├─ usePosts.ts           # 帖子分页加载 / 下拉刷新 / 触底加载
   │  ├─ useComments.ts        # 评论列表
   │  └─ useInfiniteScroll.ts  # 触底哨兵
   ├─ components/              # PostCard / ImageUploader / CommentItem …
   └─ pages/
      ├─ Home.tsx              # 首页：瀑布流 + 悬浮发帖按钮
      ├─ CreatePost.tsx        # 发帖：文本 + 图片上传
      ├─ PostDetail.tsx        # 详情：正文 + 评论 + 底部输入框
      ├─ Layout.tsx            # 布局壳
      └─ NotFound.tsx          # 404
```

## 页面与路由

| 路由 | 页面 | 说明 |
|---|---|---|
| `/` | `Home.tsx` | 标题栏 + 卡片式瀑布流 + 右下角悬浮发帖按钮，滚动到底自动加载下一页 |
| `/create` | `CreatePost.tsx` | 多行文本框（500 字上限 + 实时计数）+ 图片上传 + 发布按钮 |
| `/post/:id` | `PostDetail.tsx` | 完整正文 + 配图 + 评论列表 + 底部固定评论输入框 |
| `*` | `NotFound.tsx` | 404 |

## 数据层

全部走 `@supabase/supabase-js`，只做三件事：

| 操作 | 表 | 说明 |
|---|---|---|
| 读列表 | `posts` | `order('created_at', {ascending:false}).range(from,to)` 分页 |
| 读详情 | `posts` | `eq('id', id).maybeSingle()` |
| 读评论 | `comments` | `eq('post_id', id).order('created_at')` |
| 发帖 | `posts` | `insert({ content, image_url }).select('id').single()` |
| 评论 | `comments` | `insert({ post_id, content })` |
| 上传图片 | Storage `images` 桶 | `storage.from('images').upload()` → `getPublicUrl()` |

写入权限由 Supabase RLS 控制（`back_end_api/supabase/schema.sql`）。

## 图片上传

1. 文件先在本地校验：必须是图片、≤ 5MB
2. `supabase.storage.from('images').upload(path, file)`，文件名带时间戳 + 随机串避免重名
3. `getPublicUrl(path)` 拿到公开链接，写入 `posts.image_url`

> **前置条件**：Supabase Storage 里要有名为 `images` 的**公开**桶。
> 没有的话到 SQL Editor 执行 `back_end_api/supabase/storage-bucket.sql`（幂等脚本，可重复跑）。

## 常用命令

```bash
npm run dev        # 开发服务器（8100）
npm run build      # 类型检查 + 生产构建 → dist/
npm run preview    # 本地预览生产构建
npm run typecheck  # 只跑类型检查
```

## 辅助脚本（tools/）

| 脚本 | 作用 |
|---|---|
| `node tools/seed-demo.mjs` | 灌入 29 条演示帖子 + 22 条评论 + 4 条举报（ID 记录在 `demo-ids.json`，内容源 `tools/demo-content.mjs`） |
| `node tools/clear-demo.mjs` | 按记录的 ID 精确清空演示数据 |
| `node tools/serve-dist.mjs [端口]` | 零依赖静态服务器，托管 `dist/`（带 SPA 路由回退） |
| `node tools/screenshot.mjs <目录> [宽] [高] [地址]` | 无头 Edge 批量截图（Node 24 原生 WebSocket，无需 puppeteer） |

## 设计说明

- **视觉**：清新淡雅浅色系 —— 米白纸感底 `#F5F8F6` + 纯白卡片 + 鼠尾草绿主色 `#57A183` + 雾霭蓝辅色 `#7BA8C6`，正文用绿灰墨色 `#2F3E37`（不用纯黑，更柔和）；正文用宋体（衬线）营造信笺感
- **色板令牌**（`tailwind.config.js`）：`paper`（背景/卡片/浅块）、`ink`（文字三级）、`sage`（主色）、`harbor`（辅色）
- **移动端优先**：布局按 375–430px 设计，桌面端保持手机宽度居中；适配 iPhone 安全区
- **触控友好**：可点区域 ≥ 40px，按钮带 `active:scale` 反馈，禁用 `:active` 触摸高亮
- **性能**：图片 `loading="lazy"` + `decoding="async"`，列表按 12 条分页，触底用 IntersectionObserver 预加载
