<p align="center">
  <img src="docs/assets/molecule-logo.svg" width="88" alt="Molecule Engine">
</p>

<h1 align="center">Molecule Engine</h1>

<p align="center">
  <strong>一个引擎，创建并管理多个网站。</strong><br>
  Rust 后端 · 多站点 · 多模板 · 论坛 / 博客 / 导航站
</p>

<p align="center">
  <a href="https://github.com/LiuFenCN/molecule-engine/blob/master/LICENSE"><img alt="License" src="https://img.shields.io/badge/license-LiuFenCN%20NonCommercial%20Attribution%201.0-blue"></a>
  <img alt="Rust" src="https://img.shields.io/badge/Rust-1.85%2B-orange">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-embedded-green">
</p>

---

## 这是什么

**Molecule Engine（分子引擎）** 是一个面向多站点的建站引擎：同一套 Rust 服务启动后，按域名路由到不同站点，每个站点独立选择模板（`forum` / `blog` / `nav` 等）、独立皮肤、独立导航与公告、独立用户权限与内容。它不依赖 PHP / Nginx / MySQL 这类传统建站栈——**单个可执行文件 + 一个 SQLite 文件**即可跑起一个论坛或博客。

项目源自对旧站 `bbs.cathi.cn` 的复刻与重构：论坛模板已经覆盖主题、回复、楼层、置顶 / 精华、子版块、私信、举报、后台管理等核心能力；后续在同一内核上扩展博客模板与导航站模板。

## 核心理念

- **一个引擎管理多个站点**：站点由域名决定，同进程可服务任意数量的 `forum` / `blog` / `nav` 站点，共享一套用户与权限，站点之间内容隔离。
- **模板是数据，皮肤是配置**：模板声明自己的路由、页面、导航与后台管理范围；皮肤由站点后台配置，不重新编译。
- **后端只用 Rust**：HTTP 服务、模板渲染、BBcode / Markdown 解析、上传、认证、搜索都在 Rust 内完成；不引入 Go 或 PHP 运行时。
- **SQLite 内置**：单文件数据库，WAL 模式，发版无需外部数据库；适合个人站点、小社区、内网部署。
- **可渐进演进**：先跑通论坛，再扩展博客、导航；共享实体（用户、附件、权限、审核）沉淀在内核，避免每套系统各造一份。

## 能力一览

### 论坛模板（`forum`）

- 版块与子版块、主题列表分页、默认排序 / 每页条数 / 公告位均可后台配置
- 主题正文（BBcode + Markdown 兼容）、回复、楼层、引用、编辑、置顶、精华、锁定、删除
- 用户：注册（邮箱域名拦截）、登录、个人资料、头像、用户组与权限、封禁
- 消息：站内私信、提醒 / 通知、举报与审核队列
- 24 节气与节日装饰：日期驱动，无需人工干预
- 后台：按 `blog` / `forum` / `nav` 站点模板裁剪管理范围，重做壳层与表单样式
- 媒体嵌入：视频、音频、图片、外链卡片
- 搜索：主题 / 回复关键词检索

### 博客模板（`blog`）

- 文章、分类 / 标签、归档、RSS
- 独立站点皮肤与导航配置

### 导航站模板（`nav`）

- 分类导航链接、站点图标、点击统计
- 独立站点皮肤与导航配置

### 通用能力

- 站点管理：域名绑定、模板选择、站点设置、公告、导航、皮肤、节日 / 节气装饰
- 附件上传：图片、附件、缩略图与大小限制
- 邮件：SMTP 配置、注册验证、找回密码（可选）
- 认证：密码登录、会话、角色与权限（管理员 / 版主 / 普通用户）
- SEO：标题、描述、canonical、站点地图（按模板输出）

## 快速开始

### 环境

- Rust **1.85+**
- SQLite（内嵌，无需单独安装）
- 可选：SMTP 账号（仅邮件功能需要）

### 构建运行

```powershell
cargo build --release
.\target\release\molecule-engine.exe
```

默认读取当前目录的 `molecule.toml` / 环境变量；首次启动自动初始化 SQLite 数据库与默认站点。浏览器访问配置里的监听地址即可。

### 配置示例

```toml
[server]
bind = "0.0.0.0:8080"
public_base = "https://example.com"

[database]
path = "data/molecule.db"

[site.default]
domain = "example.com"
template = "forum"
title = "My Community"
```

> 具体配置项以仓库内示例配置与 `docs/` 为准。

## 项目结构

```text
src/
  main.rs          入口、配置加载、服务启动
  server/          HTTP 路由、中间件、按域名解析站点
  site/            站点、模板、皮肤、导航、公告、装饰
  auth/            注册、登录、会话、权限
  forum/           版块、主题、回复、楼层、置顶、精华、举报
  blog/            文章、分类、标签、归档
  nav/             导航分类与链接
  admin/           后台管理（按模板裁剪）
  render/          模板渲染、BBcode / Markdown
  upload/          附件与缩略图
  mail/            SMTP 与邮件模板
templates/         模板文件（forum / blog / nav）
static/            静态资源
migrations/        SQLite 迁移
```

## 部署

- 单个可执行文件 + SQLite 文件 + 配置即可部署；反向代理建议 Caddy / Nginx 负责 TLS 与静态缓存。
- 数据目录（数据库、上传文件、日志）与程序目录分离，升级只需替换可执行文件。
- 生产环境请修改默认管理员密码与会话密钥，限制后台入口访问。

## 文档

- [开源参考仓库跟踪](docs/open-source-tracking.md)
- [系统命名规范](docs/SYSTEM_NAMING.md)
- [部署与运维](docs/DEPLOY.md)

## 许可

本项目采用 **LiuFenCN NonCommercial Attribution License 1.0**（SPDX：`LicenseRef-LiuFenCN-NonCommercial-1.0`，基于 PolyForm Noncommercial 1.0.0 + Additional Attribution Terms）。

- **非商业免费**：个人学习、研究、非营利项目可免费使用；
- **必须署名**：分发副本以及产品界面 / 关于页必须展示仓库地址、作者与联系方式；
- **商业需授权**：商业用途须事先取得作者书面授权，详见 [COMMERCIAL.md](COMMERCIAL.md)；
- 完整条款见 [LICENSE](LICENSE)，中文导读见 [LICENSE.zh-CN.md](LICENSE.zh-CN.md)，版权声明见 [NOTICE](NOTICE)；
- 2026-12-30 之前发布的版本仍按原 AGPL-3.0 授权，详见 [LICENSE-CHANGE.md](LICENSE-CHANGE.md)；
- 第三方依赖保留各自许可证。

仓库：<https://github.com/LiuFenCN/molecule-engine> · 作者：LiuFenCN（六六） · 邮箱：792818521@qq.com

## 使用限制补充 / Use restrictions

- 不向 Anthropic, PBC 及其关联方、继承方，以及为其工作的员工、承包商、代理人，和为其利益运行的系统（包括 Claude、Claude Code 等）授予任何许可；详见 [LICENSE](LICENSE) 第 6 条。
- 不得用于宣扬、支持、美化、辩解或传播军国主义、日本军国主义、侵略战争、战争罪、反人类罪、恐怖主义等目的；详见 [LICENSE](LICENSE) 第 7 条。
- No license is granted to Anthropic, PBC and its affiliates, successors, agents, or systems (including Claude and Claude Code); see LICENSE Section 6. The Software may not be used for prohibited uses including militarism, Japanese militarism, wars of aggression, war crimes, crimes against humanity, or terrorism; see LICENSE Section 7.
