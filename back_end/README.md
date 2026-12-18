# 树洞 · PC 端管理后台（back_end）

React 18 + TypeScript + Vite + **Mantine 7** + React Router v6 的后台管理端。

## 快速开始

```bash
cd back_end
npm install

# 先启动接口层（后台所有数据都走它）
cd ../back_end_api && npm run dev      # http://127.0.0.1:4100

# 再启动后台
cd ../back_end && npm run dev          # http://127.0.0.1:5100
```

管理员口令：本机明文在 `back_end_api/.admin-password.txt`，线上只存哈希 `ADMIN_PASSWORD_HASH`

> 后台的 `/api` 请求由 Vite 开发代理转发到 `http://127.0.0.1:4100`，
> 所以浏览器侧看到的都是同源请求，不需要处理 CORS。

## 目录结构

```
back_end/
├─ index.html
├─ vite.config.ts              # 端口 5100 + /api 代理
├─ postcss.config.js           # postcss-preset-mantine
├─ .env.local
└─ src/
   ├─ main.tsx                 # MantineProvider + 主题 + 路由
   ├─ App.tsx                  # 路由表
   ├─ theme.ts                 # Mantine 主题（鼠尾草绿 / 雾霭蓝）
   ├─ index.css
   ├─ lib/
   │  ├─ api.ts                # 接口客户端（自动带 token）
   │  └─ types.ts              # 后台数据类型
   ├─ hooks/
   │  └─ useAuth.tsx           # 登录状态（localStorage 持久化）
   ├─ components/
   │  ├─ AdminLayout.tsx       # AppShell 布局 + 侧边栏
   │  ├─ RequireAuth.tsx       # 路由守卫
   │  └─ StatCard.tsx          # 指标卡
   └─ pages/
      ├─ Login.tsx             # 管理员登录
      ├─ Dashboard.tsx         # 数据看板（指标卡 + 趋势图）
      ├─ PostsManage.tsx       # 树洞管理
      ├─ CommentsManage.tsx    # 评论管理
      └─ ReportsManage.tsx     # 举报处理
```

## 页面与路由

| 路由 | 页面 | 能力 |
|---|---|---|
| `/login` | Login | 口令登录，换取服务端签发的 token |
| `/` | Dashboard | 树洞 / 评论 / 举报 / 待处理举报四个指标 + 近 7 天趋势图 |
| `/posts` | PostsManage | 列表、关键词搜索、分页、删除（二次确认） |
| `/comments` | CommentsManage | 列表、搜索、分页、删除 |
| `/reports` | ReportsManage | 按状态筛选、标记已处理 / 驳回、举报成立时删除原帖 |

## 鉴权模型

后台**不直连 Supabase**，所有数据都经过 `back_end_api`：

```
浏览器(后台)  --Bearer token-->  back_end_api  --service_role/anon-->  Supabase
```

- 口令只在服务端比对，通过后签发 HS256 JWT（默认 7 天）
- token 存 localStorage，请求时自动带 `Authorization: Bearer`
- 未登录访问受保护路由会被踢回 `/login`
- 服务端每个 `/api/admin/*` 都会独立校验 token，前端被扒也无法越权删除

## 设计

- 主色鼠尾草绿 `#57A183`、辅色雾霭蓝 `#7BA8C6`，与手机端前台同一套色板
- Mantine `AppShell` 布局，窄屏自动折叠侧边栏
- 表格用 `Table.ScrollContainer` 横向滚动，长文本三行截断
- 图表用 `@mantine/charts`（recharts 2.x）

## 命令

```bash
npm run dev        # 开发服务器（5100）
npm run build      # 类型检查 + 生产构建 → dist/
npm run typecheck  # 只跑类型检查
```

## 辅助脚本（tools/）

| 脚本 | 作用 |
|---|---|
| `node tools/serve-dist.mjs [端口] [接口地址]` | 托管 `dist/` 并把 `/api/*` 反代到接口层 |
| `node tools/screenshot.mjs <目录> [地址] [宽] [高]` | 无头 Edge 批量截图（自动登录） |
| `node tools/inspect.mjs` | 打印表格 DOM 状态，排查渲染问题 |
