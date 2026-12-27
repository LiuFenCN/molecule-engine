# 模板扩展接口

模板（预设模板包）就是 `templates/<name>/` 下的一个目录。站点本身没有类型，`[[sites]].template` 只是指定创建站点时选用哪份预设。

每个模板自带页面，默认是**简洁通用**的站点界面，不包含任何个人站点的定制内容：

- `blank`：空白站点，仅一个静态页面（`site/index.html` + `site/assets/template-blank.css`），不套用任何预设功能
- `blog`：简洁博客（文章列表 + 文章详情，读取 `/api/posts` 与 `/api/post/:slug`）
- `nav`：简洁导航（分组书签 + 搜索过滤，读取 `/index/all`）
- `forum`：社区论坛（分类版块 + 话题 feed + 帖子详情 + 注册登录 / 发帖 / 回复 / 编辑 / 版主管理，含点赞、通知、举报、资料头像，以及猫猫币任务、装扮、商城与投币，数据存放在站点 `forum.db`，支持 Flarum 公开数据与经济数据导入）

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
| `GET /api/forum/me` | 当前登录态、论坛身份（含已装备装扮 `equipped`）、个人话题/回复数与经济概览 `economy`（会补发可读的 `csrf_token` Cookie） |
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

公开 API 只有作者资料，不含邮箱和密码哈希。要迁移完整账号并让老用户用原密码登录、自动认领历史帖子，在原站 `forum import-flarum` 之后执行（**先停引擎进程**，否则运行中进程持有的 `users.json` 内存副本会覆盖导入结果）。账号统一写入全局 `data/users.json`（引擎服务端只读取这一个账号库），论坛身份绑定写入目标站点的 `forum.db`：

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

- 引擎账号 id 为 `flarum-<原用户id>`，保留原密码哈希（支持 bcrypt `$2y$` 与早期 WordPress/phpass `$P$`/`$H$`），老用户直接用原邮箱/用户名和原密码登录，登录成功后自动升级为 Argon2；
- 原站没有可用邮箱的历史账号（如 `QAQ`）仍会导入，邮箱填 `flarum-<原用户id>@flarum.invalid` 占位（`.invalid` 为保留域名，不可投递），凭用户名与原密码登录；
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

### 猫猫币经济、任务、装扮、商城与投币（P2-4）

| 接口 | 说明 |
| --- | --- |
| `GET /api/forum/me/economy` | 当前用户经验/等级/猫猫币、已拥有与已装备装扮 |
| `GET /api/forum/decorations` | 公开装扮目录（33 件：头像框 / 头环 / 名片图，含价格、稀有度、资源） |
| `POST /api/forum/decorations/buy` | 登录用户用猫猫币购买装扮（已拥有幂等返回 `already_owned`，余额不足 400） |
| `POST /api/forum/decorations/equip` | 登录用户按槽位 `type` 装备/卸下已拥有装扮（同件再次装备即卸下） |
| `GET /api/forum/quests` | 每日任务进度（签到/发帖/回复/点赞）与成长任务列表 |
| `POST /api/forum/quests/claim` | 领取每日任务奖励（`quest_key=checkin\|post\|reply\|like`，当日重复领取幂等） |
| `POST /api/forum/quests/achievements/:id/claim` | 领取已完成成长任务奖励（`post` / `register` 类） |
| `GET /api/forum/shop/products?cat=&q=` | 公开商品列表（含分类筛选、关键词/作者搜索、解析后的 `features` 与 `spec`，不返回 `file_link`） |
| `POST /api/forum/shop/orders` | 创建订单（登录用户绑定 `user_id`，游客凭 CSRF Cookie 可下单；服务端按商品现价计算 `total`，校验库存/限购，累加销量） |
| `GET /api/forum/shop/my-orders` | 当前用户自己的订单与明细（不含发货资源字段） |
| `POST /api/forum/shop/orders/:order_no/paid` | 标记订单已付款（仅 `pending` 可转 `paid`；游客凭订单号、登录用户仅本人或管理员） |
| `GET /api/forum/shop/admin/orders?status=` | 管理员/编辑查看全部订单与明细（含 `file_link` 与买家信息） |
| `POST /api/forum/shop/admin/orders/:order_no/ship` | 管理员/编辑填写发货内容 `ship_note` 标记已发货，并给买家写 `shop_shipped` 通知 |
| `POST /api/forum/shop/tip` | 登录用户给话题投币（`discussionId`、`amount` 仅 1/3/5；不能自投；同帖每日最多 3 次） |
| `GET /api/forum/shop/tips?ids=1,2` | 批量读取话题投币总额 `data` 与当前登录者今日已投次数 `mine` |
| `GET /api/forum/shop/ledger` | 当前用户最近 100 条猫猫币收支流水 |
| `GET /api/forum/shop/settings` | 公开商城说明 `notice` 与收款人显示名 `pay_name`（不返回二维码/支付密钥） |

规则与数据：

- 发帖、回复各自奖励 `+10 EXP / +5 猫猫币`；等级只升不降，阈值为 `exp_for_level(level) = 100 × k × (k+1) / 2`（`k = level - 1`，1 级为 0）；`exp_to_next` 为界面展示值（`max(1, level × 100)`）。
- 每日任务：签到 +10、发布讨论 +20、参与回复 +5、点赞互动 +3；成长任务 3 个（初次发帖、活跃发言、初来乍到）。成长任务按历史累计统计（发帖数 / 是否已注册），领取状态跨天保留，不会因为跨天清零后重复领取。
- 投币会从投币者扣除 `amount` 猫猫币，作者获得 `amount` 猫猫币并额外获得 `amount × 3` EXP；双方各写一条流水。帖子详情返回 `equipped` 装扮映射，前端用于渲染头像框（`avf-N`）、头环 emoji 与名片图。
- 商城订单号格式 `MH` + `yyMMdd` + 6 位大写十六进制；支持支付方式（支付宝/微信，仅记录选择）、联系方式、买家备注。当前不接真实支付宝支付/回调，流程为买家下单并标记已付款 → 管理员核对后填写发货内容（网盘链接/提取码）→ 买家在「我的订单」与通知中查看。
- 前端入口：顶部导航与用户卡新增「任务 /quests」「装扮 /dress」「商城 /shop」「我的订单 /orders」，管理员在商城或订单页进入「订单发货管理 /admin/orders」；话题详情页新增投币栏，头像与名片自动同步已装备装扮。

经济数据通过 CLI 从原站离线导出的 JSON 导入（**先停引擎进程**，并以目标站点数据目录为工作目录执行，避免相对路径 `data/forum.db` 落到其他目录）：

```bash
cd /path/to/site-data-dir
molecule-engine --config config.toml forum import-flarum-economy --site <站点id> --json-file flarum-economy.json
```

离线 JSON 键：`stats`、`quests`、`user_quests`、`daily_claims`、`decorations`、`user_decorations`、`user_equipped`、`tag_dress`、`products`、`orders`、`order_items`、`tips`、`coin_ledger`、`history`、`settings`。导入会整表替换经济与商城相关表，并同步 `forum_users.exp / level / catcoins`；MySQL 的时间格式会规范为 ISO 8601。商城封面随模板静态资源放在 `templates/forum/site/assets/shop-covers/`。

### 历史记录增量迁移（通知 / 经验流水 / 楼中楼 / 商城浏览历史）

已有线上数据后不要重跑 `import-flarum-economy`（会整表替换），改用增量导入：

```bash
php scripts/export-flarum-history.php /path/to/flarum/config.php /tmp/flarum-history.json
molecule-engine --config config.toml forum import-flarum-history --site <站点id> --json-file /tmp/flarum-history.json
```

`notifications` 会把旧 Flarum 通知类型映射为新站 `mention / reply / like / level_updated / quest_done`，并保留已读状态与时间；`exp_logs` 写入 `forum_exp_logs`；`reply_parents` 与 `shop_history` 分别写入 `forum_post_parents` / `forum_shop_history`。按主键 `INSERT OR REPLACE` 幂等，不删除任何现有数据；不存在的用户或跨话题楼层关系会被跳过。

#### 原站定制扩展取舍

- **已由内置能力覆盖**：点赞投票、举报与版主队列、`@` 提醒与通知（P2-1）；个人资料编辑、头像上传、登录态修改密码（P2-3）；猫猫币/经验/等级、每日与成长任务、装扮购买与装备、商城商品与订单、管理员发货、帖子投币（P2-4，上面接口）。
- **尚未纳入本轮核心**：原站商城周边插件（收藏/关注/学习/评价/内嵌投票/聊天表情）、早期已停用的 fcl 成就与 quest_info 等级系统、徽章体系；真实支付宝官方支付、真实收款二维码与支付回调（当前订单走人工核对与管理员发货）。
- **不纳入本引擎**：第三方 OAuth 登录、PowCaptcha（引擎已有 CSRF 双提交、限流、登录失败锁定与 Bot 防护）；邮件验证码/找回密码暂不接入注册流程（`src/email.rs` 的 SMTP 发信与 `PasswordResetStore` 保留为后续可选项，迁移原站邮件配置与模板前不改变现有注册登录行为）。