# 树洞 · 提交说明

匿名倾诉平台，包含**手机端前台**、**PC 端后台**、**后端接口层**三部分。

---

## 一、目录结构

```
树洞-源码包/
├─ front_end/            手机端前台（React 18 + TS + Vite + Tailwind + RRv6）
│  ├─ src/pages/         Home 广场 / CreatePost 发帖 / PostDetail 详情+评论
│  ├─ src/components/    PostCard / ImageUploader / CommentComposer / PageHeader …
│  ├─ src/hooks/         usePosts / useComments / useInfiniteScroll
│  ├─ src/lib/           supabaseClient.ts（Supabase 客户端，全局唯一实例）
│  ├─ src/types/         database.ts（数据库表类型，编译期字段校验）
│  └─ tools/             演示数据灌入 / 清理 / 静态服务 / 截图脚本
│
├─ back_end/             PC 端后台（React 18 + TS + Vite + Mantine 7 + RRv6）
│  ├─ src/pages/         Login 登录 / Dashboard 看板 / PostsManage / CommentsManage / ReportsManage
│  ├─ src/components/    AdminLayout（AppShell 布局）/ RequireAuth / StatCard
│  ├─ src/hooks/         useAuth（token 持久化）
│  └─ tools/             静态服务（带 /api 代理）/ 截图脚本
│
├─ back_end_api/         后端接口层（Node 零第三方依赖，可部署 Cloudflare Pages Functions）
│  ├─ functions/api/     [[path]].js —— Pages Functions 入口（编译后作为 _worker.js 运行）
│  ├─ src/handler.js     Request → Response 主处理器
│  ├─ src/store.js       数据访问层（所有 Supabase 读写收口在此）
│  ├─ src/routes/        admin.js（后台接口）/ public.js（健康检查）
│  ├─ src/auth.js        PBKDF2 口令哈希 + HS256 JWT
│  ├─ src/supabase.js    PostgREST 极简客户端
│  ├─ supabase/          建表 SQL + RLS + Storage 桶脚本
│  └─ tools/             自检脚本 / 部署脚本 / 密钥工具
│
├─ deploy/               Cloudflare 部署配置
├─ docs/
├─ start.js              一键启动三个服务
└─ README.md
```

---

## 二、本地运行

### 1. 装依赖

```bash
cd front_end
npm install
cd ../back_end
npm install
cd ../back_end_api
# 零依赖，无需 npm install
```

### 2. 配置环境变量

```bash
cd back_end_api
copy .env.example .env          # Windows
# cp .env.example .env          # macOS / Linux
```

填写 Supabase 地址与密钥、设置管理员口令与 JWT 密钥。

### 3. 启动

```bash
# 在项目根目录
node start.js
```

或分三个终端启动：

```bash
# 终端 1：接口层
cd back_end_api && npm run dev        # http://127.0.0.1:4100

# 终端 2：手机端前台
cd front_end && npm run dev            # http://127.0.0.1:8100

# 终端 3：PC 端后台
cd back_end && npm run dev             # http://127.0.0.1:5100
```

后台管理员口令**不写在仓库里**：本机明文保存在 `back_end_api/.admin-password.txt`（已 gitignore），
线上只存哈希 `ADMIN_PASSWORD_HASH`。拿到源码包的人**登不进后台**。

### 4. 自检

```bash
cd back_end_api && npm run check      # 端到端自检 23 项
cd front_end && npm run build         # 类型检查 + 生产构建
cd back_end  && npm run build
```

---

## 三、数据库脚本

全部在 `back_end_api/supabase/`，在 Supabase SQL Editor 中按顺序执行，**均为幂等脚本，可重复运行**：

| 顺序 | 文件 | 内容 |
|---|---|---|
| 1 | `schema.sql` | posts / comments / reports 建表 + RLS 策略 + 索引 |
| 2 | `02_reports_status.sql` | 给 reports 补 `status` / `handled_at` / `handled_by` 字段 |
| 3 | `storage-bucket.sql` | 创建 Storage 公开桶 `images`（图片上传用） |
| 4 | **`00_一次性执行_全量升级.sql`** | **全部分段合并版**：归属表 + 判定函数 + 收紧写权限 + 软删除与归属信任 + 审计日志表 |

> 📄 **`supabase/README-该跑哪个.txt`** 是一份速查说明：
> 全新部署跑第 4 行那一份；已经在用旧版本、只想补第 6 段，
> 就跑 `supabase/parts/6-软删除与归属信任.sql`（或等价的 `07_一次性执行_软删除升级.sql`）。
>
> **目标库的当前状态**：`parts/1~4` 已执行（2026-12-16），
> `parts/6` **还没执行**。
> **不执行也不会坏** —— 代码里每一处都带了降级兜底
> （列不存在就退回物理删除、函数不存在就退回直改正文），
> 但执行之后「软删除 / 7 天恢复 / 认领降权 / 后台审计日志」这四个能力才会打开。
>
> ⚠️ **建议按 `supabase/parts/` 里的分段逐个跑**：
> Supabase 的 SQL Editor 是把整段脚本当**一个事务**跑的，
> 任何一条语句出错，前面建好的东西会一起回滚，
> 看起来像「什么都没跑」，很难看出是哪一行出的问题。
> 分段跑则一段失败只影响这一段，每段末尾还有中文成功标志，
> 一眼就能知道跑到哪儿了。段与段的顺序是 1 → 2 → 3 → 4 → 6。
>
> 想「一次粘贴」的便利，用 `00_一次性执行_全量升级.sql` ——
> 它由 `tools/build-sql-parts.mjs` 从全部分段自动生成，不会走样。

表结构：

```sql
posts      (id uuid PK, content text, image_url text, created_at timestamptz)
comments   (id uuid PK, post_id uuid FK→posts, content text, created_at timestamptz)
reports    (id uuid PK, post_id uuid FK→posts, reason text, created_at timestamptz,
            status text, handled_at timestamptz, handled_by text)
post_owners(post_id uuid PK FK→posts, owner_id text)   -- 归属表：谁发的
```

---

## 四、功能清单

**手机端前台**（移动端优先，响应式）
- 树洞广场：卡片式瀑布流、按时间倒序、滚动到底自动加载下一页
- 发帖：500 字上限 + 实时字数统计 + 图片上传（Storage `images` 桶，≤5MB）
- 帖子详情：完整正文 + 配图 + 评论列表 + 底部固定评论输入框
- 举报：详情页底部「举报」入口，底部弹出面板选理由 + 选填补充说明（≤100 字）
  · 理由按「标签：补充说明」入库，与后台列表和种子数据同格式
  · 用 localStorage 记住已举报的帖子，避免同一条重复提交
  · 面板用 React portal 挂到 body，避开祖先 transform 对 fixed 定位的干扰
- **删除自己的树洞**：正文右上角「⋯」→ 编辑 / 删除（详情页底部也有删除入口）
  · 归属单独存 `post_owners` 表，`posts` 的读取是公开的，归属放那儿等于公开「谁发的」
  · 身份串由浏览器本地生成（`crypto.getRandomValues`），每次请求带 `x-owner-id` 头
  · 数据库比对一致才放行删除，换个身份串就删不掉别人的帖子
  · **软删除**：只是打一个「已删除」标记，帖子从广场消失但数据还在，7 天内可恢复
  · 认领来的归属**只能删、不能改正文**（数据库列级权限把 `content` 的 UPDATE 收走了）
- **我的树洞**：集中列出这台设备上发过的所有帖子，可逐条删除
  · 分成「在用」和「最近删除」两区，最近删除的能一键恢复（7 天保留期内）
- **找回之前发过的**：认不出来的老帖子也能找回来
  · 按内容找：输入还记得的关键词，在最近 7 / 14 天的树洞里搜（`ilike` 模糊匹配），勾选后批量认领
  · 按链接找：粘贴帖子详情页地址直接收进来
  · 认领有校验：一条帖子只能被认领一次，已经属于别人的认不动（数据库 `post_is_unclaimed` 兜底）
  · 本机还存一份完整发帖档案（id + 正文摘要 + 发布时间），数据库读不到时也能把内容显示出来
  · 数据库升级之前认领会先记在本机，升级后「我的树洞」会自动把它补登记上去
- **弹层无障碍**：四个弹层统一用 `Dialog` 组件
  · ESC 关闭、Tab 焦点在弹层内循环、关闭后焦点还给触发它的那个按钮
  · 弹层打开时背景内容对辅助技术隐藏（`inert`），读屏不会串到后面的内容
  · 弹层用 portal 挂到 body，避开祖先 `transform` 对 `position: fixed` 的干扰

**PC 端后台**
- 管理员登录：口令换取服务端签发的 JWT，token 存 localStorage
- 数据看板：树洞 / 评论 / 举报 / 待处理举报四项指标 + 近 7 天趋势图
  · **每 30 秒自动刷新**，页面切到后台暂停轮询、切回前台立刻补一次
  · 右上角显示「数据快照于 …，N 秒前刷新」，并提供「立即刷新」按钮
  · 自动刷新失败不清空看板，只提示警告
- 树洞管理：列表、关键词搜索、分页、删除（评论与举报随外键级联清除）
  · **「在用 / 已删除 / 全部」筛选**，已删除的能一键恢复
  · 删除弹窗区分「仅隐藏（可恢复）」与「彻底删除（不可恢复）」
- 评论管理：列表、搜索、分页、删除
- 举报处理：按状态筛选、标记已处理 / 驳回、举报成立时删除原帖
  · **默认只列「待处理」**：处理过的举报没再看头的价值，
    默认列「全部」的话它会一直挂在列表里，每次刷新都冒出来一遍
  · 处理完一条**立刻**从列表消失（乐观更新 + 静默刷新，不闪 loading）
  · 右上角「清除已处理」一键把已处理 / 已驳回的记录从库里清掉
  · 列表页均带「刷新」按钮与「最后刷新」时间戳
- **操作日志**：后台每一次写操作都留一条记录（谁、什么时候、动了哪条）
  · 站点是公开的，管理员口令一旦泄露，没有日志就完全查不出痕迹
  · 数据库层只给 `select` / `insert`，**记录本身不可改**

**后端接口层**
- 全部 `/api/admin/*` 强制校验 token，越权直接 401
- 口令 PBKDF2-SHA256 哈希，token HS256 JWT
- **限流**：内存令牌桶，登录 5 次/10 分钟、改口令 5 次/10 分钟、
  后台写 30 次/分、后台读 120 次/分、公开接口 300 次/分，超了返回 429
- **安全响应头**：`Content-Security-Policy`、`Strict-Transport-Security`、
  `X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`
- **CORS 白名单**：不在名单里的来源**不给** `access-control-allow-origin` 头
  （原来写的是 `allowOrigin || '*'`，配了白名单也等于没配 —— 这个 bug 已修）
- **审计**：后台所有写操作落库；写审计失败不影响主流程，只打服务端警告
- 统一响应格式：`{ data }` / `{ error: { code, message } }`
- 零第三方依赖，同一份代码可部署到 Cloudflare Pages Functions（也保留了 Workers 版配置）

---

## 五、架构说明

```
手机端前台 ──publishable key──▶  Supabase（RLS 保护，匿名可读可写）
                                      ▲
PC 端后台 ──Bearer JWT──▶ back_end_api ──┘（service_role / anon 密钥只在服务端）
```

- 前台直连 Supabase，公开读写由 RLS 规则约束
- 后台不直连数据库，所有操作经过接口层，密钥不进浏览器
- 接口层只依赖 Node 内置模块与 Web 标准 API，可原样部署到 Cloudflare Pages Functions
- **为什么不用 Workers**：Cloudflare Workers 的默认域名 `xxx.workers.dev`
  在中国大陆被 DNS 污染且 SNI 封禁，实测 TCP 443 直接超时；
  `pages.dev` 则畅通无阻，因此接口层改用 Pages Functions 部署
  （入口 `functions/api/[[path]].js`，编译产物作为 Pages 的 `_worker.js` 运行）

---

## 六、线上部署要点

1. 接口层 → Cloudflare Pages Functions：`SUPABASE_URL` / `SUPABASE_KEY` /
   `ADMIN_PASSWORD_HASH` / `JWT_SECRET` 配成环境变量（密钥用 `wrangler secret put`，
   注意 PowerShell 管道会追加 CRLF 损坏密钥，需用 Node `child_process` 精确写字节）
2. 前台 / 后台 → Cloudflare Pages，构建命令 `npm run build`，输出目录 `dist`
3. 后台的 `VITE_API_BASE` 填接口层线上地址 `https://campus-tree-hole-api.pages.dev`
4. 部署完**务必自己点开域名确认能访问**，再写进域名说明文档
5. 生产环境把 `SUPABASE_KEY` 换成 service_role，并收紧 RLS 的写策略
