# 模板扩展接口

模板（预设模板包）就是 `templates/<name>/` 下的一个目录。站点本身没有类型，`[[sites]].template` 只是指定创建站点时选用哪份预设。

每个模板自带页面，默认是**简洁通用**的站点界面，不包含任何个人站点的定制内容：

- `blank`：空白站点，仅一个静态页面（`site/index.html` + `site/assets/template-blank.css`），不套用任何预设功能
- `blog`：简洁博客（文章列表 + 文章详情，读取 `/api/posts` 与 `/api/post/:slug`）
- `nav`：简洁导航（分组书签 + 搜索过滤，读取 `/index/all`）
- `forum`：社区论坛（分类版块 + 话题 feed + 帖子详情 + 注册登录 / 发帖 / 回复 / 编辑 / 版主管理，数据存放在站点 `forum.db`，支持 Flarum 公开数据导入）

模板不是必选项：初始化向导留空 / 不选模板、`site new` 不指定 `--template` 时都落到 `blank` 空白站点。

## 目录结构

```
templates/<name>/
├── template.toml     # 模板元信息（见下）
├── site/             # 可选：模板自带的静态页面（index.html + assets/）
└── content/          # 可选：初始化 / site new 时复制为站点内容目录的初始骨架
```

`site/` 内的 `index.html` 会作为该模板站点的根页面，`assets/` 下的文件通过 `/assets/<file>` 提供。
引擎会向 `index.html` 注入 `<title>` 与 `/site-boot.js`（`window.__SITE__` 站点信息）。

## template.toml 字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `name` | 建议 | 模板标识，通常与目录名一致 |
| `display_name` | 否 | 人类可读名称，初始化向导与 `site new` 中展示 |
| `description` | 否 | 模板说明 |
| `spa_dir` | 否 | 覆盖模板自带页面，改为使用指定前端构建目录（含 `index.html` 与 `assets/`） |

`name` 只允许单层目录名（字母、数字、`-`、`_`，最长 64 字符），引擎会拒绝含路径分隔符或 `..` 的非法模板名。

## 新增一个模板

1. 新建 `templates/<name>/template.toml`（可参考 `templates/blog`、`templates/nav`）。
2. 在 `templates/<name>/site/` 放模板页面：`index.html` + `assets/*.css|js`。页面应通过 `/site-boot.js` 注入的 `window.__SITE__` 读取站点标题/描述。
3. 在 `templates/<name>/content/` 放入初始内容骨架。
4. 用命令确认引擎已发现该模板并创建站点：

```bash
molecule-engine --config config.toml site templates
molecule-engine --config config.toml site new demo --domain demo.example.com --template <name>
```

首次部署启动后访问根路径会先进入初始化向导，可按需选择模板；不选模板即创建空白站点。

## 运行时行为

- 页面入口：`GET /`、任意 SPA 路径回退时读取站点页面：
  1. 站点显式配置了 `spa_dir` → 使用该前端构建目录（例如完整内置前端写 `spa_dir = "frontend/dist"`）
  2. 否则若 `templates/<template>/site/index.html` 存在 → 使用模板自带简单页面
  3. 否则回退全局 `frontend/dist`
  页面会注入 `<title>` 与 `<script src="/site-boot.js"></script>`（`window.__SITE__` 含 `template` / `id` / `title` 等）。
- 静态资源：`GET /assets/*` 依次查站点 `spa_dir/assets`（或模板 `site/assets`）、再回退全局 `frontend/dist/assets`；路径经 `safe_join` 规范化，禁止 `..` 穿越。
- `/admin` 与 `/login` 后台入口始终使用全局管理前端 `frontend/dist`，不受站点模板影响。
- 站点数据（内容、媒体、相册、评论、日记、收藏、统计、论坛）按站点 id 隔离：默认站点用 `data/`，其余站点用 `data/sites/<id>/`。论坛数据保存在站点目录的 `forum.db`（SQLite）。
- 第三方模板包可直接把目录放进 `templates/`，无需修改引擎代码。

## 论坛模板（forum）

`forum` 模板是可写社区论坛前端，依赖引擎内置的账号体系与 `/api/forum/*` 接口：

| 接口 | 说明 |
| --- | --- |
| `GET /api/forum/me` | 当前登录态、论坛身份、个人话题/回复数（会补发可读的 `csrf_token` Cookie） |
| `POST /api/auth/register` | 开放注册（受 `[register] enabled` 控制，需要 `X-CSRF-Token`；注册成功自动登录） |
| `POST /api/auth/login` / `POST /api/auth/logout` | 登录 / 退出（沿用引擎会话 Cookie 与 CSRF Cookie） |
| `GET /api/forum/overview` | 站点信息、统计、版块树、常逛标签、热门帖子 |
| `GET /api/forum/tags` | 版块/标签树 |
| `GET /api/forum/discussions?tag=&sort=latest\|newest\|hot&q=&page=&limit=` | 话题列表（支持标签子树过滤、搜索、分页） |
| `POST /api/forum/discussions` | 发布话题（标题 + Markdown 正文 + 1–5 个叶子版块标签） |
| `GET /api/forum/discussions/:id` | 话题详情与楼层列表 |
| `PATCH /api/forum/discussions/:id` | 作者或版主修改标题 / 版块 |
| `DELETE /api/forum/discussions/:id` | 作者或版主软删除话题（连同楼层一并隐藏） |
| `POST /api/forum/discussions/:id/replies` | 回复话题（锁定话题仅版主可回复） |
| `PATCH /api/forum/discussions/:id/moderation` | 管理员/编辑置顶、锁定、最佳答案标记 |
| `PATCH /api/forum/posts/:id` | 作者或版主编辑帖子（保存 Markdown 原文用于再次编辑） |
| `DELETE /api/forum/posts/:id` | 作者或版主软删除回复（首楼需删除整个话题） |
| `POST /api/forum/discussions/:id/vote` | 主题点赞 / 取消点赞（toggle，防重复），返回 `{voted, votes}` |
| `POST /api/forum/posts/:id/vote` | 楼层点赞 / 取消点赞（toggle，防重复），返回 `{voted, votes}` |
| `GET /api/forum/notifications?limit=` | 当前用户的通知列表与未读数 |
| `POST /api/forum/notifications/:id/read` | 标记单条通知已读 |
| `POST /api/forum/notifications/read-all` | 全部标为已读 |
| `POST /api/forum/reports` | 举报话题或楼层（`target_type`: `discussion` / `post`；同目标未处理时重复举报返回 409） |
| `GET /api/forum/reports` | 版主查看待处理举报队列（管理员/编辑） |
| `POST /api/forum/reports/:id/resolve` | 版主处理举报：`action=resolved\|dismissed`，`delete_target=true` 时软删除目标并合并处理同目标举报 |

写接口均要求同源会话 Cookie 与 `X-CSRF-Token` 请求头（双提交校验）；论坛账号复用引擎 `users.json` 账号（新注册为 Argon2 密码哈希，新注册为 `subscriber` 角色；Flarum 迁移账号保留原 bcrypt 哈希，首次登录成功后静默升级为 Argon2），再通过 `forum_users.auth_user_id` 关联到独立论坛身份。**不会按用户名认领导入的历史作者**，避免新注册用户冒用 Flarum 原作者身份；历史作者只能通过 CLI 全量用户迁移或管理员显式 `claim-flarum-author` 认领。

P2 互动说明：点赞状态按引擎账号记录，详情接口会按当前登录者回填主题与楼层的 `voted`；通知只发给已绑定引擎账号的论坛用户，发帖/回复解析正文中的 `@用户名` 或 `@昵称` 写入提及通知，回复话题时另通知话题作者（已被 @ 不重复通知，编辑不发新通知）；举报队列在被举报内容删除后自动结案，首楼被删则整帖隐藏。

数据通过 CLI 从 Flarum 公开 JSON:API 导入（不修改原 Flarum 站点，不依赖其数据库）：

```bash
molecule-engine --config config.toml forum import-flarum --url https://bbs.example.com --site <站点id>
```

导入会写入 `data/forum.db`（命名站点为 `data/sites/<id>/forum.db`），标签颜色/描述、作者展示名/头像/等级、主题置顶/锁定/最佳答案标记会被保留；导入时会剥离 `<script>`、`on*` 事件属性与 `javascript:` 链接。**注意**：`import-flarum` 会整表替换 `forum.db`，会清掉导入后新产生的本地发帖与本地注册但未发言的论坛身份；已通过 `auth_user_id` 认领的作者绑定会按原 Flarum 用户 id 自动保留，但正式切到可写模式后仍不建议对生产库反复执行快照替换。

### Flarum 全量用户迁移与作者认领

公开 API 只有作者资料，不含邮箱和密码哈希。要迁移完整账号并让老用户用原密码登录、自动认领历史帖子，在原站 `forum import-flarum` 之后执行（**先停引擎进程**，否则运行中进程持有的 `users.json` 内存副本会覆盖导入结果）：

```bash
# 方式一：直接只读连接原站 MySQL（连接串放环境变量，避免密码进 shell 历史）
export FLARUM_DATABASE_URL='mysql://user:pass@127.0.0.1:3306/flarum'
molecule-engine --config config.toml forum import-flarum-users --site <站点id>

# 方式二：从离线 JSON 导入（数组或 {"users":[...]}，字段：id/username/email/password/display_name/avatar_url/bio/joined_at）
molecule-engine --config config.toml forum import-flarum-users --site <站点id> --json-file flarum-users.json

# 可选：Flarum 表带前缀时（如 flarum_users）
molecule-engine --config config.toml forum import-flarum-users --site <站点id> --table-prefix flarum_

# 仅认领历史作者（不迁移原密码，或原用户表已不可用时）
molecule-engine --config config.toml forum claim-flarum-author --site <站点id> --flarum-user <Flarum用户id> --account <引擎用户名或邮箱>
```

导入规则：

- 引擎账号 id 为 `flarum-<原用户id>`，保留原 bcrypt 密码哈希，老用户直接用原邮箱/用户名和原密码登录，登录成功后自动升级为 Argon2；
- 重复执行幂等：同 id 更新资料；同邮箱并入已有引擎账号（保留现有密码与角色，不覆盖）；
- 用户名被其他邮箱占用时跳过并列出用户名，需管理员人工处理；
- 作者认领优先绑定 `forum_users.id = 原用户id` 的历史作者行，保留原帖/楼层归属与原用户 id；如果该引擎账号此前已在新论坛发过言，会把新论坛身份的内容并回历史作者行并删除重复行，后续刷新公开快照时绑定仍会按原 id 自动恢复；已被其他账号认领的作者返回冲突，不会抢号；
- 原站没有公开发言、因此不在 `forum_users` 的用户，也会按原 id 建一条论坛身份并绑定，登录后直接可用。

### 个人资料、头像与密码（P2-3）

| 接口 | 说明 |
| --- | --- |
| `POST /api/forum/me/profile` | 登录用户保存昵称（1–32 字）、个人简介（≤200 字）、头像链接（`http(s)://` 或站内 `/forum-avatars/…`；留空恢复首字母头像），同步到引擎账号和已绑定的论坛身份 |
| `POST /api/forum/me/avatar` | 登录用户上传头像（`multipart/form-data`，字段 `file`，JPG/PNG/WebP/GIF，≤2MB）；服务端校验后居中裁剪为 256×256 PNG，存放在站点数据目录 `forum-avatars/<账号id>.png`，返回带版本参数的站内地址 |
| `POST /api/forum/me/password` | 登录用户校验当前密码后修改密码（新密码 8–128 位） |
| `GET /forum-avatars/{path}` | 读取站点头像文件（只读、防目录穿越、`nosniff`、长缓存；文件名带 `?v=` 版本参数，更新后立即生效） |

前端入口：顶部登录用户名 / 移动端用户名 / 用户卡「个人资料」按钮打开资料弹窗；可上传头像、修改昵称与简介、进入「修改密码」。旧版默认头像仍按昵称首字母生成，已迁移的 Flarum 头像 URL 继续可用。

#### 原站定制扩展取舍

- **已由内置能力覆盖**：点赞投票、举报与版主队列、`@` 提醒与通知（P2-1）；帖子/用户等级字段只读保留展示，不再新增积分、猫猫币、经验任务、商城、装扮等交易或成长系统（依赖原站定制插件的数据与规则，不在通用论坛模板内复刻）。
- **本轮采纳**：个人资料编辑、头像上传、登录态修改密码（上面接口）。
- **不纳入本引擎**：第三方 OAuth 登录、PowCaptcha（引擎已有 CSRF 双提交、限流、登录失败锁定与 Bot 防护）；邮件验证码/找回密码暂不接入注册流程（`src/email.rs` 的 SMTP 发信与 `PasswordResetStore` 保留为后续可选项，迁移原站邮件配置与模板前不改变现有注册登录行为）。