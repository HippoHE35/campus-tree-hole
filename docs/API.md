# 接口文档

所有接口由 `back_end_api` 提供，基址 `http://127.0.0.1:4100`
（线上为接口层地址 `https://campus-tree-hole-api.pages.dev`）。

## 响应格式

```jsonc
// 成功
{ "data": { ... } }

// 失败
{ "error": { "code": "INVALID_CREDENTIALS", "message": "管理员口令不正确" } }
```

HTTP 状态码：`200` 成功、`400` 参数错误、`401` 未授权、`404` 资源不存在、`500` 服务端异常。

## 公开接口

### GET /api/health

健康检查，用于部署后验证 Worker 是否活着。

```json
{
  "data": {
    "ok": true,
    "service": "campus-treehole-api",
    "mode": "supabase",
    "time": "2026-12-08T08:00:00.000Z"
  }
}
```

## 后台接口（需鉴权）

除 `login` 外，所有 `/api/admin/*` 都要带：

```
Authorization: Bearer <token>
```

token 由登录接口签发，有效期默认 7 天。

### POST /api/admin/login

```json
// 请求
{ "password": "admin123456" }

// 响应
{ "data": { "token": "eyJhbGciOiJIUzI1NiIs...", "expiresAt": "2026-12-15T08:00:00.000Z" } }
```

失败返回 `401 INVALID_CREDENTIALS`。

### GET /api/admin/me

返回当前管理员身份，用于前端校验 token 是否还有效。

### POST /api/admin/password

```json
// 请求
{ "oldPassword": "admin123456", "newPassword": "新口令至少6位" }

// 响应（把返回值写进 ADMIN_PASSWORD_HASH 环境变量后重启）
{ "data": { "passwordHash": "pbkdf2$100000$xxx$yyy", "hint": "..." } }
```

### GET /api/admin/overview?days=7

```json
{
  "data": {
    "totals": { "posts": 10, "comments": 3, "reports": 3, "openReports": 3 },
    "trend": [{ "date": "12/1", "posts": 1, "comments": 0 }],
    "degraded": false,
    "generatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

`degraded` 为 `true` 表示 `reports` 表还没有 `status` 列（未执行 `02_reports_status.sql`），此时所有举报都会被视为「待处理」。

### GET /api/admin/posts?page=1&size=20&keyword=关键字

```json
{
  "data": {
    "items": [{
      "id": "uuid", "content": "正文", "imageUrl": null,
      "createdAt": "2026-12-03T12:12:53.030+00:00", "reportCount": 1
    }],
    "total": 10, "page": 1, "size": 20, "hasMore": false
  }
}
```

### DELETE /api/admin/posts/:id

删除树洞。`comments` 与 `reports` 依赖 `on delete cascade`，会一并删除。

### GET /api/admin/posts/:id/comments

返回某条树洞下的评论。

### GET /api/admin/comments?page=1&size=20&keyword=关键字

```json
{
  "data": {
    "items": [{
      "id": "uuid", "postId": "uuid", "content": "评论内容",
      "createdAt": "...", "postExcerpt": "所属帖子的前 40 字"
    }],
    "total": 3, "page": 1, "size": 20, "hasMore": false
  }
}
```

### DELETE /api/admin/comments/:id

### GET /api/admin/reports?page=1&size=20&status=all&keyword=关键字

`status` 可选 `all` / `open` / `handled` / `rejected`。

```json
{
  "data": {
    "items": [{
      "id": "uuid", "postId": "uuid", "reason": "垃圾广告：正文里夹带外部链接",
      "createdAt": "...", "status": "open", "handledAt": null,
      "postExcerpt": "被举报内容的摘要"
    }],
    "total": 3, "page": 1, "size": 20, "hasMore": false
  }
}
```

### PATCH /api/admin/reports/:id

```json
// 请求
{ "status": "handled", "removePost": true }

// 响应
{ "data": { "id": "uuid", "status": "handled", "handledAt": "...", ... } }
```

`removePost` 为 `true` 时会连带删除被举报的原帖。

### POST /api/admin/reports

```json
{ "post_id": "uuid", "reason": "手动补录的举报原因" }
```

## 前台直连 Supabase 的部分

前台不经过接口层，直接用 `@supabase/supabase-js` 调 PostgREST：

| 操作 | 请求 |
|---|---|
| 读列表 | `GET /rest/v1/posts?select=id,content,image_url,created_at&order=created_at.desc&limit=12&offset=0` |
| 读详情 | `GET /rest/v1/posts?select=*&id=eq.<uuid>` |
| 读评论 | `GET /rest/v1/comments?select=*&post_id=eq.<uuid>&order=created_at.asc` |
| 发帖 | `POST /rest/v1/posts` body `{ content, image_url }` |
| 评论 | `POST /rest/v1/comments` body `{ post_id, content }` |
| 上传图片 | `POST /storage/v1/object/images/<path>` |

权限由 RLS 控制（见 `back_end_api/supabase/schema.sql`）。
