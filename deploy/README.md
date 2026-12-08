# 部署到 Cloudflare（待执行）

> 当前阶段：**先本地跑通，不部署**。本文件是部署阶段的施工单，等你要交作业时再照着做。

## 目标形态

```
Cloudflare Pages（前台）      → front_end/dist     → https://<name>.pages.dev
Cloudflare Pages（后台）      → back_end/dist      → https://<name>.pages.dev
Cloudflare Workers（接口层）  → back_end_api       → https://<name>.workers.dev
```

三个目录都部署完后，**后台的 `VITE_API_BASE` 指向 Workers 地址**。

---

## 一、接口层 → Cloudflare Workers

### 1.1 准备 Worker 入口

`back_end_api` 的 `src/handler.js` 导出的是 `createHandler(env)`，
Cloudflare Workers 需要一个 `fetch` 入口，追加一个文件 `src/worker.js`：

```js
import { createHandler } from './handler.js'

const handle = createHandler({})   // 配置从 Workers 的 vars / secrets 读取

export default {
  fetch: (request, env, ctx) => {
    // 每次请求都重建 handler，确保能读到最新的 env
    const handler = createHandler(env)
    return handler(request)
  },
}
```

### 1.2 wrangler 配置

新建 `wrangler.jsonc`：

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "campus-treehole-api",
  "main": "src/worker.js",
  "compatibility_date": "2024-11-01",
  "compatibility_flags": ["nodejs_compat"],
  "vars": {
    "SUPABASE_URL": "https://nhxgiyxxotcgrdpeiqrl.supabase.co",
    "PORT": "4100",
    "ALLOWED_ORIGINS": "*"
  }
}
```

### 1.3 密钥（不要写进代码）

```bash
npx wrangler secret put SUPABASE_KEY          # 生产环境建议用 service_role
npx wrangler secret put ADMIN_PASSWORD_HASH   # 后台「修改口令」功能生成
npx wrangler secret put JWT_SECRET            # 随机长字符串
```

### 1.4 部署

```bash
cd back_end_api
npx wrangler login      # 浏览器授权，需本人操作
npx wrangler deploy
```

部署完拿到 `https://campus-treehole-api.<你的子域>.workers.dev`，
**先自己 curl 一下 `/api/health` 确认返回 200**。

---

## 二、前台 / 后台 → Cloudflare Pages

### 2.1 前台

| 项 | 值 |
|---|---|
| 构建命令 | `npm run build` |
| 输出目录 | `dist` |
| 根目录 | `front_end` |

环境变量：`VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`

### 2.2 后台

| 项 | 值 |
|---|---|
| 构建命令 | `npm run build` |
| 输出目录 | `dist` |
| 根目录 | `back_end` |

环境变量：`VITE_API_BASE` = Workers 的线上地址

### 2.3 SPA 路由

前台有 `/post/:id`、后台有 `/posts` 这类前端路由，
Pages 需要把所有未匹配路径回退到 `index.html`，否则刷新 404。

后台项目根目录新建 `_redirects`：

```
/*  /index.html  200
```

---

## 三、验收清单

- [ ] `https://xxx.workers.dev/api/health` 返回 `{"data":{"ok":true,...}}`
- [ ] 前台域名能打开，列表能加载出帖子
- [ ] 后台域名能打开，能用口令登录
- [ ] 后台能删掉一条帖子，且前台刷新后该帖消失
- [ ] 前台发一条帖，后台「树洞管理」里能看到
- [ ] 三项都通过后，再写域名说明文档
