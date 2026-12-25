# 分子引擎

**一个引擎，创建并管理多个网站。**

分子引擎（Molecule Engine，包名 `molecule-engine`，v0.8.0）是用 Rust 编写的多站点发布引擎：单个进程按域名（Host）把请求分发到不同站点，每个站点拥有独立的内容、数据与前端模板，互不干扰。

## 理念

- **站点就是站点。** 一个站点 = 域名 + 内容/数据 + 模板。导航、博客、论坛、商城没有本质区别，只是随引擎提供的预设模板不同；换模板不换引擎。
- **一个引擎，多个站点。** 一份 `config.toml` 的 `[[sites]]` 声明全部站点，请求按 Host 路由；站点数据按 id 隔离在 `data/sites/<id>/`，媒体、相册、评论、统计各自独立。
- **单二进制、纯 Rust 服务端。**

## 当前自带的预设模板

模板是 `templates/<name>/` 下的一份预设（`template.toml` + `site/` 简单页面 + `content/` 初始内容）；站点本身没有类型，`[[sites]].template` 只是选用哪份预设。模板不是必选项：不选模板即使用 `blank` 空白站点，只提供一个静态页面。

| 模板 | 状态 | 说明 |
| --- | --- | --- |
| `blank` | 可用 | 空白站点：只有一个静态页面，可后续再换模板 |
| `blog` | 可用 | 简洁博客：文章列表 + 文章详情（Markdown 正文），读取引擎内容接口 |
| `nav` | 可用 | 简洁导航：分组书签 + 搜索过滤，读取 `/index/all` |
| 论坛 / 商城等 | 规划中 | 作为新的模板目录扩展，不引入新的站点"类型"概念 |

模板页面位于 `templates/<name>/site/`（`index.html` + `assets/`），是通用简洁页面，不包含个人站点定制内容。站点页面选择顺序：`[[sites]].spa_dir`（显式指定前端构建）→ `templates/<template>/site`（模板页面）→ 全局 `frontend/dist`。想使用仓库内置的完整前端（含 3D 首页与完整导航）时，在站点配置 `spa_dir = "frontend/dist"` 即可。

新增模板只需在 `templates/<name>/` 放入 `template.toml`、`site/` 与 `content/`，无需改引擎代码；字段与运行时行为见 [`templates/README.md`](templates/README.md)。

## 目录结构

```
src/                Rust 服务端（axum）：路由、多站点、内容、评论、搜索、备份、安全中间件等
  server/mod.rs     服务装配（Server / AppState）与路由表
  server/spa.rs     页面壳与站点注入（index.html、/admin）
  server/guards.rs  后台鉴权、站点闸门、站点切换、安全响应头、CSRF
  server/nav.rs     导航模板接口（静态资源、首屏数据、热搜、天气、链接检测）
  server/media.rs   图标代理、图片代理与缩略图
  server/wallpaper.rs 壁纸中心（缩略图、亮度、动漫/高清/风景/视频源与图片池）
  server/content.rs 博客/内容只读接口（文章、聚合、搜索、相册、RSS、Sitemap、标签）
  server/auth_api.rs 登录、登出、验证码、CSRF、邮箱验证码
  server/interactions.rs 日记/收藏/评论/统计等写入与列表接口
  server/admin.rs   管理后台接口（文章、媒体、备份、用户、设置、定时任务等）
  server/setup.rs   首次部署初始化向导接口（站点与管理员创建）
frontend/           React SPA（Vite + TypeScript + Tailwind + zustand），构建到 frontend/dist（完整前端/后台）
public/navcathi/    完整前端导航页使用的静态资源与微应用
public/setup/       首次部署初始化向导页面（/setup-assets/）
templates/          预设模板：blank/、blog/、nav/（template.toml + site/ 简单页面 + content/ 初始内容）
themes/             早期主题脚手架（如 themes/suya）
content/            站点内容（Markdown）
data/               运行时数据：用户、评论、统计、上传、备份等（含隐私，已 gitignore）
config.example.toml 配置模板
.env.example        凭据模板
```

## 快速开始（从源码）

环境：Rust 1.85+（edition 2024）、Node 18+。

```bash
# 1. 构建前端
cd frontend
npm ci
npm run build
cd ..

# 2. 构建服务端
cargo build --release

# 3. 准备配置
cp config.example.toml config.toml

# 4. 启动
./target/release/molecule-engine --config config.toml serve
```

默认监听 `127.0.0.1:3002`（以 `config.toml` 的 `[server]` 为准）。示例配置带 `setup_completed = false`，首次启动后浏览器访问根路径会先进入**初始化向导**：填写站点标题/描述/域名并创建管理员账号；模板可选，默认空白站点，也可选简单博客 / 简单导航；提交后配置会写入 `config.toml`（`setup_completed = true` + `[[sites]]`）并提示重启，重启后即可看到站点，`/admin` 进入管理后台。也可以在 `.env` 中设置 `ADMIN_BOOTSTRAP_USERNAME` / `ADMIN_BOOTSTRAP_PASSWORD` / `ADMIN_BOOTSTRAP_EMAIL` 引导管理员（适用于非交互部署）。忘记口令可在服务器上执行：

```bash
ADMIN_BOOTSTRAP_PASSWORD='新口令' molecule-engine admin reset --username <用户名> --email <邮箱>
```

### 命令一览

```
molecule-engine [--config FILE] <build|dev|serve|new|init|site|theme|plugin|admin>
```

- `serve` / `dev`：启动 HTTP 服务（`--port`、`--host` 可临时覆盖配置）。
- `site list`：列出配置里的全部站点（id / 域名 / 模板 / 是否默认 / 标题）。
- `site templates`：列出 `templates/` 下可用的模板（含第三方放入的模板包）及其 `spa_dir` 与说明。
- `site new <id> --domain <域名> [--template blank|blog|nav] [--title ...] [--default]`：在现有 `config.toml` 中追加 `[[sites]]`（保留注释），自动创建 `content-<id>/` 并复制模板内容骨架，非默认站点同时建好 `data/sites/<id>/`；不指定 `--template` 时默认创建空白站点。例：
  ```bash
  molecule-engine --config config.toml site new nav2 --domain nav2.example.com --template nav --title "我的导航"
  ```
- `build [--watch]`：早期静态站点构建路径，当前线上站点由 SPA + API 驱动，此路径仍在整理中。
- `theme` / `plugin`：早期主题/插件脚手架命令，尚未接入现网站点，开源前会清理或补齐。

## 站点级管理

- **管理后台按站点切换**：从任一开放 `/admin` 的站点登录后，后台侧栏的「管理站点」下拉可切换到配置里的任意站点；切换后内容、媒体、相册、评论、日记、收藏、设置等接口全部按目标站点的目录读写（前端在 `/admin/*` 请求带 `X-Site-Id`，后端切换到目标站点）。选择记在当前浏览器，退出后保持。
- **每个站点可控制是否开放后台**：`[[sites]].admin_enabled = true | false`；不写时博客模板（`template = "blog"`）或默认站点开放，其余关闭（访问返回 404）。
- **站点数据隔离**：默认站点沿用全局 `data/`（兼容旧数据），其余站点在 `data/sites/<id>/`。
- **设置页按站点读写**：多站点模式下，「设置 → 站点设置」读取并写回当前管理站点在 `[[sites]]` 中的条目（标题/描述/地址/作者/语言/域名/模板/主题/内容目录/社交链接/是否开放后台），`smtp`、`server`、`comments` 等引擎级设置仍写全局表；修改配置文件后需重启服务生效。

## 多站点配置

```toml
[[sites]]
id = "blog"
domain = "blog.example.com"   # 按 Host 匹配，支持 *.example.com 通配
default = true                # Host 未命中时回退到该站点
title = "我的博客"
content_dir = "content"
theme = "suya"
template = "blog"             # 预设模板：blank / blog / nav（决定前端根路径落地页；blank 为空白静态页）
# admin_enabled = true        # 可选：不写则博客模板或默认站点开放 /admin
# spa_dir = "frontend/dist-blog"  # 可选：站点专属前端构建目录
```

删除 `[[sites]]` 时，引擎会从 `[site]` / `[build]` / `[theme]` 推导出单站点，保持向后兼容。

## 开源协议

本项目采用 **GNU Affero General Public License v3.0（AGPL-3.0-only）**，全文见 [`LICENSE`](LICENSE)，版权声明见 [`NOTICE`](NOTICE)。

注意许可证第 13 条（网络条款）：即使只是通过网络向用户提供本程序的交互服务，也必须向这些用户提供对应的完整源码。

## 第三方资源说明

- 资源核查记录见 [`docs/ASSETS_AUDIT.md`](docs/ASSETS_AUDIT.md)：个人收款码、个人导航书签数据与来源未确认的角色模型已取消跟踪并加入 `.gitignore`。
- 导航资源目录中的站点图标与搜索引擎图标用于对应链接的展示，相关商标与图标版权归各自权利人所有。
- 前端 npm 依赖的许可证以各包声明为准，可发布时通过 `license-checker` 生成第三方许可证清单。