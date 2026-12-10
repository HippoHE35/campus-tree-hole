# 部署到 Cloudflare

> 详细施工步骤请看 **[部署指南.md](部署指南.md)**（9 步保姆级版，含故障排查）。
> 本文件只放一张总览图和「三件事分别在哪」的速查表。

---

## 目标形态（已全部上线）

```
① 接口层    → Cloudflare Pages Functions → https://campus-tree-hole-api.pages.dev
② 手机端前台 → Cloudflare Pages         → https://campus-tree-hole.pages.dev
③ PC端后台  → Cloudflare Pages         → https://campus-tree-hole-admin.pages.dev
```

| 部件 | 源码目录 | 部署方式 | 环境变量 |
|---|---|---|---|
| 接口层 | `back_end_api` | Cloudflare Pages Functions | `SUPABASE_URL`、`SUPABASE_KEY`、`JWT_SECRET`、`ADMIN_PASSWORD_HASH` |
| 手机端前台 | `front_end` | Cloudflare Pages（Root directory = `front_end`） | `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`、`NODE_VERSION` |
| PC端后台 | `back_end` | Cloudflare Pages（Root directory = `back_end`） | `VITE_API_BASE`、`NODE_VERSION` |

> 🔴 后台的 `VITE_API_BASE` 必须指向接口层地址（`https://campus-tree-hole-api.pages.dev`），末尾不带斜杠。

---

## ⚠️ 为什么接口层用 Pages Functions 而不是 Workers

Workers 的默认域名是 `xxx.workers.dev`，而这个域名在**中国大陆被 DNS 污染 + SNI 封禁**：

```
本地 DNS 把 xxx.workers.dev 解析到 74.86.228.110（垃圾 IP）
改用 8.8.8.8 查到的真实 IP 直连 → TCP 443 直接超时
```

Worker 部署得再成功，国内也打不开。同属 Cloudflare 的 `xxx.pages.dev` 则完全畅通，
所以接口层改用 Pages Functions，入口是 `back_end_api/functions/api/[[path]].js`
（把 Worker 的 `export default { fetch }` 换成 Pages 的 `export async function onRequest(context)`，
接口层业务代码一行没改）。

---

## 三条命令部署接口层

```bat
cd /d D:\大学\网页设计与制作\期末大作业\back_end_api
npx wrangler login --device
node tools/set-pages-secrets.mjs
node tools/deploy-pages.mjs
```

配套的校验脚本：

```bat
node tools/check-online-api.mjs     :: 接口层自检（健康/登录/看板/列表/鉴权）
node tools/check-closed-loop.mjs    :: 前后台闭环验收（前台发→后台删→前台没）
```

---

## 提交作业前对照

- [ ] `https://campus-tree-hole.pages.dev` 能打开，帖子列表有内容
- [ ] `https://campus-tree-hole-admin.pages.dev` 能打开，能用 `admin123456` 登录且看板有数据
- [ ] `https://campus-tree-hole-api.pages.dev/api/health` 返回 `{"data":{"ok":true,...}}`
- [ ] 域名说明文档是 **txt 或 pdf**（不是 Word），见 `docs/域名说明文档.txt`
- [ ] 源码压缩包里 **front_end / back_end / back_end_api 三个目录都在**
- [ ] 压缩包是 **zip / RAR**，不是裸文件夹
