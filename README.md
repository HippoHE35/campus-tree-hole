# 树洞 · 期末大作业

匿名倾诉平台，**手机端前台 + PC 端后台 + 后端接口层**三件套。
技术栈：React 18 + TypeScript + Vite + Tailwind CSS / Mantine 7 / Supabase / React Router v6。

## 一、这个项目长什么样

| 端 | 目录 | 技术栈 | 端口 | 说明 |
|---|---|---|---|---|
| 手机端前台 | `front_end/` | React 18 + TS + Vite + Tailwind 3 + RRv6 | 8100 | 树洞广场（瀑布流）、发帖、详情+评论 |
| PC 端后台 | `back_end/` | React 18 + TS + Vite + **Mantine 7** + RRv6 | 5100 | 数据看板、树洞/评论管理、举报处理 |
| 后端接口层 | `back_end_api/` | Node 零依赖（可部署到 Cloudflare Pages Functions） | 4100 | 鉴权 + 数据聚合 + 统一响应 |

## 二、五分钟跑起来

```bash
# 1) 装依赖
cd front_end    && npm install && cd ..
cd back_end    && npm install && cd ..
# back_end_api 零依赖，不用装

# 2) 数据库（已在你的 Supabase 项目里建好，见下）

# 3) 一键启动三个服务
node start.js
```

打开：

- 手机端前台 http://127.0.0.1:8100
- PC 端后台 http://127.0.0.1:5100 （口令见 `back_end_api/.admin-password.txt`）
- 接口健康检查 http://127.0.0.1:4100/api/health

> 端口说明：`8000 / 5000 / 4000` 已被「公司企业官网」作业占用，本项目另起 8100 / 5100 / 4100。

## 三、数据库（Supabase）

项目地址：`https://nhxgiyxxotcgrdpeiqrl.supabase.co`

| 脚本 | 内容 | 状态 |
|---|---|---|
| `back_end_api/supabase/schema.sql` | posts / comments / reports 建表 + RLS 策略 | ✅ 已执行 |
| `back_end_api/supabase/02_reports_status.sql` | 给 reports 补 `status` / `handled_at` / `handled_by` | ✅ 已执行 |
| `back_end_api/supabase/storage-bucket.sql` | 建 Storage 公开桶 `images` | ✅ 已执行 |
| `back_end_api/supabase/parts/1~4` | 归属表 + 判定函数 + 收紧写权限 | ✅ 已执行 |
| `back_end_api/supabase/parts/6` | 软删除与归属信任（`deleted_at` / `trusted` / 列级权限 / 审计表） | ⬜ **待执行** |

表结构：

```sql
posts      (id uuid PK, content text, image_url text, created_at timestamptz,
             deleted_at timestamptz)              -- 软删除标记
comments   (id uuid PK, post_id uuid FK→posts, content text, created_at timestamptz)
reports    (id uuid PK, post_id uuid FK→posts, reason text, created_at timestamptz,
             status text, handled_at timestamptz, handled_by text)
post_owners(post_id uuid PK FK→posts, owner_id text, trusted boolean)
admin_audit_log(id uuid PK, actor text, action text,
                target_type text, target_id text, detail jsonb, created_at timestamptz)
```

RLS 现状：**不是**「全部放开」。现在是三版演进后的状态 ——

- 读：公开（树洞是公开广场），但已删除的帖子默认看不见（本人和后台除外）
- 写：按「本人 / 后台 / 公开」三类分开，只有本人能删自己的树洞
- **列级权限**：匿名角色对 `posts` 只能改 `deleted_at`，改不了正文
- **归属信任**：认领来的归属只能删、不能改正文

## 四、功能清单

**手机端前台**
- 树洞广场：卡片式瀑布流、按创建时间倒序、滚动到底自动加载下一页
- 发帖：500 字上限 + 实时计数 + 图片上传（Supabase Storage `images` 桶，≤5MB）
- 详情：完整正文 + 配图 + 评论列表 + 底部固定评论输入框
- 移动端优先：按 375–430px 设计，适配 iPhone 安全区，触控反馈

**PC 端后台**
- 管理员登录：口令换取服务端签发的 JWT
- 数据看板：树洞 / 评论 / 举报 / 待处理举报四项指标 + 近 7 天趋势图
- 树洞管理：列表、关键词搜索、分页、删除（评论与举报级联清除）
- 评论管理：列表、搜索、分页、删除
- 举报处理：按状态筛选、标记已处理 / 驳回、举报成立时删除原帖

**后端接口层**
- 全部 `/api/admin/*` 强制校验 token，越权直接 401
- 口令用 PBKDF2-SHA256 哈希，token 用 HS256 JWT
- 统一响应格式：`{ data }` / `{ error: { code, message } }`
- 零第三方依赖，同一份代码可部署到 Cloudflare Pages Functions

## 五、目录结构

```
期末大作业/
├─ start.js                # 一键启动三个服务
├─ README.md
├─ front_end/              # 手机端前台
│  ├─ src/pages/           # Home / CreatePost / PostDetail
│  ├─ src/components/      # PostCard / ImageUploader / CommentComposer …
│  ├─ src/hooks/           # usePosts / useComments / useInfiniteScroll
│  ├─ src/lib/             # supabaseClient.ts
│  └─ tools/               # 演示数据灌入 / 清理 / 静态服务 / 截图
├─ back_end/               # PC 端后台
│  ├─ src/pages/           # Login / Dashboard / PostsManage / CommentsManage / ReportsManage
│  ├─ src/components/      # AdminLayout / RequireAuth / StatCard
│  ├─ src/hooks/           # useAuth
│  └─ tools/               # 静态服务 / 截图
├─ back_end_api/           # 后端接口层
│  ├─ src/routes/          # admin.js / public.js
│  ├─ src/store.js         # 数据访问层
│  ├─ src/handler.js       # Request → Response
│  ├─ supabase/            # 建表 / RLS / Storage 脚本
│  └─ tools/smoke.mjs      # 端到端自检
├─ deploy/                 # Cloudflare 部署配置（下一阶段）
└─ docs/
```

## 六、自检与验收

```bash
# 接口层端到端自检（23 项：鉴权 / 越权 / 看板 / 分页 / 级联删除 / 异常）
cd back_end_api && npm run check

# 两端类型检查与构建
cd front_end && npm run build
cd back_end  && npm run build
```

已验证记录：

| 项 | 结果 |
|---|---|
| `front_end` tsc --noEmit / vite build | exit 0 / 成功 |
| `back_end` tsc --noEmit / vite build | exit 0 / 成功 |
| 接口层自检 | **23 / 23 通过，0 失败** |
| 看板接口耗时 | 4.8s → **1.5s**（趋势图改为内存聚合） |
| 无头 Edge 截图 | 前台 4 张 + 后台 5 张，逐页人工核对 |

## 七、演示数据

库里现在有 29 条演示帖子、22 条评论、4 条演示举报（3 条待处理 + 1 条已处理）。
另有少量访客真实发的帖子，会和演示数据一起保留。

```bash
# 灌入 / 重建演示数据（帖子 + 评论 + 举报一条命令搞定）
cd front_end && node tools/seed-demo.mjs

# 清空演示数据（按 demo-ids.json 里记录的 ID 精确删除，只删演示数据）
cd front_end && node tools/clear-demo.mjs
```

> 演示数据全部来自 `front_end/tools/demo-content.mjs` 这一份数据源，
> `seed-demo.mjs` 按内容精确匹配做幂等全量同步（删 → 写帖 → 挂评论 → 挂举报），
> 可以反复执行，结果始终一致，且**不会误删访客发的真实帖子**。

## 八、下一步

1. 执行上面两份待办的 SQL（`02_reports_status.sql`、`storage-bucket.sql`）
2. 部署到 Cloudflare，拿到可访问的域名 —— 这是结课作业评分的关键
3. 打包源码（前台 + 后台 + 接口层三个目录齐全）
4. 写域名说明文档（txt / pdf，不能是 doc）
