use clap::{Parser, Subcommand};
use std::path::PathBuf;
use tracing::{error, info};

use molecule_engine::{
    cache::{create_cache, CacheRef},
    config::Config,
    db::{create_database, DatabaseRef},
    plugin::{PluginLoader, PluginManager},
    server::Server,
    ssg::StaticSiteGenerator,
    theme::{ThemeLoader, ThemeManager},
    watcher::FileWatcher,
};

#[derive(Parser)]
#[command(name = "molecule-engine")]
#[command(about = "A high-performance website engine written in Rust")]
struct Cli {
    #[command(subcommand)]
    command: Commands,

    #[arg(short, long, value_name = "FILE", default_value = "config.toml")]
    config: PathBuf,
}

#[derive(Subcommand)]
enum Commands {
    /// Build the static site
    Build {
        #[arg(short, long)]
        watch: bool,
    },
    /// Start the development server with hot reload
    Dev {
        #[arg(long)]
        port: Option<u16>,

        #[arg(long)]
        host: Option<String>,
    },
    /// Start the production server
    Serve {
        #[arg(long)]
        port: Option<u16>,

        #[arg(long)]
        host: Option<String>,
    },
    /// Create a new project
    New {
        #[arg(value_name = "PROJECT_NAME")]
        name: String,
    },
    /// Initialize a project in current directory
    Init,
    /// 站点管理（一个引擎下的多个站点）
    Site {
        #[command(subcommand)]
        action: SiteCommands,
    },
    /// Theme management
    Theme {
        #[command(subcommand)]
        action: ThemeCommands,
    },
    /// Plugin management
    Plugin {
        #[command(subcommand)]
        action: PluginCommands,
    },
    /// 管理员账号维护（服务器上忘记口令 / users.json 损坏时的找回入口）
    Admin {
        #[command(subcommand)]
        action: AdminCommands,
    },
    /// 论坛维护（导入 Flarum 数据等）
    Forum {
        #[command(subcommand)]
        action: ForumCommands,
    },
}

#[derive(Subcommand)]
enum ForumCommands {
    /// 从 Flarum 公开 JSON:API 导入主题/帖子/标签/作者到指定站点的 forum.db
    ImportFlarum {
        /// Flarum 站点根地址，例如 https://bbs.cathi.cn
        #[arg(long, value_name = "URL")]
        url: String,

        /// 目标站点 id（见 config.toml 的 [[sites]].id）
        #[arg(long, value_name = "SITE_ID")]
        site: String,
    },
    /// 导入 Flarum 全量用户账号（邮箱/密码哈希）并绑定历史作者身份
    ImportFlarumUsers {
        /// 目标站点 id（见 config.toml 的 [[sites]].id）
        #[arg(long, value_name = "SITE_ID")]
        site: String,

        /// 离线用户 JSON 文件（数组或 {"users":[...]}）；不填则从 MySQL 读取
        #[arg(long, value_name = "FILE", conflicts_with = "mysql_env")]
        json_file: Option<PathBuf>,

        /// 读取 MySQL 连接串的环境变量名（默认 FLARUM_DATABASE_URL）
        #[arg(long, value_name = "ENV")]
        mysql_env: Option<String>,

        /// Flarum 数据表前缀（默认空，即 users 表）
        #[arg(long, value_name = "PREFIX", default_value = "")]
        table_prefix: String,
    },
    /// 由管理员把某个引擎账号认领为指定 Flarum 历史作者（用户表无密码迁移时使用）
    ClaimFlarumAuthor {
        /// 目标站点 id
        #[arg(long, value_name = "SITE_ID")]
        site: String,

        /// 原 Flarum 用户 id（即 forum_users.id）
        #[arg(long, value_name = "ID")]
        flarum_user: i64,

        /// 引擎账号用户名或邮箱
        #[arg(long, value_name = "ACCOUNT")]
        account: String,
    },
    /// 导入原站经济数据（猫猫币/经验/任务/装扮/商城/投币/流水）离线 JSON
    ImportFlarumEconomy {
        /// 目标站点 id
        #[arg(long, value_name = "SITE_ID")]
        site: String,

        /// 由 scripts/export-flarum-economy.php 导出的 JSON 文件
        #[arg(long, value_name = "FILE")]
        json_file: PathBuf,
    },
    /// 导入原站 Flarum 社区扩展数据（学习 / 评价 / 旧版徽章资历 / 楼中楼）
    ImportFlarumSocial {
        /// 目标站点 id
        #[arg(long, value_name = "SITE_ID")]
        site: String,

        /// 社区扩展数据 JSON 文件（tutorials / subjects / ratings / legacy / reply_parents）
        #[arg(long, value_name = "FILE")]
        json_file: PathBuf,
    },
    /// 增量导入原站历史记录（通知 / 经验流水 / 楼中楼关系 / 商城浏览历史）
    ImportFlarumHistory {
        /// 目标站点 id
        #[arg(long, value_name = "SITE_ID")]
        site: String,

        /// 历史记录 JSON 文件（notifications / exp_logs / reply_parents / shop_history）
        #[arg(long, value_name = "FILE")]
        json_file: PathBuf,
    },
    /// 给仍在使用旧密码哈希的账号批量发送“论坛安全升级”邮件（默认只预览，不实际发送）
    NotifyLegacyUsers {
        /// 目标站点 id
        #[arg(long, value_name = "SITE_ID")]
        site: String,

        /// 真正发送邮件；不加此参数只列出收件人（干跑）
        #[arg(long)]
        send: bool,

        /// 本次最多发送/预览多少个账号（从上次断点继续）
        #[arg(long, value_name = "N")]
        limit: Option<usize>,

        /// 邮件里附带的论坛地址（默认取站点配置的 url/domain）
        #[arg(long, value_name = "URL")]
        site_url: Option<String>,
    },
}

#[derive(Subcommand)]
enum AdminCommands {
    /// 创建或重置管理员。口令只从环境变量 ADMIN_BOOTSTRAP_PASSWORD 读取，
    /// 不接受命令行参数——命令行参数会留在 shell history 和进程列表里。
    Reset {
        #[arg(long, value_name = "USERNAME")]
        username: String,

        #[arg(long, value_name = "EMAIL")]
        email: String,
    },
}

#[derive(Subcommand)]
enum SiteCommands {
    /// 在现有配置中创建一个新站点（追加 [[sites]] 并初始化内容目录）
    New {
        /// 站点唯一标识（小写字母、数字、连字符、下划线）
        #[arg(value_name = "ID")]
        id: String,

        /// 绑定域名（按 Host 匹配，可写 *.example.com）
        #[arg(long, value_name = "DOMAIN")]
        domain: String,

        /// 预设模板（见 templates/ 目录：blank、blog、nav；默认 blank 空白站点）
        #[arg(long, default_value = "blank", value_name = "TEMPLATE")]
        template: String,

        /// 站点标题（默认取模板显示名）
        #[arg(long)]
        title: Option<String>,

        /// 设为默认站点（Host 未命中时回退到该站点）
        #[arg(long)]
        default: bool,
    },
    /// 列出配置中的全部站点
    List,
    /// 导出站点数据包（zip，含内容目录、SQLite 一致快照、可选账号）
    Export {
        /// 站点 id（见 config.toml 的 [[sites]].id）
        #[arg(value_name = "ID")]
        id: String,
        /// 输出 zip 路径（默认 <站点id>-site-<时间>.zip）
        #[arg(short, long, value_name = "FILE")]
        output: Option<PathBuf>,
        /// 不把全局管理员账号（data/users.json）打进站点包
        #[arg(long)]
        no_users: bool,
    },
    /// 从站点数据包导入站点（首次初始化实例会作为默认站点恢复）
    Import {
        /// 站点数据包 zip
        #[arg(value_name = "FILE")]
        file: PathBuf,
        /// 导入后的站点 id（覆盖包内 id）
        #[arg(long, value_name = "ID")]
        id: Option<String>,
        /// 导入后的站点域名（覆盖包内域名；已初始化实例必须指定）
        #[arg(long, value_name = "DOMAIN")]
        domain: Option<String>,
    },
    /// 列出 templates/ 目录下可用的站点模板（第三方模板包放入该目录即可被发现）
    Templates,
}

#[derive(Subcommand)]
enum ThemeCommands {
    /// List available themes
    List,
    /// Switch to a theme
    Switch {
        #[arg(value_name = "THEME_NAME")]
        name: String,
    },
    /// Create a new theme
    Create {
        #[arg(value_name = "THEME_NAME")]
        name: String,
    },
}

#[derive(Subcommand)]
enum PluginCommands {
    /// List available plugins
    List,
    /// Enable a plugin
    Enable {
        #[arg(value_name = "PLUGIN_NAME")]
        name: String,
    },
    /// Disable a plugin
    Disable {
        #[arg(value_name = "PLUGIN_NAME")]
        name: String,
    },
    /// Create a new plugin
    Create {
        #[arg(value_name = "PLUGIN_NAME")]
        name: String,
    },
}

#[tokio::main]
async fn main() {
    // Initialize tracing
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env()
            .add_directive("molecule_engine=info".parse().unwrap()))
        .init();

    // 加载 .env（若存在）。敏感凭据（SMTP 授权码等）不再明文写在 config.toml 里，
    // 避免进入版本库；Config::resolve_env_secrets() 会在解析配置后注入这些值。
    match dotenvy::dotenv() {
        Ok(path) => info!("已加载环境变量文件: {}", path.display()),
        Err(dotenvy::Error::Io(_)) => {}
        Err(e) => tracing::warn!("加载 .env 失败: {}", e),
    }

    let cli = Cli::parse();

    match cli.command {
        Commands::Build { watch } => {
            if let Err(e) = build(cli.config, watch).await {
                error!("Build failed: {}", e);
                std::process::exit(1);
            }
        }
        Commands::Dev { port, host } => {
            if let Err(e) = dev(cli.config, host, port).await {
                error!("Dev server failed: {}", e);
                std::process::exit(1);
            }
        }
        Commands::Serve { port, host } => {
            if let Err(e) = serve(cli.config, host, port).await {
                error!("Server failed: {}", e);
                std::process::exit(1);
            }
        }
        Commands::New { name } => {
            if let Err(e) = new_project(&name).await {
                error!("Failed to create project: {}", e);
                std::process::exit(1);
            }
        }
        Commands::Init => {
            if let Err(e) = init_project().await {
                error!("Failed to initialize project: {}", e);
                std::process::exit(1);
            }
        }
        Commands::Site { action } => {
            if let Err(e) = handle_site(cli.config, action).await {
                error!("Site command failed: {}", e);
                std::process::exit(1);
            }
        }
        Commands::Theme { action } => {
            if let Err(e) = handle_theme(cli.config, action).await {
                error!("Theme command failed: {}", e);
                std::process::exit(1);
            }
        }
        Commands::Plugin { action } => {
            if let Err(e) = handle_plugin(cli.config, action).await {
                error!("Plugin command failed: {}", e);
                std::process::exit(1);
            }
        }
        Commands::Admin { action } => {
            if let Err(e) = handle_admin(action).await {
                error!("Admin command failed: {}", e);
                std::process::exit(1);
            }
        }
        Commands::Forum { action } => {
            if let Err(e) = handle_forum(cli.config, action).await {
                error!("Forum command failed: {}", e);
                std::process::exit(1);
            }
        }
    }
}

async fn build(config_path: PathBuf, watch: bool) -> molecule_engine::Result<()> {
    info!("Loading config from: {}", config_path.display());
    let config = Config::from_file(&config_path)?;

    // Initialize theme system
    let mut theme_manager = ThemeManager::new(&config.theme.themes_dir);
    theme_manager.load_themes()?;
    if let Err(e) = theme_manager.switch_theme(&config.theme.active) {
        tracing::warn!("Failed to switch theme: {}", e);
    }
    let active_theme = theme_manager.active_theme().cloned();

    // Initialize plugin system
    let mut plugin_manager = PluginManager::new(&config.plugin.plugins_dir);
    plugin_manager.load_plugins()?;
    for plugin_name in &config.plugin.enabled {
        if let Err(e) = plugin_manager.enable_plugin(plugin_name) {
            tracing::warn!("Failed to enable plugin '{}': {}", plugin_name, e);
        }
    }

    // Execute build.before hook
    plugin_manager.execute_hook(
        &molecule_engine::plugin::hook_names::BEFORE_BUILD,
        &mut molecule_engine::plugin::HookContext::new(),
    );

    // Initialize cache
    let cache: Option<CacheRef> = if config.cache.driver != "none" {
        Some(create_cache(&config.cache).await?)
    } else {
        None
    };

    // Initialize database
    let db: Option<DatabaseRef> = if config.database.driver != "none" {
        Some(create_database(&config.database).await?)
    } else {
        None
    };

    // Build
    let generator = StaticSiteGenerator::new(config.clone())?;
    let generator = if let Some(cache) = cache {
        generator.with_cache(cache)
    } else {
        generator
    };
    let generator = if let Some(db) = db {
        generator.with_database(db)
    } else {
        generator
    };
    let generator = if let Some(theme) = active_theme {
        generator.with_theme(&theme)
    } else {
        generator
    };

    generator.generate().await?;

    // Execute build.after hook
    plugin_manager.execute_hook(
        &molecule_engine::plugin::hook_names::AFTER_BUILD,
        &mut molecule_engine::plugin::HookContext::new(),
    );

    if watch {
        info!("Watching for changes...");
        let mut watcher = FileWatcher::new(config)?;
        watcher.watch_and_rebuild().await?;
    }

    Ok(())
}

async fn dev(config_path: PathBuf, host: Option<String>, port: Option<u16>) -> molecule_engine::Result<()> {
    info!("Loading config from: {}", config_path.display());
    let mut config = Config::from_file(&config_path)?;

    // Override with CLI args
    if let Some(host) = host {
        config.server.host = host;
    }
    if let Some(port) = port {
        config.server.port = port;
    }

    // Initialize theme system
    let mut theme_manager = ThemeManager::new(&config.theme.themes_dir);
    theme_manager.load_themes()?;
    if let Err(e) = theme_manager.switch_theme(&config.theme.active) {
        tracing::warn!("Failed to switch theme: {}", e);
    }
    let active_theme = theme_manager.active_theme().cloned();

    // Initialize plugin system
    let mut plugin_manager = PluginManager::new(&config.plugin.plugins_dir);
    plugin_manager.load_plugins()?;
    for plugin_name in &config.plugin.enabled {
        if let Err(e) = plugin_manager.enable_plugin(plugin_name) {
            tracing::warn!("Failed to enable plugin '{}': {}", plugin_name, e);
        }
    }

    // Execute server.start hook
    plugin_manager.execute_hook(
        &molecule_engine::plugin::hook_names::SERVER_START,
        &mut molecule_engine::plugin::HookContext::new(),
    );

    // Initialize cache
    let cache: Option<CacheRef> = if config.cache.driver != "none" {
        Some(create_cache(&config.cache).await?)
    } else {
        None
    };

    // Initialize database
    let db: Option<DatabaseRef> = if config.database.driver != "none" {
        Some(create_database(&config.database).await?)
    } else {
        None
    };

    // Start server
    let server = Server::new(config.clone())?;
    let server = if let Some(cache) = cache {
        server.with_cache(cache)
    } else {
        server
    };
    let server = if let Some(db) = db {
        server.with_database(db)
    } else {
        server
    };
    let server = if let Some(theme) = active_theme {
        server.with_theme(&theme)
    } else {
        server
    };
    let server = server.with_dev_mode();

    server.run().await
}

async fn serve(config_path: PathBuf, host: Option<String>, port: Option<u16>) -> molecule_engine::Result<()> {
    // 「重启引擎」按钮拉起的本地新进程会带这个环境变量：先等旧进程退出、端口释放再绑定。
    if let Ok(raw) = std::env::var("MOLECULE_RESTART_DELAY_MS") {
        eprintln!("[restart] 新进程启动 pid={} delay={}ms", std::process::id(), raw);
        if let Ok(ms) = raw.trim().parse::<u64>() {
            let ms = ms.min(10_000);
            if ms > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
            }
        }
        eprintln!("[restart] 延迟结束，开始初始化");
    }
    // Same as dev but with production optimizations
    dev(config_path, host, port).await
}

async fn handle_theme(config_path: PathBuf, action: ThemeCommands) -> molecule_engine::Result<()> {
    let config = Config::from_file(&config_path)?;
    let themes_dir = &config.theme.themes_dir;

    match action {
        ThemeCommands::List => {
            let mut theme_manager = ThemeManager::new(themes_dir);
            theme_manager.load_themes()?;
            
            println!("Available themes:");
            for theme in theme_manager.list_themes() {
                let active = if theme.config.name == config.theme.active { " (active)" } else { "" };
                println!("  - {}{}", theme.config.name, active);
                println!("    Version: {}", theme.config.version);
                println!("    Description: {}", theme.config.description);
                println!("    Author: {}", theme.config.author);
            }
        }
        ThemeCommands::Switch { name } => {
            let mut theme_manager = ThemeManager::new(themes_dir);
            theme_manager.load_themes()?;
            theme_manager.switch_theme(&name)?;
            println!("Switched to theme: {}", name);
        }
        ThemeCommands::Create { name } => {
            let theme_dir = themes_dir.join(&name);
            std::fs::create_dir_all(&theme_dir)?;
            ThemeLoader::create_default_theme(themes_dir)?;
            println!("Created theme: {}", name);
        }
    }

    Ok(())
}

/// 服务器上找回/创建管理员。必须在站点进程停止后执行：运行中的进程持有
/// `users.json` 的内存副本，它下一次落盘就会覆盖掉这里的改动。
async fn handle_forum(config_path: PathBuf, action: ForumCommands) -> molecule_engine::Result<()> {
    let config = Config::from_file(&config_path)?;
    let sites = config.effective_sites();
    let data_dir_for = |site: &str| -> molecule_engine::Result<PathBuf> {
        let entry = sites.iter().find(|s| s.id == site).ok_or_else(|| {
            molecule_engine::Error::Config(format!(
                "站点不存在: {site}（可用站点: {}）",
                sites.iter().map(|s| s.id.as_str()).collect::<Vec<_>>().join(", ")
            ))
        })?;
        Ok(if entry.default {
            PathBuf::from("data")
        } else {
            PathBuf::from("data").join("sites").join(&entry.id)
        })
    };
    match action {
        ForumCommands::ImportFlarum { url, site } => {
            let data_dir = data_dir_for(&site)?;
            println!(
                "==> 从 {url} 导入 Flarum 数据到站点 {}（{}）",
                site,
                data_dir.join("forum.db").display()
            );
            let store = molecule_engine::forum::ForumStore::new(&data_dir);
            let summary = molecule_engine::forum::flarum::import_from_flarum(&url, &store).await?;
            println!(
                "导入完成：标签 {}、用户 {}、主题 {}、帖子 {}、主题-标签关联 {}",
                summary.tags,
                summary.users,
                summary.discussions,
                summary.posts,
                summary.discussion_tags
            );
        }
        ForumCommands::ImportFlarumUsers {
            site,
            json_file,
            mysql_env,
            table_prefix,
        } => {
            let data_dir = data_dir_for(&site)?;
            let raw_users = match json_file {
                Some(path) => {
                    println!("==> 从离线 JSON 读取 Flarum 用户：{}", path.display());
                    let raw = std::fs::read_to_string(&path).map_err(|e| {
                        molecule_engine::Error::Config(format!(
                            "读取用户文件失败 {}: {e}",
                            path.display()
                        ))
                    })?;
                    molecule_engine::forum::flarum_users::parse_users_json(&raw)?
                }
                None => {
                    let env_name = mysql_env.unwrap_or_else(|| "FLARUM_DATABASE_URL".to_string());
                    let db_url = std::env::var(&env_name).ok().filter(|v| !v.trim().is_empty()).ok_or_else(|| {
                        molecule_engine::Error::Config(format!(
                            "未设置环境变量 {env_name}；请提供 --json-file 或设置 Flarum MySQL 连接串"
                        ))
                    })?;
                    println!("==> 从环境变量 {env_name} 读取 Flarum MySQL 用户表");
                    molecule_engine::forum::flarum_users::fetch_users_from_mysql(&db_url, &table_prefix).await?
                }
            };
            // 引擎的登录账号统一存放在全局 data/users.json（服务端只读取这一个账号库）；
            // 论坛历史身份绑定仍写入目标站点的 forum.db。
            let auth_dir = PathBuf::from("data");
            println!(
                "==> 导入 {} 位 Flarum 用户到站点 {}（账号：{}，论坛数据：{}）",
                raw_users.len(),
                site,
                auth_dir.join("users.json").display(),
                data_dir.join("forum.db").display()
            );
            let store = molecule_engine::forum::ForumStore::new(&data_dir);
            let summary = molecule_engine::forum::flarum_users::import_flarum_users(
                &store,
                &auth_dir,
                raw_users,
            )
            .await?;
            println!(
                "账号导入：新增 {}、更新 {}、并入同邮箱账号 {}、跳过 {}",
                summary.account_inserted,
                summary.account_updated,
                summary.account_linked,
                summary.account_skipped
            );
            println!(
                "作者绑定：绑定历史作者 {}、新建论坛身份 {}、合并历史内容 {}、原已绑定 {}、冲突 {}",
                summary.forum_bound,
                summary.forum_created,
                summary.forum_merged,
                summary.forum_already_bound,
                summary.forum_conflicts
            );
            if !summary.skipped_names.is_empty() {
                println!("跳过的用户名（用户名冲突或资料不完整）：{}", summary.skipped_names.join("、"));
            }
            if !summary.conflict_names.is_empty() {
                println!("绑定冲突（需管理员人工处理）：{}", summary.conflict_names.join("；"));
            }
        }
        ForumCommands::ClaimFlarumAuthor {
            site,
            flarum_user,
            account,
        } => {
            let data_dir = data_dir_for(&site)?;
            let users = molecule_engine::user::UserStore::new(&data_dir);
            let user = match users.get_user_by_username(&account).await {
                Some(u) => u,
                None => users.get_user_by_email(&account).await.ok_or_else(|| {
                    molecule_engine::Error::Config(format!("引擎账号不存在: {account}"))
                })?,
            };
            let store = molecule_engine::forum::ForumStore::new(&data_dir);
            let outcome = store
                .bind_imported_identity(flarum_user, &user.id, None)
                .await
                .map_err(|e| molecule_engine::Error::Internal(e.to_string()))?;
            let label = match outcome {
                molecule_engine::forum::BindOutcome::Bound => "已绑定历史作者",
                molecule_engine::forum::BindOutcome::Created => "已新建并绑定论坛身份",
                molecule_engine::forum::BindOutcome::Merged => "已合并历史内容到现有论坛身份",
                molecule_engine::forum::BindOutcome::AlreadyBound => "此前已绑定",
            };
            println!("认领完成：Flarum 用户 {flarum_user} ← 引擎账号 {}（{}）", user.username, label);
        }
        ForumCommands::ImportFlarumEconomy { site, json_file } => {
            let data_dir = data_dir_for(&site)?;
            println!(
                "==> 导入经济数据 {} 到站点 {}（{}）",
                json_file.display(),
                site,
                data_dir.join("forum.db").display()
            );
            let raw = std::fs::read_to_string(&json_file).map_err(|e| {
                molecule_engine::Error::Config(format!(
                    "读取经济数据文件失败 {}: {e}",
                    json_file.display()
                ))
            })?;
            let store = molecule_engine::forum::ForumStore::new(&data_dir);
            let s = molecule_engine::forum::economy::import_economy_json(&store, &raw).await?;
            println!(
                "经济数据导入完成：stats {}、任务 {}、任务进度 {}、每日领取 {}、装饰 {}、已购装饰 {}、已装备 {}、标签装扮 {}、商品 {}、订单 {}、订单项 {}、投币 {}、流水 {}、商城设置 {}、同步用户 {}",
                s.stats,
                s.quests,
                s.user_quests,
                s.daily_claims,
                s.decorations,
                s.user_decorations,
                s.user_equipped,
                s.tag_dress,
                s.products,
                s.orders,
                s.order_items,
                s.tips,
                s.coin_ledger,
                s.settings,
                s.synced_users
            );
        }
        ForumCommands::ImportFlarumSocial { site, json_file } => {
            let data_dir = data_dir_for(&site)?;
            println!(
                "==> 导入社区扩展数据 {} 到站点 {}（{}）",
                json_file.display(),
                site,
                data_dir.join("forum.db").display()
            );
            let raw = std::fs::read_to_string(&json_file).map_err(|e| {
                molecule_engine::Error::Config(format!(
                    "读取社区扩展数据文件失败 {}: {e}",
                    json_file.display()
                ))
            })?;
            let value: serde_json::Value = serde_json::from_str(&raw).map_err(|e| {
                molecule_engine::Error::Config(format!(
                    "解析社区扩展数据文件失败 {}: {e}",
                    json_file.display()
                ))
            })?;
            let store = molecule_engine::forum::ForumStore::new(&data_dir);
            let s = molecule_engine::forum::social::import_social_json(&store, &value)
                .await
                .map_err(|e| molecule_engine::Error::Config(e.to_string()))?;
            println!(
                "社区扩展数据导入完成：教程 {}、评价主体 {}、评价 {}、徽章 {}、徽章授予 {}、旧版资历 {}、楼中楼 {}",
                s.tutorials,
                s.subjects,
                s.ratings,
                s.badges,
                s.badge_users,
                s.legacy_profiles,
                s.reply_parents
            );
        }
        ForumCommands::ImportFlarumHistory { site, json_file } => {
            let data_dir = data_dir_for(&site)?;
            println!(
                "==> 增量导入历史记录 {} 到站点 {}（{}）",
                json_file.display(),
                site,
                data_dir.join("forum.db").display()
            );
            let raw = std::fs::read_to_string(&json_file).map_err(|e| {
                molecule_engine::Error::Config(format!(
                    "读取历史记录文件失败 {}: {e}",
                    json_file.display()
                ))
            })?;
            let store = molecule_engine::forum::ForumStore::new(&data_dir);
            let s = molecule_engine::forum::history::import_flarum_history_json(&store, &raw).await?;
            println!(
                "历史记录导入完成：通知 {}、经验流水 {}、楼中楼 {}、商城浏览历史 {}、补统计 {}、补成长任务 {}、跳过 {}",
                s.notifications,
                s.exp_logs,
                s.reply_parents,
                s.shop_history,
                s.user_stats,
                s.user_quests,
                s.skipped
            );
        }
        ForumCommands::NotifyLegacyUsers { site, send, limit, site_url } => {
            const NOTICE: &str = "legacy_security_upgrade_2026";
            let data_dir = data_dir_for(&site)?;
            let entry = sites.iter().find(|s| s.id == site).unwrap();
            let base_url = site_url
                .or_else(|| {
                    let u = entry.url.trim().trim_end_matches('/');
                    (!u.is_empty()).then(|| u.to_string())
                })
                .or_else(|| {
                    let d = entry.domain.trim();
                    (!d.is_empty()).then(|| format!("https://{d}"))
                })
                .ok_or_else(|| {
                    molecule_engine::Error::Config("站点未配置 url/domain，请用 --site-url 指定".to_string())
                })?;
            let users = molecule_engine::user::UserStore::new(std::path::Path::new("data"))
                .list_users()
                .await;
            let store = molecule_engine::forum::ForumStore::new(&data_dir);
            let states = store
                .email_notice_states(NOTICE)
                .await
                .map_err(|e| molecule_engine::Error::Internal(e.to_string()))?;
            let mut pending: Vec<(String, String)> = Vec::new();
            let mut skipped_done = 0usize;
            let mut skipped_bad_email = 0usize;
            for u in &users {
                if u.password_hash.starts_with("$argon2") {
                    continue;
                }
                if !(u.password_hash.starts_with("$P$")
                    || u.password_hash.starts_with("$H$")
                    || u.password_hash.starts_with("$2y$")
                    || u.password_hash.starts_with("$2a$")
                    || u.password_hash.starts_with("$2b$"))
                {
                    continue;
                }
                let email = u.email.trim().to_ascii_lowercase();
                let valid = email.contains('@')
                    && !email.ends_with("@flarum.invalid")
                    && !email.chars().any(|c| c.is_whitespace());
                if !valid {
                    skipped_bad_email += 1;
                    continue;
                }
                if matches!(states.get(&email).map(String::as_str), Some("sent") | Some("failed")) {
                    skipped_done += 1;
                    continue;
                }
                pending.push((u.username.clone(), email));
            }
            let total = pending.len();
            if let Some(n) = limit {
                pending.truncate(n);
            }
            println!(
                "==> 旧哈希账号邮件通知：待发送 {}（本次处理 {}），已处理跳过 {}，无有效邮箱跳过 {}，站点 {}",
                total,
                pending.len(),
                skipped_done,
                skipped_bad_email,
                base_url
            );
            if !send {
                for (username, email) in &pending {
                    println!("[dry-run] {username} <{email}>");
                }
                println!("当前为干跑模式；确认正式上线并检查名单后，加 --send 才会真正发信。");
                return Ok(());
            }
            if !config.smtp.enabled {
                return Err(molecule_engine::Error::Config(
                    "SMTP 未启用，无法发送通知邮件（检查 config.toml 的 [smtp].enabled 与环境变量）".to_string(),
                ));
            }
            let smtp = molecule_engine::email::SmtpConfig {
                enabled: config.smtp.enabled,
                host: config.smtp.host.clone(),
                port: config.smtp.port,
                username: config.smtp.username.clone(),
                password: config.smtp.password.clone(),
                from_name: config.smtp.from_name.clone(),
                from_email: config.smtp.from_email.clone(),
            };
            let email_service = molecule_engine::email::EmailService::new(smtp);
            let mut sent = 0usize;
            let mut failed = 0usize;
            for (username, email) in pending {
                let link = format!("{base_url}/");
                let html = format!(
                    "<p>{}，你好：</p>\
                     <p>猫HI 同好社区已完成论坛系统安全升级。你的账号和旧站数据已经迁移到新站，<b>可以继续使用原来的用户名和密码登录</b>。</p>\
                     <p>新系统会在你首次成功登录后自动升级密码存储方式，不需要你手动改密码。若忘记密码，可通过登录页的找回密码功能重设。</p>\
                     <p>论坛地址：<a href=\"{link}\">{link}</a></p>\
                     <p>如非本人操作或对账号有疑问，请直接回复本邮件联系管理员。</p>",
                    html_escape_min(username.trim())
                );
                let subject = "猫HI 同好社区 · 论坛安全升级通知";
                match email_service.send_raw_email(&email, subject, &html).await {
                    Ok(()) => {
                        let _ = store.record_email_notice(&email, NOTICE, "sent", "").await;
                        sent += 1;
                        println!("[sent] {username} <{email}>");
                    }
                    Err(err) => {
                        let _ = store.record_email_notice(&email, NOTICE, "failed", &err).await;
                        failed += 1;
                        println!("[failed→移出名单] {username} <{email}>: {err}");
                    }
                }
            }
            println!("邮件通知完成：成功 {sent}，失败并移出名单 {failed}");
        }
    }
    Ok(())
}

async fn handle_admin(action: AdminCommands) -> molecule_engine::Result<()> {
    let AdminCommands::Reset { username, email } = action;
    let password = std::env::var("ADMIN_BOOTSTRAP_PASSWORD")
        .ok()
        .filter(|p| !p.is_empty())
        .ok_or_else(|| molecule_engine::Error::Internal(
            "请先设置环境变量 ADMIN_BOOTSTRAP_PASSWORD 再执行 `molecule-engine admin reset`".to_string(),
        ))?;

    let store = molecule_engine::user::UserStore::new(std::path::Path::new("data"));
    if let Some(existing) = store.get_user_by_username(&username).await {
        store.update_user(&existing.id, molecule_engine::user::UserUpdate {
            email: Some(email),
            password: Some(password),
            role: Some(molecule_engine::user::UserRole::Admin),
            ..Default::default()
        }).await?;
        info!("已重置管理员 {} 的登录口令", username);
    } else {
        store.add_user(
            &username,
            &username,
            &password,
            &email,
            molecule_engine::user::UserRole::Admin,
        ).await?;
        info!("已创建管理员 {}（角色 Admin）", username);
    }
    Ok(())
}

async fn handle_plugin(config_path: PathBuf, action: PluginCommands) -> molecule_engine::Result<()> {
    let config = Config::from_file(&config_path)?;
    let plugins_dir = &config.plugin.plugins_dir;

    match action {
        PluginCommands::List => {
            let mut plugin_manager = PluginManager::new(plugins_dir);
            plugin_manager.load_plugins()?;
            
            println!("Available plugins:");
            for plugin in plugin_manager.list_plugins() {
                let state = match plugin.state {
                    molecule_engine::plugin::PluginState::Loaded => "loaded",
                    molecule_engine::plugin::PluginState::Enabled => "enabled",
                    molecule_engine::plugin::PluginState::Disabled => "disabled",
                    molecule_engine::plugin::PluginState::Error => "error",
                };
                println!("  - {} [{}]", plugin.config.name, state);
                println!("    Version: {}", plugin.config.version);
                println!("    Description: {}", plugin.config.description);
            }
        }
        PluginCommands::Enable { name } => {
            let mut plugin_manager = PluginManager::new(plugins_dir);
            plugin_manager.load_plugins()?;
            plugin_manager.enable_plugin(&name)?;
            println!("Enabled plugin: {}", name);
        }
        PluginCommands::Disable { name } => {
            let mut plugin_manager = PluginManager::new(plugins_dir);
            plugin_manager.load_plugins()?;
            plugin_manager.disable_plugin(&name)?;
            println!("Disabled plugin: {}", name);
        }
        PluginCommands::Create { name } => {
            PluginLoader::create_example_plugin(plugins_dir, &name)?;
            println!("Created plugin: {}", name);
        }
    }

    Ok(())
}

async fn new_project(name: &str) -> molecule_engine::Result<()> {
    use std::fs;

    info!("Creating new project: {}", name);

    let project_dir = PathBuf::from(name);
    if project_dir.exists() {
        return Err(molecule_engine::Error::Config(format!(
            "Directory '{}' already exists",
            name
        )));
    }

    fs::create_dir_all(&project_dir)?;

    // Create directory structure
    let dirs = vec![
        "src/pages",
        "src/components",
        "src/layouts",
        "content",
        "themes/default/templates",
        "themes/default/styles",
        "themes/default/scripts",
        "themes/default/partials",
        "themes/default/layouts",
        "plugins",
        "public/assets/images",
    ];

    for dir in dirs {
        fs::create_dir_all(project_dir.join(dir))?;
    }

    // Create config.toml
    let config = r#"[site]
title = "My Website"
description = "A website powered by molecule-engine"
url = "https://example.com"
language = "zh-CN"

[database]
driver = "none"

[cache]
driver = "memory"
ttl = 3600

[cache.memory]
capacity = 10000

[server]
host = "127.0.0.1"
port = 3000

[build]
output_dir = "dist"
pages_dir = "src/pages"
content_dir = "content"
public_dir = "public"
incremental = true

[theme]
active = "default"
themes_dir = "themes"

[plugin]
plugins_dir = "plugins"
enabled = []
disabled = []

[content]
obsidian_support = true
"#;

    fs::write(project_dir.join("config.toml"), config)?;

    // Create a sample page
    let sample_page = r#"---
title: "Home"
---

# Welcome

This is your new website built with molecule-engine!
"#;

    fs::write(project_dir.join("content/index.md"), sample_page)?;

    // Create default theme
    ThemeLoader::create_default_theme(&project_dir.join("themes"))?;

    // Create Cargo.toml
    let cargo_toml = format!(
        r#"[package]
name = "{}"
version = "0.1.0"
edition = "2024"

[dependencies]
molecule-engine = {{ path = "path/to/molecule-engine" }}
"#,
        name
    );

    fs::write(project_dir.join("Cargo.toml"), cargo_toml)?;

    info!("Project '{}' created successfully!", name);
    info!("To get started:");
    info!("  cd {}", name);
    info!("  cargo run -- serve");

    Ok(())
}

async fn init_project() -> molecule_engine::Result<()> {
    new_project(".").await
}

// ============================================================================
// 站点管理：一个引擎创建并管理多个网站
// ============================================================================

/// templates/<name>/template.toml 的描述（模板只是一份预设：显示信息 + 初始内容骨架）。
#[derive(serde::Deserialize, Default)]
struct SiteTemplateConfig {
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    spa_dir: Option<String>,
}

fn site_config_root(config_path: &std::path::Path) -> PathBuf {
    match config_path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        _ => PathBuf::from("."),
    }
}

fn validate_site_id(id: &str) -> molecule_engine::Result<()> {
    let ok = !id.is_empty()
        && id.len() <= 32
        && id.chars().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false)
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
    if ok {
        Ok(())
    } else {
        Err(molecule_engine::Error::Config(format!(
            "站点 id '{}' 不合法：只能用小写字母、数字、- 和 _，以字母或数字开头，最长 32 字符",
            id
        )))
    }
}

/// 模板名只允许单层目录名（拒绝 `..`、路径分隔符等），防止 `templates/<name>` 越界读取。
fn validate_template_name(name: &str) -> molecule_engine::Result<()> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name != "."
        && name != ".."
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        Ok(())
    } else {
        Err(molecule_engine::Error::Config(format!(
            "模板名 '{}' 不合法：只能是单层目录名（字母、数字、- 和 _）",
            name
        )))
    }
}

/// 扫描 `templates/*/template.toml`，返回按名称排序的模板清单（含第三方放入的模板包）。
fn discover_templates(templates_dir: &std::path::Path) -> Vec<(String, SiteTemplateConfig)> {
    let mut out: Vec<(String, SiteTemplateConfig)> = std::fs::read_dir(templates_dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| {
                    let name = e.file_name().into_string().ok()?;
                    let raw = std::fs::read_to_string(e.path().join("template.toml")).ok()?;
                    let cfg: SiteTemplateConfig = toml::from_str(&raw).unwrap_or_default();
                    Some((name, cfg))
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// 构造一段 [[sites]] 表（字段与 SiteEntry 对应；未知字段会被 serde 忽略）。
fn build_site_table(
    id: &str,
    domain: &str,
    is_default: bool,
    title: &str,
    description: &str,
    url: &str,
    author: &str,
    language: &str,
    content_dir: &str,
    theme: &str,
    themes_dir: &str,
    template: &str,
    spa_dir: Option<&str>,
) -> toml_edit::Table {
    use toml_edit::{value, Table};
    let mut t = Table::new();
    t["id"] = value(id);
    t["domain"] = value(domain);
    t["default"] = value(is_default);
    t["title"] = value(title);
    t["description"] = value(description);
    t["url"] = value(url);
    t["author"] = value(author);
    t["language"] = value(language);
    t["content_dir"] = value(content_dir);
    t["theme"] = value(theme);
    t["themes_dir"] = value(themes_dir);
    t["template"] = value(template);
    if let Some(spa) = spa_dir {
        t["spa_dir"] = value(spa);
    }
    t
}

fn copy_dir_contents(src: &std::path::Path, dst: &std::path::Path) -> molecule_engine::Result<()> {
    use std::fs;
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_contents(&path, &target)?;
        } else {
            fs::copy(&path, &target)?;
        }
    }
    Ok(())
}

async fn handle_site(config_path: PathBuf, action: SiteCommands) -> molecule_engine::Result<()> {
    let config = Config::from_file(&config_path)?;
    let sites = config.effective_sites();

    match action {
        SiteCommands::List => {
            println!(
                "{:<12} {:<28} {:<8} {:<8} {}",
                "ID", "DOMAIN", "TEMPLATE", "DEFAULT", "TITLE"
            );
            for s in &sites {
                println!(
                    "{:<12} {:<28} {:<8} {:<8} {}",
                    s.id,
                    if s.domain.is_empty() { "(any)" } else { &s.domain },
                    s.template,
                    if s.default { "yes" } else { "no" },
                    s.title
                );
            }
            Ok(())
        }
        SiteCommands::Export {
            id,
            output,
            no_users,
        } => {
            let root = site_config_root(&config_path);
            let Some(site) = sites.iter().find(|s| s.id == id) else {
                return Err(molecule_engine::Error::Config(format!(
                    "站点不存在: {id}（可用站点: {}）",
                    sites.iter().map(|s| s.id.as_str()).collect::<Vec<_>>().join(", ")
                )));
            };
            let output = output.unwrap_or_else(|| {
                PathBuf::from(molecule_engine::site_archive::default_export_filename(&site.id))
            });
            let info = molecule_engine::site_archive::export_site(
                &root,
                site,
                &output,
                !no_users,
            )
            .await?;
            println!(
                "站点包已导出: {}（{} 字节，内容文件 {}，数据文件 {}，账号:{}，导航数据:{}）",
                info.output,
                info.size,
                info.content_files,
                info.data_files,
                if info.includes_shared_users { "包含" } else { "不包含" },
                if info.includes_nav_data { "包含" } else { "无" }
            );
            Ok(())
        }
        SiteCommands::Import { file, id, domain } => {
            let root = site_config_root(&config_path);
            let applied = molecule_engine::site_archive::apply_site_archive(
                &root,
                &config_path,
                &file,
                &molecule_engine::site_archive::SiteImportOptions {
                    target_id: id,
                    target_domain: domain,
                },
            )?;
            println!(
                "站点已导入: id={} title={} template={} domain={} default={} 内容文件={} 数据文件={} 共享账号恢复={} 本地用户数={}",
                applied.site_id,
                applied.title,
                applied.template,
                if applied.domain.is_empty() { "(any)" } else { &applied.domain },
                if applied.is_default { "yes" } else { "no" },
                applied.content_files,
                applied.data_files,
                if applied.shared_users_restored { "yes" } else { "no" },
                applied.local_users_count
            );
            if applied.local_users_count == 0 {
                eprintln!(
                    "提示：该站点包不含管理员账号，请先运行 `molecule-engine --config {} admin reset --username <管理员名>` 创建账号后再启动服务。",
                    config_path.display()
                );
            }
            println!("请重启分子引擎后访问站点。");
            Ok(())
        }
        SiteCommands::Templates => {
            let templates_dir = site_config_root(&config_path).join("templates");
            let templates = discover_templates(&templates_dir);
            if templates.is_empty() {
                println!("未在 {} 找到任何模板（模板 = <name>/template.toml + content/）", templates_dir.display());
                return Ok(());
            }
            println!("{:<14} {:<12} {:<24} {}", "TEMPLATE", "NAME", "SPA_DIR", "DESCRIPTION");
            for (name, tpl) in &templates {
                println!(
                    "{:<14} {:<12} {:<24} {}",
                    name,
                    if tpl.display_name.is_empty() { "-" } else { &tpl.display_name },
                    tpl.spa_dir.as_deref().unwrap_or("(global)"),
                    tpl.description
                );
            }
            Ok(())
        }
        SiteCommands::New {
            id,
            domain,
            template,
            title,
            default,
        } => {
            validate_site_id(&id)?;
            // 模板可选：留空等同于空白站点模板。
            let template = if template.trim().is_empty() {
                "blank".to_string()
            } else {
                template.trim().to_string()
            };
            validate_template_name(&template)?;
            let domain = domain.trim().trim_end_matches('/').to_ascii_lowercase();
            if domain.is_empty() {
                return Err(molecule_engine::Error::Config("--domain 不能为空".to_string()));
            }
            if sites.iter().any(|s| s.id == id) {
                return Err(molecule_engine::Error::Config(format!(
                    "站点 id '{}' 已存在，换一个 id 或先修改 config.toml",
                    id
                )));
            }

            let root = site_config_root(&config_path);
            let templates_dir = root.join("templates");
            let tpl_dir = templates_dir.join(&template);
            let tpl_file = tpl_dir.join("template.toml");
            let tpl_raw = match std::fs::read_to_string(&tpl_file) {
                Ok(s) => s,
                Err(_) => {
                    let mut available: Vec<String> = std::fs::read_dir(&templates_dir)
                        .map(|rd| {
                            rd.filter_map(|e| e.ok())
                                .filter(|e| e.path().join("template.toml").is_file())
                                .filter_map(|e| e.file_name().into_string().ok())
                                .collect()
                        })
                        .unwrap_or_default();
                    available.sort();
                    return Err(molecule_engine::Error::Config(format!(
                        "找不到模板 '{}'（{} 不存在）。可用模板：{}",
                        template,
                        tpl_file.display(),
                        if available.is_empty() {
                            "（无，templates/ 目录为空）".to_string()
                        } else {
                            available.join(", ")
                        }
                    )));
                }
            };
            let tpl: SiteTemplateConfig = toml::from_str(&tpl_raw).map_err(|e| {
                molecule_engine::Error::Config(format!("模板 {} 解析失败: {}", tpl_file.display(), e))
            })?;

            let site_title = title.unwrap_or_else(|| {
                if tpl.display_name.is_empty() {
                    id.clone()
                } else {
                    tpl.display_name.clone()
                }
            });
            let site_desc = if tpl.description.is_empty() {
                format!("由分子引擎驱动的{}", tpl.display_name)
            } else {
                tpl.description.clone()
            };
            let content_dir = format!("content-{}", id);
            let url = format!(
                "https://{}",
                domain.trim_start_matches("*.").trim_start_matches('.')
            );
            let themes_dir = config.theme.themes_dir.to_string_lossy().to_string();
            let spa_dir = tpl.spa_dir.clone();

            // 1) 追加 [[sites]]，保留文件里的注释与格式
            let raw = std::fs::read_to_string(&config_path)?;
            let mut doc: toml_edit::DocumentMut = raw.parse().map_err(|e| {
                molecule_engine::Error::Config(format!(
                    "{} 解析失败: {}",
                    config_path.display(),
                    e
                ))
            })?;

            // 旧配置没有 [[sites]] 时，先把现有单站点固化成 default 站点，避免新增站点后原站点丢失
            if !doc.as_table().contains_key("sites") {
                let legacy = build_site_table(
                    "default",
                    "",
                    true,
                    &config.site.title,
                    &config.site.description,
                    &config.site.url,
                    &config.site.author,
                    &config.site.language,
                    &config.build.content_dir.to_string_lossy(),
                    &config.theme.active,
                    &themes_dir,
                    "blog",
                    None,
                );
                use toml_edit::{ArrayOfTables, Item};
                let mut aot = ArrayOfTables::new();
                aot.push(legacy);
                doc.as_table_mut().insert("sites", Item::ArrayOfTables(aot));
            }

            let new_table = build_site_table(
                &id,
                &domain,
                default,
                &site_title,
                &site_desc,
                &url,
                &config.site.author,
                &config.site.language,
                &content_dir,
                &config.theme.active,
                &themes_dir,
                &template,
                spa_dir.as_deref(),
            );
            {
                use toml_edit::Item;
                let table = doc.as_table_mut();
                match table.get_mut("sites") {
                    Some(Item::ArrayOfTables(aot)) => {
                        aot.push(new_table);
                    }
                    _ => {
                        return Err(molecule_engine::Error::Config(
                            "config.toml 里的 sites 不是 [[sites]] 数组表，请先手工修正".to_string(),
                        ));
                    }
                }
            }
            std::fs::write(&config_path, doc.to_string())?;

            // 2) 初始化内容目录（复制模板的内容骨架）
            let content_path = root.join(&content_dir);
            std::fs::create_dir_all(&content_path)?;
            let tpl_content = tpl_dir.join("content");
            if tpl_content.is_dir() {
                copy_dir_contents(&tpl_content, &content_path)?;
            }

            // 3) 站点数据目录（默认站点沿用 data/，其余隔离在 data/sites/<id>/）
            if !default {
                std::fs::create_dir_all(root.join("data").join("sites").join(&id))?;
            }

            println!("已创建站点 '{}'：", id);
            println!("  标题:     {}", site_title);
            println!("  域名:     {}", domain);
            println!("  模板:     {}", template);
            println!("  内容目录: {}", content_dir);
            println!(
                "  默认站点: {}",
                if default { "是" } else { "否" }
            );
            println!("  已追加 [[sites]] 到 {}", config_path.display());
            println!("重启 `molecule-engine serve` 后生效。");
            Ok(())
        }
    }
}

fn html_escape_min(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
