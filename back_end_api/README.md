# 树洞 · 后端接口层（back_end_api）

连接「前台 / 后台」与「Supabase 数据库」的中间层。**零第三方依赖**，只 Node 内置模块与 Web 标准 API，因此同一份代码可以：

- 本地跑：`node src/server.js`
- 部署到 Cloudflare Pages Functions：`functions/api/[[path]].js`（线上实际使用的形态）
- 部署到 Cloudflare Workers：`export default { fetch: handler }`（国际备用配置 `wrangler.worker.jsonc`）

## 快速开始

```bash
cd back_end_api
cp .env.example .env        # Windows 用 copy
npm run dev                 # http://127.0.0.1:4100
npm run check               # 端到端自检（23 项）
```

## 配置（.env）

| 变量 | 说明 |
|---|---|
| `SUPABASE_URL` | 项目地址 |
| `SUPABASE_KEY` | anon / publishable key；**线上建议换成 service_role**（密钥只留服务端） |
| `ADMIN_PASSWORD` | 管理员明文口令（开发用） |
| `ADMIN_PASSWORD_HASH` | 管理员口令哈希（`pbkdf2$迭代次数$salt$hash`），线上推荐 |
| `JWT_SECRET` | token 签名密钥，务必改成随机长字符串 |
| `PORT` | 服务端口，默认 4100 |
| `ALLOWED_ORIGINS` | 允许跨域的来源，逗号分隔；`*` 不限制 |

## 目录结构

```
back_end_api/
├─ src/
│  ├─ handler.js        # 主处理器：Request → Response（与运行时无关）
│  ├─ server.js         # 本地 Node http 包装
│  ├─ router.js         # 极简路由表（零依赖）
│  ├─ http.js           # 统一响应格式 + CORS
│  ├─ config.js         # 配置读取与归一化
│  ├─ auth.js           # PBKDF2 密码哈希 + HS256 JWT
│  ├─ base.js           # 编码 / UUID / 时间等基础工具
│  ├─ supabase.js       # PostgREST 极简客户端
│  ├─ store.js          # 数据访问层（所有 Supabase 读写收口在此）
│  └─ routes/
│     ├─ public.js      # /api/health
│     └─ admin.js       # /api/admin/*
├─ supabase/
│  ├─ schema.sql            # 建表 + RLS
│  ├─ 02_reports_status.sql  # 举报表加 status 字段
│  └─ storage-bucket.sql    # Storage 建 images 公开桶
└─ tools/
   ├─ smoke.mjs         # 端到端自检
   └─ seed-reports.mjs  # 灌演示举报数据
```

## 接口清单

### 公开

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |

### 后台（需要 `Authorization: Bearer <token>`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/admin/login` | 口令登录，返回 token |
| GET | `/api/admin/me` | 校验 token |
| POST | `/api/admin/password` | 修改口令，返回新哈希 |
| GET | `/api/admin/overview?days=7` | 看板：四项总数 + 近 N 天趋势 |
| GET | `/api/admin/posts?page&size&keyword` | 树洞列表（含每条的举报数） |
| DELETE | `/api/admin/posts/:id` | 删除树洞（评论 / 举报级联删除） |
| GET | `/api/admin/posts/:id/comments` | 某条树洞下的评论 |
| GET | `/api/admin/comments?page&size&keyword` | 评论列表（含所属帖子摘要） |
| DELETE | `/api/admin/comments/:id` | 删除评论 |
| GET | `/api/admin/reports?page&size&status&keyword` | 举报列表 |
| PATCH | `/api/admin/reports/:id` | 更新举报状态，`removePost=true` 时删除原帖 |
| POST | `/api/admin/reports` | 手动补录举报 |

## 响应格式

```jsonc
// 成功
{ "data": { ... } }

// 失败
{ "error": { "code": "INVALID_CREDENTIALS", "message": "管理员口令不正确" } }
```

前端只需判断 `res.ok` 与 `body.error?.message`。

## 安全说明（课程项目 vs 真实生产）

| 项目 | 当前实现 | 生产环境应该怎么做 |
|---|---|---|
| 数据库密钥 | `.env` 里的 anon key | 换 `service_role`，并且只放在 Worker 的 secrets 里 |
| RLS | 全部对 `anon` 放开 | 收紧为「读放开、写需要登录角色」 |
| 管理员 | 单一口令 | 接 Supabase Auth，用 `users.is_admin` 判断 |
| 口令存储 | 明文（开发）/ PBKDF2 哈希（推荐） | 只用哈希 |
| HTTPS | 本地 http | 线上由 Cloudflare 强制 https |

## 已知取舍

- **趋势图用内存聚合**：每张表只拉一次 `created_at`，在服务端按天分组。
  逐天发 count 查询要 4~5 秒，改成聚合后 1.5 秒。帖子量到万级时应换成数据库视图或物化视图。
- **分页用 limit / offset**：PostgREST 的 `range` 不是查询参数，误用会报
  `failed to parse filter`。
- **`reports.status` 列缺失时自动降级**：接口会把所有举报视为「待处理」，
  并在响应里带 `degraded: true` 与提示文案，后台据此显示黄色提醒条。
