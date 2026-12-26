# 站点导出 / 导入

分子引擎支持把单个站点的配置、内容、运行数据打成一个可移植 zip，并在另一台新部署的引擎上通过首次初始化页面直接导入恢复。底层存储不同（Markdown / JSON / SQLite）不影响导出导入流程：引擎按站点目录打包，数据文件原样保留，SQLite 使用一致性快照。

## 导出旧实例的站点

### 方式一：管理后台（推荐）

1. 登录 `/admin`，进入左侧 **「备份」**（页面标题「备份与站点迁移」）；
2. 在「导出站点」里选择要导出的站点（后台切换了管理站点时默认是当前站点）；
3. 点击 **下载站点数据包**，浏览器会直接下载 `<站点id>-site-<时间>.zip`。

### 方式二：命令行

```bash
# 在旧引擎项目根目录执行；不带 --output 时生成 <id>-site-<时间>.zip
./molecule-engine --config config.toml site export forum -o forum-site.zip

# 不包含全局管理员账号（data/users.json）
./molecule-engine --config config.toml site export forum --no-users -o forum-site.zip
```

默认会包含：

- `molecule-site.json`：站点配置清单；
- `site/content/`：站点 `content_dir` 下的全部内容文件；
- `site/data/`：站点数据目录（非默认站点是 `data/sites/<id>/`，默认站点是 `data/` 下除 `cache`、`backups`、`sites`、`users.json` 之外的文件）；
- `site/public/navcathi/index/all.json`：导航站数据（仅导航模板）；
- `shared/users.json`：全局管理员账号（默认包含，含密码哈希，请妥善保管导出包）。

SQLite 数据库会通过 `VACUUM INTO` 生成一致快照后写入 zip，不会把运行中的 `-wal` / `-shm` 原样打包；`data/cache` 缓存不会进入备份包。

## 在新部署引擎上导入

1. 启动新部署的引擎，访问初始化页面（`/setup` 或根路径跳转后的首次初始化页面）；
2. 展开第 1 步的 **「已有导出的站点数据？直接导入恢复」**；
3. 选择导出包 `.zip`，点击 **导入并恢复站点**；
4. 若导出包不包含管理员账号，页面会要求补填一个管理员账号（用户名 / 邮箱 / 密码）；
5. 导入完成后点击结果页的 **立即重启引擎**，页面会等待引擎恢复并自动进入站点；原账号（或刚填写的管理员账号）可登录 `/admin`。

### 在已初始化的实例上追加站点

登录 `/admin` 进入 **「备份与站点迁移」**，在「导入站点」里上传导出包。若站点 ID 或域名与现有站点冲突，按页面提示填写新的 **站点 ID / 域名** 后重试。导入成功后页面会询问是否立即重启引擎；重启后生效。

> 首次部署恢复请使用 `/setup` 的导入入口或命令行 `site import`；后台导入用于已初始化实例追加站点，不会覆盖已有站点和全局管理员账号。

### 重启引擎

- 初始化/首次导入的结果页提供 **立即重启引擎**；
- 管理后台「备份与站点迁移」右上角提供 **重启引擎**（导入完成后也会询问是否立即重启）；
- 生产环境由 systemd / PM2 / 容器守护进程自动拉起；本地直接运行二进制时，引擎会拉起新的自身进程（不继承旧进程的监听套接字，并延迟绑定端口）后再退出，完成自重启。若进程被手动 kill 或没有守护策略，页面会在等待超时后提示手动重启。本地 Windows 重启失败时可在 `logs/engine-restart.log` 查看拉起记录。

也可以使用命令行：

```bash
./molecule-engine --config config.toml site import forum-site.zip
# 已初始化实例追加站点时必须指定新域名：
./molecule-engine --config config.toml site import blog-site.zip --id blog --domain blog.example.com
```

## 行为说明

- **首次部署**（`setup_completed = false`）：导入包恢复为默认站点，配置里的旧 `[[sites]]` 会被导入站点替换；内容恢复到包内记录的 `content_dir`，运行数据恢复到 `data/`，导航数据恢复到 `public/navcathi/index/all.json`；
- **已初始化实例**：导入为新的非默认站点，数据放到 `data/sites/<id>/`，内容目录使用 `content-<id>`，不会覆盖已有站点；导航站数据是全局共享文件，已初始化实例不能追加导航站点包（避免覆盖现有导航数据），请改用首次部署入口导入；
- **管理员账号**：仅首次部署且本地 `data/users.json` 为空时恢复 `shared/users.json`；已有用户时不会覆盖。包内没有账号时需在初始化页面补填或先通过 CLI 创建；
- **模板依赖**：导出包不包含引擎模板代码。目标引擎必须已安装对应模板（`templates/<template>/template.toml`），否则会给出明确错误；
- **限制**：单次上传上限 1GB；zip 内路径会做目录穿越与符号链接校验，只接受 `site/content/`、`site/data/`、导航数据和 `shared/users.json`。