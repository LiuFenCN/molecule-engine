use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    #[serde(default = "default_site")]
    pub site: SiteConfig,

    /// 多站点清单。非空时取代全局 `[site]`/`[build]`/`[theme]` 作为站点来源；
    /// 为空时由 `effective_sites()` 从遗留字段推导出一个默认单站点（向后兼容）。
    #[serde(default)]
    pub sites: Vec<SiteEntry>,

    /// 首次部署标记。`false` 时服务器只提供初始化向导，不展示任何站点页面；
    /// 初始化完成后写回 `true` 并重启生效。缺省为 true（兼容已有部署）。
    #[serde(default = "default_true")]
    pub setup_completed: bool,

    /// 配置来源文件路径（运行期信息，不写入配置文件），初始化向导保存时使用。
    #[serde(skip)]
    pub config_path: Option<PathBuf>,

    #[serde(default)]
    pub database: DatabaseConfig,

    #[serde(default)]
    pub cache: CacheConfig,

    #[serde(default = "default_server")]
    pub server: ServerConfig,

    #[serde(default = "default_build")]
    pub build: BuildConfig,

    #[serde(default)]
    pub content: ContentConfig,

    #[serde(default)]
    pub theme: ThemeConfig,

    #[serde(default)]
    pub plugin: PluginConfig,

    #[serde(default)]
    pub gallery: GalleryConfig,

    #[serde(default)]
    pub comments: CommentConfig,

    #[serde(default)]
    pub cdn: CdnConfig,

    #[serde(default)]
    pub scheduler: SchedulerConfig,

    #[serde(default = "default_register")]
    pub register: RegisterConfig,

    #[serde(default = "default_smtp")]
    pub smtp: SmtpConfig,

    #[serde(default)]
    pub bot_protection: BotProtectionConfig,

    #[serde(default)]
    pub extra: HashMap<String, serde_json::Value>,
}

/// 爬虫治理配置（`[bot_protection]`）。
///
/// 说明：服务端无法验证对方是否真的遵守了 robots.txt，能做的是：
/// 1. 按 UA 放行主流搜索引擎，封禁已知的 AI 采集器 / SEO 外链爬虫 / 无头浏览器；
/// 2. 对声明自己是 bot 或 UA 可疑的请求按 IP 限速；
/// 3. 对短时间内高频请求不存在页面（目录扫描/暴力探测）的 IP 限速。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BotProtectionConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// 是否封禁主流 AI 训练/采集器（默认关闭，开启后对这些 UA 返回 403）。
    /// 注意：OAI-SearchBot、ChatGPT-User、PerplexityBot、Perplexity-User、
    /// Claude-SearchBot、Claude-User、DuckAssistBot、YouBot 属于 AI 搜索/用户主动
    /// 引用流量，即使开启本项也会放行，避免误伤 AI 搜索导流。
    #[serde(default)]
    pub block_ai_crawlers: bool,
    /// 是否封禁常见 SEO 外链/批量抓取工具（默认开启，主流搜索引擎不受影响）。
    #[serde(default = "default_true")]
    pub block_seo_scrapers: bool,
    /// 额外按 UA 子串封禁（大小写不敏感）。
    #[serde(default)]
    pub blocked_user_agents: Vec<String>,
    /// 额外放行的搜索引擎 UA 子串（大小写不敏感，优先于封禁规则）。
    #[serde(default)]
    pub allowed_user_agents: Vec<String>,
    /// 声明为爬虫（bot/spider/crawl）的请求每 IP 每分钟上限。
    #[serde(default = "default_bot_rate_limit")]
    pub bot_requests_per_minute: usize,
    /// 可疑 UA / 空 UA 的请求每 IP 每分钟上限。
    #[serde(default = "default_suspicious_rate_limit")]
    pub suspicious_requests_per_minute: usize,
    /// 高频访问不存在页面（目录扫描）每 IP 每分钟上限。
    #[serde(default = "default_scan_rate_limit")]
    pub scan_requests_per_minute: usize,
}

impl Default for BotProtectionConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            block_ai_crawlers: false,
            block_seo_scrapers: true,
            blocked_user_agents: Vec::new(),
            allowed_user_agents: Vec::new(),
            bot_requests_per_minute: default_bot_rate_limit(),
            suspicious_requests_per_minute: default_suspicious_rate_limit(),
            scan_requests_per_minute: default_scan_rate_limit(),
        }
    }
}

fn default_bot_rate_limit() -> usize {
    120
}

fn default_suspicious_rate_limit() -> usize {
    30
}

fn default_scan_rate_limit() -> usize {
    60
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteConfig {
    #[serde(default = "default_title")]
    pub title: String,

    #[serde(default = "default_description")]
    pub description: String,

    #[serde(default)]
    pub url: String,

    #[serde(default)]
    pub author: String,

    #[serde(default)]
    pub language: String,

    #[serde(default)]
    pub favicon: Option<String>,

    #[serde(default)]
    pub social: HashMap<String, String>,
}

/// 多站点架构中的「单个站点」定义。
///
/// 一个引擎进程可托管多个独立站点（多套房子），每个站点拥有自己的：
/// - 内容目录（`content_dir`，其内部 `posts/` 存放 markdown 文章）
/// - 主题（`theme` / `themes_dir`）
/// - 站点元信息（标题、描述、作者、语言、社交链接）
/// - 可选专属 SPA 构建目录（`spa_dir`）
///
/// 解析规则（见 `Config::resolve_site`）：请求进入时按 `Host` 头匹配 `domain`，
/// 支持 `*.example.com` 通配；都不命中时回退到 `default = true` 的站点，
/// 再回退到列表第一个站点。
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SiteEntry {
    /// 站点唯一标识（slug），用于日志与目录命名。
    #[serde(default)]
    pub id: String,

    /// 匹配的主机名（Host 头，不含端口）。支持 `*.example.com` 通配前缀。
    /// 为空表示「匹配任意主机」（通常只用于单站点回退）。
    #[serde(default)]
    pub domain: String,

    /// 是否作为默认站点（Host 无匹配时的回退）。
    #[serde(default)]
    pub default: bool,

    #[serde(default = "default_title")]
    pub title: String,

    #[serde(default = "default_description")]
    pub description: String,

    #[serde(default)]
    pub url: String,

    #[serde(default)]
    pub author: String,

    #[serde(default = "default_language")]
    pub language: String,

    /// 内容根目录（文章位于 `<content_dir>/posts/`）。
    #[serde(default = "default_content_dir_for_site")]
    pub content_dir: PathBuf,

    /// 激活的主题名。
    #[serde(default = "default_theme")]
    pub theme: String,

    /// 主题目录。
    #[serde(default = "default_themes_dir")]
    pub themes_dir: PathBuf,

    /// 可选：本站专属的 SPA 构建目录（覆盖全局 `frontend/dist`）。
    #[serde(default)]
    pub spa_dir: Option<PathBuf>,

    /// 站点模板名（预设，如 `blog` / `nav`）。站点本身没有类型，模板只是一份预设：
    /// 决定前端根路径落地页与 `site new` 时复制的内容骨架。未配置时按 `blog` 处理。
    #[serde(default = "default_template")]
    pub template: String,

    /// 是否开放 `/admin` 管理入口。`None` 走默认规则：博客模板或默认站点开放。
    #[serde(default)]
    pub admin_enabled: Option<bool>,

    #[serde(default)]
    pub social: HashMap<String, String>,
}

fn default_language() -> String {
    "zh-CN".to_string()
}

fn default_content_dir_for_site() -> PathBuf {
    PathBuf::from("content")
}

fn default_template() -> String {
    "blog".to_string()
}

/// 判断给定主机名是否匹配站点的 `domain` 规则。
///
/// - 精确匹配（忽略大小写）。
/// - `*.example.com` 通配：host 等于 `example.com` 或以其为后缀。
/// - `domain` 为空：视为「匹配任意」(由调用方作为回退使用)。
pub fn site_domain_matches(domain: &str, host: &str) -> bool {
    if domain.is_empty() {
        return true;
    }
    let domain = domain.to_ascii_lowercase();
    let host = host.to_ascii_lowercase();
    if domain.starts_with("*.") {
        let base = &domain[2..]; // 去掉 "*."
        host == base || host.ends_with(&format!(".{}", base))
    } else {
        host == domain
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DatabaseConfig {
    #[serde(default = "default_db_driver")]
    pub driver: String,

    #[serde(default)]
    pub sqlite: Option<SqliteConfig>,

    #[serde(default)]
    pub postgres: Option<PostgresConfig>,

    #[serde(default)]
    pub mysql: Option<MysqlConfig>,

    #[serde(default = "default_pool_size")]
    pub pool_size: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SqliteConfig {
    pub path: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PostgresConfig {
    pub host: String,
    #[serde(default = "default_pg_port")]
    pub port: u16,
    pub database: String,
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub ssl_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MysqlConfig {
    pub host: String,
    #[serde(default = "default_mysql_port")]
    pub port: u16,
    pub database: String,
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CacheConfig {
    #[serde(default = "default_cache_driver")]
    pub driver: String,

    #[serde(default = "default_cache_ttl")]
    pub ttl: u64,

    #[serde(default)]
    pub memory: MemoryCacheConfig,

    #[serde(default)]
    pub redis: Option<RedisCacheConfig>,

    #[serde(default)]
    pub file: Option<FileCacheConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryCacheConfig {
    #[serde(default = "default_cache_capacity")]
    pub capacity: u64,
}

impl Default for MemoryCacheConfig {
    fn default() -> Self {
        Self {
            capacity: default_cache_capacity(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedisCacheConfig {
    pub url: String,
    #[serde(default = "default_redis_pool_size")]
    pub pool_size: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileCacheConfig {
    pub path: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    #[serde(default = "default_host")]
    pub host: String,

    #[serde(default = "default_port")]
    pub port: u16,

    #[serde(default)]
    pub tls: Option<TlsConfig>,

    #[serde(default)]
    pub force_https: bool,

    #[serde(default = "default_workers")]
    pub workers: usize,

    #[serde(default)]
    pub cors: CorsConfig,

    #[serde(default = "default_request_timeout")]
    pub request_timeout: u64,

    #[serde(default = "default_max_body_size")]
    pub max_body_size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TlsConfig {
    pub cert_path: PathBuf,
    pub key_path: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CdnConfig {
    #[serde(default)]
    pub enabled: bool,

    #[serde(default)]
    pub base_url: String,

    #[serde(default)]
    pub provider: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CorsConfig {
    #[serde(default)]
    pub enabled: bool,

    #[serde(default)]
    pub allowed_origins: Vec<String>,

    #[serde(default)]
    pub allowed_methods: Vec<String>,

    #[serde(default)]
    pub allowed_headers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BuildConfig {
    #[serde(default = "default_output_dir")]
    pub output_dir: PathBuf,

    #[serde(default = "default_pages_dir")]
    pub pages_dir: PathBuf,

    #[serde(default = "default_content_dir")]
    pub content_dir: PathBuf,

    #[serde(default = "default_public_dir")]
    pub public_dir: PathBuf,

    #[serde(default)]
    pub incremental: bool,

    #[serde(default = "default_concurrency")]
    pub concurrency: usize,

    #[serde(default)]
    pub image_optimization: ImageOptimizationConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ImageOptimizationConfig {
    #[serde(default)]
    pub enabled: bool,

    #[serde(default)]
    pub formats: Vec<String>,

    #[serde(default)]
    pub sizes: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ContentConfig {
    #[serde(default)]
    pub obsidian_support: bool,

    #[serde(default)]
    pub obsidian_vault_path: Option<PathBuf>,

    #[serde(default)]
    pub default_author: Option<String>,

    #[serde(default)]
    pub excerpt_length: usize,

    #[serde(default)]
    pub date_format: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ThemeConfig {
    #[serde(default = "default_theme")]
    pub active: String,

    #[serde(default = "default_themes_dir")]
    pub themes_dir: PathBuf,

    #[serde(default)]
    pub custom_settings: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PluginConfig {
    #[serde(default = "default_plugins_dir")]
    pub plugins_dir: PathBuf,

    #[serde(default)]
    pub enabled: Vec<String>,

    #[serde(default)]
    pub disabled: Vec<String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            site: default_site(),
            sites: Vec::new(),
            setup_completed: true,
            config_path: None,
            database: DatabaseConfig::default(),
            cache: CacheConfig::default(),
            server: default_server(),
            build: default_build(),
            content: ContentConfig::default(),
            theme: ThemeConfig::default(),
            plugin: PluginConfig::default(),
            gallery: GalleryConfig::default(),
            comments: CommentConfig::default(),
            cdn: CdnConfig::default(),
            scheduler: SchedulerConfig::default(),
            register: default_register(),
            smtp: default_smtp(),
            bot_protection: BotProtectionConfig::default(),
            extra: HashMap::new(),
        }
    }
}

impl Config {
    pub fn from_file(path: &std::path::Path) -> crate::Result<Self> {
        let content = std::fs::read_to_string(path)?;
        let config: Config = if path.extension().map(|e| e == "toml").unwrap_or(false) {
            toml::from_str(&content).map_err(|e| crate::Error::Config(e.to_string()))?
        } else if path.extension().map(|e| e == "json").unwrap_or(false) {
            serde_json::from_str(&content).map_err(|e| crate::Error::Config(e.to_string()))?
        } else {
            return Err(crate::Error::Config(
                "Unsupported config format. Use .toml or .json".to_string(),
            ));
        };
        let mut config = config;
        config.config_path = Some(path.to_path_buf());
        config.resolve_env_secrets();
        Ok(config)
    }

    /// 敏感凭据优先从环境变量注入。
    ///
    /// 历史遗留问题：`config.toml` 里曾明文存放 QQ 邮箱 SMTP 授权码，且该文件会被
    /// `/admin/settings/list/` 原样返回给调用方。凭据一旦写进配置文件，就会随
    /// 配置文件一起进入版本库、备份包和 API 响应。
    ///
    /// 现在约定：配置文件中敏感字段留空，真实值通过环境变量提供。
    /// 支持：SMTP_HOST / SMTP_PORT / SMTP_USERNAME / SMTP_PASSWORD / SMTP_FROM_EMAIL /
    /// SMTP_FROM_NAME / DB_PASSWORD
    pub fn resolve_env_secrets(&mut self) {
        if let Some(v) = std::env::var("SMTP_HOST").ok().filter(|v| !v.is_empty()) {
            self.smtp.host = v;
        }
        if let Ok(v) = std::env::var("SMTP_PORT") {
            if let Ok(p) = v.parse::<u16>() {
                self.smtp.port = p;
            }
        }
        if let Some(v) = std::env::var("SMTP_USERNAME").ok().filter(|v| !v.is_empty()) {
            self.smtp.username = v;
        }
        if let Some(v) = std::env::var("SMTP_PASSWORD").ok().filter(|v| !v.is_empty()) {
            self.smtp.password = v;
        }
        if let Some(v) = std::env::var("SMTP_FROM_EMAIL").ok().filter(|v| !v.is_empty()) {
            self.smtp.from_email = v;
        }
        if let Some(v) = std::env::var("SMTP_FROM_NAME").ok().filter(|v| !v.is_empty()) {
            self.smtp.from_name = v;
        }
        if let Some(v) = std::env::var("DB_PASSWORD").ok().filter(|v| !v.is_empty()) {
            if let Some(pg) = self.database.postgres.as_mut() {
                pg.password = v.clone();
            }
            if let Some(my) = self.database.mysql.as_mut() {
                my.password = v;
            }
        }
    }

    /// 保存回配置文件时，剔除由环境变量提供的凭据，避免把 env 里的秘密反向落盘。
    fn redact_env_provided_secrets(&mut self) {
        if std::env::var("SMTP_PASSWORD").is_ok() {
            self.smtp.password.clear();
        }
        if std::env::var("SMTP_USERNAME").is_ok() {
            self.smtp.username.clear();
        }
        if std::env::var("DB_PASSWORD").is_ok() {
            if let Some(pg) = self.database.postgres.as_mut() {
                pg.password.clear();
            }
            if let Some(my) = self.database.mysql.as_mut() {
                my.password.clear();
            }
        }
    }

    pub fn save_to_file(&self, path: &std::path::Path) -> crate::Result<()> {
        let mut to_save = self.clone();
        to_save.redact_env_provided_secrets();
        let content = if path.extension().map(|e| e == "toml").unwrap_or(false) {
            toml::to_string_pretty(&to_save).map_err(|e| crate::Error::Config(e.to_string()))?
        } else if path.extension().map(|e| e == "json").unwrap_or(false) {
            serde_json::to_string_pretty(&to_save)
                .map_err(|e| crate::Error::Config(e.to_string()))?
        } else {
            return Err(crate::Error::Config(
                "Unsupported config format. Use .toml or .json".to_string(),
            ));
        };
        std::fs::write(path, content)?;
        Ok(())
    }

    /// 返回当前生效的站点清单。
    ///
    /// - 若 `[[sites]]` 已配置且非空，直接使用。
    /// - 否则从遗留的 `[site]`/`[build]`/`[theme]` 推导出一个默认单站点，
    ///   保证未启用多站点时行为与旧版完全一致。
    pub fn effective_sites(&self) -> Vec<SiteEntry> {
        if !self.sites.is_empty() {
            return self.sites.clone();
        }
        vec![SiteEntry {
            id: "default".to_string(),
            domain: String::new(), // 空 domain = 匹配任意主机（回退）
            default: true,
            title: self.site.title.clone(),
            description: self.site.description.clone(),
            url: self.site.url.clone(),
            author: self.site.author.clone(),
            language: self.site.language.clone(),
            content_dir: self.build.content_dir.clone(),
            theme: self.theme.active.clone(),
            themes_dir: self.theme.themes_dir.clone(),
            spa_dir: None,
            template: default_template(),
            admin_enabled: None,
            social: self.site.social.clone(),
        }]
    }

    pub fn database_url(&self) -> String {
        match self.database.driver.as_str() {
            "sqlite" => {
                let path = self
                    .database
                    .sqlite
                    .as_ref()
                    .map(|c| c.path.clone())
                    .unwrap_or_else(|| PathBuf::from("data.db"));
                format!("sqlite://{}", path.display())
            }
            "postgres" => {
                let pg = self.database.postgres.as_ref().expect("PostgreSQL config required");
                format!(
                    "postgres://{}:{}@{}:{}/{}",
                    pg.username, pg.password, pg.host, pg.port, pg.database
                )
            }
            "mysql" => {
                let mysql = self.database.mysql.as_ref().expect("MySQL config required");
                format!(
                    "mysql://{}:{}@{}:{}/{}",
                    mysql.username, mysql.password, mysql.host, mysql.port, mysql.database
                )
            }
            _ => panic!("Unsupported database driver: {}", self.database.driver),
        }
    }
}

fn default_site() -> SiteConfig {
    SiteConfig {
        title: default_title(),
        description: default_description(),
        url: String::new(),
        author: String::new(),
        language: "zh-CN".to_string(),
        favicon: None,
        social: HashMap::new(),
    }
}

fn default_true() -> bool {
    true
}

fn default_title() -> String {
    "My Website".to_string()
}

fn default_description() -> String {
    "A website powered by molecule-engine".to_string()
}

fn default_db_driver() -> String {
    "sqlite".to_string()
}

fn default_pool_size() -> u32 {
    10
}

fn default_pg_port() -> u16 {
    5432
}

fn default_mysql_port() -> u16 {
    3306
}

fn default_cache_driver() -> String {
    "memory".to_string()
}

fn default_cache_ttl() -> u64 {
    3600
}

fn default_cache_capacity() -> u64 {
    10000
}

fn default_redis_pool_size() -> u32 {
    10
}

fn default_server() -> ServerConfig {
    ServerConfig {
        host: default_host(),
        port: default_port(),
        tls: None,
        force_https: false,
        workers: default_workers(),
        cors: CorsConfig::default(),
        request_timeout: default_request_timeout(),
        max_body_size: default_max_body_size(),
    }
}

fn default_host() -> String {
    "127.0.0.1".to_string()
}

fn default_port() -> u16 {
    3000
}

fn default_workers() -> usize {
    num_cpus::get()
}

fn default_request_timeout() -> u64 {
    30
}

fn default_max_body_size() -> usize {
    10 * 1024 * 1024
}

fn default_build() -> BuildConfig {
    BuildConfig {
        output_dir: default_output_dir(),
        pages_dir: default_pages_dir(),
        content_dir: default_content_dir(),
        public_dir: default_public_dir(),
        incremental: false,
        concurrency: num_cpus::get(),
        image_optimization: ImageOptimizationConfig::default(),
    }
}

fn default_register() -> RegisterConfig {
    RegisterConfig { enabled: true }
}

fn default_smtp() -> SmtpConfig {
    SmtpConfig {
        enabled: false,
        host: default_smtp_host(),
        port: default_smtp_port(),
        username: String::new(),
        password: String::new(),
        from_name: default_smtp_from_name(),
        from_email: String::new(),
    }
}

fn default_output_dir() -> PathBuf {
    PathBuf::from("dist")
}

fn default_pages_dir() -> PathBuf {
    PathBuf::from("src/pages")
}

fn default_content_dir() -> PathBuf {
    PathBuf::from("content")
}

fn default_public_dir() -> PathBuf {
    PathBuf::from("public")
}

fn default_concurrency() -> usize {
    num_cpus::get()
}

fn default_theme() -> String {
    "default".to_string()
}

fn default_themes_dir() -> PathBuf {
    PathBuf::from("themes")
}

fn default_plugins_dir() -> PathBuf {
    PathBuf::from("plugins")
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GalleryConfig {
    #[serde(default)]
    pub enabled: bool,

    #[serde(default)]
    pub dirs: Vec<GalleryDirConfig>,

    #[serde(default = "default_gallery_cache_ttl")]
    pub cache_ttl: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GalleryDirConfig {
    pub name: String,
    pub path: PathBuf,
    #[serde(default)]
    pub description: String,
}

fn default_gallery_cache_ttl() -> u64 {
    86400
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CommentConfig {
    #[serde(default = "default_comments_enabled")]
    pub enabled: bool,

    #[serde(default = "default_require_approval")]
    pub require_approval: bool,

    #[serde(default = "default_max_comment_length")]
    pub max_length: usize,

    #[serde(default = "default_comments_per_page")]
    pub per_page: usize,
}

fn default_comments_enabled() -> bool {
    true
}

fn default_require_approval() -> bool {
    true
}

fn default_max_comment_length() -> usize {
    1000
}

fn default_comments_per_page() -> usize {
    20
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SchedulerConfig {
    #[serde(default = "default_scheduler_enabled")]
    pub enabled: bool,

    #[serde(default = "default_backup_interval_hours")]
    pub backup_interval_hours: u64,

    /// 自动/手动整实例快照保留份数（按最新优先保留；0 表示不限制份数）
    #[serde(default = "default_backup_retention_count")]
    pub backup_retention_count: u32,

    /// 整实例快照最长保留天数（0 表示不限制天数；最新一份始终保留）
    #[serde(default = "default_backup_retention_days")]
    pub backup_retention_days: u64,

    #[serde(default = "default_cache_cleanup_interval_hours")]
    pub cache_cleanup_interval_hours: u64,

    #[serde(default = "default_stats_archive_days")]
    pub stats_archive_days: u64,
}

fn default_scheduler_enabled() -> bool {
    true
}

fn default_backup_interval_hours() -> u64 {
    24
}

fn default_backup_retention_count() -> u32 {
    7
}

fn default_backup_retention_days() -> u64 {
    30
}

fn default_cache_cleanup_interval_hours() -> u64 {
    6
}

fn default_stats_archive_days() -> u64 {
    90
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegisterConfig {
    #[serde(default = "default_register_enabled")]
    pub enabled: bool,
}

fn default_register_enabled() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmtpConfig {
    #[serde(default = "default_smtp_enabled")]
    pub enabled: bool,

    #[serde(default = "default_smtp_host")]
    pub host: String,

    #[serde(default = "default_smtp_port")]
    pub port: u16,

    #[serde(default)]
    pub username: String,

    #[serde(default)]
    pub password: String,

    #[serde(default = "default_smtp_from_name")]
    pub from_name: String,

    #[serde(default)]
    pub from_email: String,
}

fn default_smtp_enabled() -> bool {
    false
}

fn default_smtp_host() -> String {
    "smtp.qq.com".to_string()
}

fn default_smtp_port() -> u16 {
    465
}

fn default_smtp_from_name() -> String {
    "我的网站".to_string()
}
