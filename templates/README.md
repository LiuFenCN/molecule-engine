# 模板扩展接口

模板（预设模板包）就是 `templates/<name>/` 下的一个目录。站点本身没有类型，`[[sites]].template` 只是指定创建站点时选用哪份预设、以及前端凭 `window.__SITE__.template` 决定根路径落地页。

## 目录结构

```
templates/<name>/
├── template.toml     # 模板元信息（见下）
└── content/          # 可选：site new 时复制为站点内容目录的初始骨架
```

## template.toml 字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `name` | 建议 | 模板标识，通常与目录名一致 |
| `display_name` | 否 | 人类可读名称；`site new --title` 未指定时作为站点默认标题 |
| `description` | 否 | 模板说明；`site new` 时若未指定标题，也用于生成站点描述 |
| `spa_dir` | 否 | 该模板专属的前端构建目录（含 `index.html` 与 `assets/`）；不写则使用全局 `frontend/dist` |

`name` 只允许单层目录名（字母、数字、`-`、`_`，最长 64 字符），引擎会拒绝含路径分隔符或 `..` 的非法模板名。

## 新增一个模板

1. 新建 `templates/<name>/template.toml`（可参考 `templates/blog`、`templates/nav`）。
2. 在 `templates/<name>/content/` 放入初始内容骨架。
3. 如需独立前端界面，构建一份静态前端到例如 `frontend/dist-<name>/`，并在 `template.toml` 写 `spa_dir = "frontend/dist-<name>"`。
4. 用命令确认引擎已发现该模板并创建站点：

```bash
molecule-engine --config config.toml site templates
molecule-engine --config config.toml site new demo --domain demo.example.com --template <name>
```

## 运行时行为

- 页面入口：`GET /`、任意 SPA 路径回退时读取 `<站点 spa_dir 或 frontend/dist>/index.html`，注入 `window.__SITE__`（含 `template` / `id` / `title` 等）。
- 静态资源：`GET /assets/*` 优先从当前站点的 `spa_dir/assets/` 读取，未命中回退全局 `frontend/dist/assets/`；路径经 `safe_join` 规范化，禁止 `..` 穿越。
- 站点数据（内容、媒体、相册、评论、日记、收藏、统计）按站点 id 隔离：默认站点用 `data/`，其余站点用 `data/sites/<id>/`。
- 第三方模板包可直接把目录放进 `templates/`，无需修改引擎代码。