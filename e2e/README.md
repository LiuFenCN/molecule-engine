# 分子引擎 Playwright 回归脚本

这些脚本通过真实浏览器（默认 Windows 上的 Edge / Chromium 内核）走 UI 路径，验证后台管理、首次部署导入、重启与论坛运营等关键流程。所有脚本均由环境变量驱动，不依赖固定机器路径（`e2e/lib.cjs` 会自动寻找 `playwright-core`，并允许通过 `E2E_PLAYWRIGHT` 指定）。

## 公共环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `E2E_BASE` | `http://127.0.0.1:3011` | 被测已初始化实例地址 |
| `E2E_USER` | `liuliu` | 管理员用户名 |
| `E2E_PASS` | `TestPass123!` | 管理员密码 |
| `E2E_OUT` | `<repo>/test-results/e2e` | 截图 / 下载文件输出目录 |
| `E2E_BROWSER` | `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe` | 浏览器可执行文件 |
| `E2E_PLAYWRIGHT` | 自动查找 `playwright-core` | `playwright-core` 模块路径 |
| `E2E_HEADLESS` | 默认 headless | 设为 `0` 显示浏览器窗口 |
| `E2E_UA` | 桌面 Edge UA | 必须是常规桌面浏览器 UA，否则服务端 BotDetector 会返回 403 |

> 脚本依赖**非 Headless 的桌面浏览器 UA**；`lib.cjs` 已默认设置，不要改成 headless UA 字符串。

## 脚本说明

| 脚本 | 前置条件 | 验证内容 |
| --- | --- | --- |
| `node e2e/restart-ui.cjs` | 实例已初始化 | 后台「备份 → 重启引擎」触发真正重启，`boot_id` 变化且服务恢复 |
| `node e2e/admin-site-migration.cjs` | 实例已初始化；当前管理站点可导出 | 整实例快照导出/预览/覆盖勾选；单站点包导出、预览、站点 ID 冲突提示、改 ID/域名后导入、`立即重启引擎` 并确认站点列表出现新站点。可用 `E2E_SITE_ID` / `E2E_SITE_DOMAIN` / `E2E_ARCHIVE` 指定目标与现成归档 |
| `node e2e/admin-backup-snapshots.cjs` | 实例已初始化 | 备份页「自动整实例快照」调度/保留信息、立即创建、列表、下载、删除；设置页展示保留策略字段 |
| `node e2e/admin-forum-ops.cjs` | 实例已初始化，且当前管理站点为 `forum` 模板 | 论坛运营页 6 个 tab；任务新建/编辑/删除；商品新建/下架/上架/删除；装扮新建/删除；商城设置保存与恢复；评价管理切换 |
| `node e2e/setup-import.cjs`（`E2E_BASE=http://127.0.0.1:3014 E2E_ARCHIVE=/path/to/archive.zip`） | 指向未初始化（`setup_completed=false`）实例；`E2E_ARCHIVE` 必填 | `/setup` 选包自动预览、站点/冲突/可导入展示、导入成功结果页、`立即重启引擎` 后落到站点首页。可用 `E2E_EXPECT_KIND=instance\|site` 断言归档类型 |
| `node e2e/admin-instance-restore.cjs`（`E2E_BASE=http://127.0.0.1:3014 E2E_ARCHIVE=/path/to/instance-export.zip`） | 实例已初始化；`E2E_ARCHIVE` 必填，指向整实例快照 | 后台「备份」上传整实例快照 → 预览站点/冲突/警告 → 勾选覆盖当前实例 → 恢复并自动重启（`boot_id` 变化、端口保持、站点数与快照一致、论坛运营接口恢复）。脚本仅应在可被覆盖的测试实例上运行 |

## 运行示例

```powershell
# 1) 启动一个本地测试实例（示例：D:\bt\e2e\dest，端口 3011）
#    二进制路径为仓库构建产物 target\debug\molecule-engine.exe（或 release），工作目录为实例目录
cd D:\bt\e2e\dest
F:\work\web\blogyinqin\target\debug\molecule-engine.exe --config config.toml serve

# 2) 另一个终端运行回归
$env:E2E_BASE = 'http://127.0.0.1:3011'
node e2e/admin-forum-ops.cjs
node e2e/admin-backup-snapshots.cjs
node e2e/admin-site-migration.cjs
node e2e/restart-ui.cjs
```

首次部署导入需要一个尚未初始化的实例（`config.toml` 中 `setup_completed = false`），重启测试会改变该实例状态，建议每次用独立临时目录启动新实例。`admin-site-migration.cjs` 会向实例追加一个测试站点（默认 `e2ecopy<时间戳>`），只应在测试实例上运行。