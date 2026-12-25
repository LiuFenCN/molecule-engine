# 模板扩展接口

模板（预设模板包）就是 `templates/<name>/` 下的一个目录。站点本身没有类型，`[[sites]].template` 只是指定创建站点时选用哪份预设。

每个模板自带页面，默认是**简洁通用**的站点界面，不包含任何个人站点的定制内容：

- `blank`：空白站点，仅一个静态页面（`site/index.html` + `site/assets/template-blank.css`），不套用任何预设功能
- `blog`：简洁博客（文章列表 + 文章详情，读取 `/api/posts` 与 `/api/post/:slug`）
- `nav`：简洁导航（分组书签 + 搜索过滤，读取 `/index/all`）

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
- 站点数据（内容、媒体、相册、评论、日记、收藏、统计）按站点 id 隔离：默认站点用 `data/`，其余站点用 `data/sites/<id>/`。
- 第三方模板包可直接把目录放进 `templates/`，无需修改引擎代码。