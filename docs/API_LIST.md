# 分子引擎 API 契约（前后端单一真相来源）

> 所有 HTTP 路径必须在此登记。前端 `fetch` / `axios` 必须查这张表，禁止凭记忆写路径。
> 后端 `Router::route()` 添加新路由也必须同步更新本文档。

## 命名规则

- **API 前缀**：所有数据接口统一 `/api/...`
- **管理后台 API**：`/admin/.../`
- **公开静态/资产**：`/uploads/`、`/navcathi/`、`/index/`、`/searchEngine/`、`/gallery-uploads/`、`/gallery-img/`、`/collection-images/`、`/assets/`
- **fallback 行为**：任何未注册的 `/api/*` → `404 application/json {"success":false,"code":404,...}`（改进1）
- **备用写法**：尾斜杠不区分，`/api/tags/list` ≡ `/api/tags/list/`

## 公开 API (`/api/*`)

### 文章 / 内容

| Method | Path | Status | 说明 |
|---|---|---|---|
| GET | `/api/posts` | ✅ | 文章列表 |
| GET | `/api/post/{slug}` | ✅ | 文章详情 |
| GET | `/api/post/{slug}/stats` | ✅ | 文章统计（阅读量） |
| GET | `/api/post/{slug}/related` | ✅ | 相关文章 |
| GET | `/api/search` | ✅ | 全文搜索 |
| GET | `/api/tags/list` | ✅ | 标签列表（带/不带尾斜杠都行） |
| GET | `/api/about` | ✅ | 关于页面 |
| GET | `/api/config` | ✅ | 站点配置 |
| GET | `/api/posts/default` | ✅ | 默认文章 |

### 相册

| Method | Path | Status | 说明 |
|---|---|---|---|
| GET | `/api/gallery/albums` | ✅ | 相册列表 |
| GET | `/api/gallery/images` | ✅ | 相册图片（支持 album/offset/limit/sort） |

### 评论 / 互动

| Method | Path | Status | 说明 |
|---|---|---|---|
| GET | `/api/comments/list` | ✅ | 评论列表 |
| POST | `/api/comments/add` | ✅ | 提交评论 |
| GET | `/api/heatmap/site` | ✅ | 站点热力图 |
| GET | `/api/heatmap/github` | ✅ | GitHub 热力图 |
| GET/POST | `/api/heatmap/github-user*` | ✅ | 用户保存 GitHub 用户名 |

### 收藏 / 资源

| Method | Path | Status | 说明 |
|---|---|---|---|
| GET | `/api/movies` | ✅ | 影视列表 |
| GET | `/api/games` | ✅ | 游戏列表 |
| GET | `/api/projects` | ✅ | 项目列表 |
| GET | `/api/links` | ✅ | 链接列表 |
| GET | `/api/products` | ✅ | 商品列表 |
| GET | `/api/diary` | ✅ | 日记列表 |

### 模块 / 统计（改进5 - driver=none 优雅降级）

| Method | Path | Status | 说明 |
|---|---|---|---|
| GET | `/api/modules` | ✅ **新增** | 模块列表，从 ModuleStore 读，driver=none 也工作 |
| GET | `/api/stats` | ✅ **新增** | 站点统计：total_posts/views/comments/users |

### 壁纸 / 媒体代理

| Method | Path | Status | 说明 |
|---|---|---|---|
| GET | `/api/wallpaper-gallery` | ✅ | 必应壁纸 |
| GET | `/api/wallpaper-anime` | ✅ | 动漫壁纸 |
| GET | `/api/wallpaper-video` | ✅ | 视频壁纸 |
| GET | `/api/wallpaper-animated` | ✅ | CSS 动画壁纸 |
| GET | `/api/proxy-video` | ✅ | 视频代理 |
| GET | `/api/proxy-image` | ✅ | 图片代理 |
| GET | `/api/weather` | ✅ | 天气 |
| GET | `/api/hot-search` | ✅ | 实时热搜 |
| GET | `/api/favicon` | ✅ | favicon 代理 |

### 认证 / 验证码

| Method | Path | Status | 说明 |
|---|---|---|---|
| GET | `/api/auth/check` | ✅ | 鉴权状态 |
| POST | `/api/auth/login` | ✅ | 登录 |
| POST | `/api/auth/logout` | ✅ | 登出 |
| GET | `/api/captcha` | ✅ | 图形验证码 |
| GET | `/api/csrf-token` | ✅ | CSRF token |
| POST | `/api/send-email-code` | ✅ | 邮箱验证码 |

### 路径前缀路由（navcathi / upstream）

| Method | Path | 备注 |
|---|---|---|
| ANY | `/index/{*path}` | navcathi 数据 |
| ANY | `/searchEngine/{*path}` | 搜索引擎配置 |
| ANY | `/Api/{*path}` | navcathi 上游 |
| ANY | `/user/{*path}` | 用户 |
| ANY | `/apps.{*path}` | 应用 |
| ANY | `/weather.{*path}` | 天气 |
| ANY | `/topSearch.{*path}` | 热搜 |
| ANY | `/Wallpaper/{*path}` | 壁纸 |
| ANY | `/wallpaper/{*path}` | 壁纸（小写） |

### 特殊路径

| Method | Path | 说明 |
|---|---|---|
| GET | `/index/all` | 导航首页数据（前端 navStore.loadData 直接拉） |
| GET | `/rss.xml` | RSS |
| GET | `/sitemap.xml` | sitemap |

### 静态资产

| 前缀 | 由谁托管 | 前端代理路径 |
|---|---|---|
| `/navcathi/*` | 后端 `handle_navcathi_static`（读 `public/navcathi/`） | vite proxy `/navcathi` → 3001 |
| `/images/*` | 后端同上 | vite proxy 无（前端未直接请求） |
| `/static/*` | 后端同上 | vite proxy 无 |
| `/plugins/*` | 后端同上 | vite proxy 无 |
| `/uploads/*` | 后端 `ServeDir` | vite proxy `/uploads` → 3001 |
| `/assets/*` | 后端 `ServeDir frontend/dist/assets` | vite proxy 无 |
| `/gallery-uploads/*` | 后端 `handle_gallery_upload_image`（读 `data/gallery-uploads/`） | vite proxy `/gallery-uploads` → 3001 |
| `/gallery-img/*` | 后端 `handle_gallery_image`（读 `data/gallery-uploads/`，另一个 handler） | vite proxy `/gallery-img` → 3001 |
| `/collection-images/{id}/{filename}` | 后端 `handle_collection_image` | vite proxy `/collection-images` → 3001 |
| `/index/all` | `handle_index_all`（读 `public/navcathi/index/all.json`，修正 src 前缀） | vite proxy `/index` → 3002 |
| `/searchEngine/*` | 本地静态 `public/navcathi/searchEngine/` | vite proxy 无（走 `/navcathi/`） |
| `/gallery/{game}/` | 后端 `handle_gallery_game`（返回 404，给前端拼页面用） | 无 |

## 管理后台 API (`/admin/*`)

> 见 `src/server/mod.rs` 中 admin_router 段。全部需要鉴权。
> 前端 `frontend/src/AdminApp.tsx` 调用。
> 仅备忘：登录、CRUD 文章/链接/商品/评论/相册/标签、版本历史、统计导出、定时任务触发、SEO 推送、sitemap 重新生成。

## 404 行为（改进1）

- **`/api/*`** 未注册路径 → 404 `application/json`
- **`/admin/*`** 未注册路径 → fallback 到后台 SPA
- **其他路径** → fallback 到前台 SPA

## 添加新接口的 checklist

1. 后端：在 `src/server/mod.rs` 中 `Router::new().route(...)`
2. **同一步**：在 `docs/API_LIST.md` 登记
3. 前端：在 `frontend/src/lib/api.ts` 包装好函数
4. **如果前端要加请求**：先查 `docs/API_LIST.md`，别凭记忆
5. **任何"前端调了但 404"**：先 grep `docs/API_LIST.md`，再 grep `src/server/mod.rs`
