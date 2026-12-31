// Server module - simplified version for compilation

use axum::{
    body::Body,
    extract::{Path, Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    middleware::{self, Next},
    Json,
    response::{Html, IntoResponse, Response},
    routing::{get, patch, post},
    Router,
};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, RwLock};
use serde::Deserialize;
use tower_http::compression::CompressionLayer;

use pulldown_cmark::{html, Options, Parser};
use once_cell::sync::Lazy;
use regex::Regex;
use std::time::Instant;

// 动漫壁纸缓存：5 分钟内复用同一个列表，避免 lolicon 频繁限流时反复重试。
//
// ★ 2026-10-06 九轮整改：**动漫与 Bing 高清彻底分成两个独立缓存**。
// 原来只有一个 ANIME_CACHE，装的是「Bing UHD + lolicon + picsum」混合列表，
// 于是「动漫壁纸」分区里 16 张图有 5 张 Bing 风景照 + 10 张 picsum 随机摄影，
// 真实动漫只剩 1 张 —— 用户反馈「动漫分区根本不是动漫壁纸，我不要 bing 的壁纸」。
// 混合的原因见下面 fetch_lolicon_anime_batch 的实测数据：lolicon 横图产出率只有
// 15%，凑不满就用 Bing/picsum 补，导致「动漫」名不副实。现在宁可少几张也不掺假源。
static ANIME_CACHE: Lazy<std::sync::Mutex<Option<(Instant, Vec<serde_json::Value>)>>> =
    Lazy::new(|| std::sync::Mutex::new(None));
static BING_CACHE: Lazy<std::sync::Mutex<Option<(Instant, Vec<serde_json::Value>)>>> =
    Lazy::new(|| std::sync::Mutex::new(None));

/// ★ 2026-10-16 单源壁纸分类的内存缓存：`source_id → (时刻, 该源的累积池)`。
///
/// 每个源一个独立池，互不干扰 —— 点「樱花随机」不会把「明日方舟」的图挤掉。
/// 累积池而非单批替换：随机端点每次只给一张，单批永远填不满网格，
/// 多点几次换一批才能铺满（与 anime 主池同样的思路）。
static FEED_CACHE: Lazy<std::sync::Mutex<
    std::collections::HashMap<String, (Instant, Vec<serde_json::Value>)>,
>> = Lazy::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

/// 正在后台刷新的源 id集合，防止并发重复抓（连点「换一批」只起一个任务）。
static FEED_REFRESHING: Lazy<std::sync::Mutex<std::collections::HashSet<String>>> =
    Lazy::new(|| std::sync::Mutex::new(std::collections::HashSet::new()));

/// 导航首屏数据 `/index/all` 的处理结果缓存：(mtime, 文件长度, 已修补 src 的 JSON 字节)。
/// 原实现每次请求都 read 271KB + serde_json 解析 + 修补 + 再序列化；
/// 用 (mtime, len) 判定文件是否变化，未变化时直接回吐缓存字节。
static INDEX_ALL_CACHE: Lazy<std::sync::Mutex<Option<(std::time::SystemTime, u64, Vec<u8>)>>> =
    Lazy::new(|| std::sync::Mutex::new(None));

/// 单源池落盘上限（与anime 主池同量级，够铺满网格又不至于无限涨）。
const FEED_POOL_MAX: usize = 40;

/// ★ 2026-10-06 壁纸亮度缓存：url → (亮度, 时刻)。
///
/// 为什么必须服务端算：浏览器 canvas 画跨域图片会被标记 tainted，
/// `getImageData()` 抛 SecurityError（首屏那个 `<img>` 就是跨域直连 Bing），
/// 所以前端永远只能拿到中性回退值 0.5。
/// 同一张壁纸亮度恒定，缓存后重复访问零成本（省一次 6s 超时的外网回源）。
static WALLPAPER_BRIGHTNESS: Lazy<std::sync::Mutex<std::collections::HashMap<String, (f64, Instant)>>> =
    Lazy::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

fn markdown_to_html(md: &str) -> String {
    let mut opts = Options::empty();
    opts.insert(Options::ENABLE_STRIKETHROUGH);
    opts.insert(Options::ENABLE_TABLES);
    opts.insert(Options::ENABLE_FOOTNOTES);
    let parser = Parser::new_ext(md, opts);
    let mut html_output = String::new();
    html::push_html(&mut html_output, parser);
    html_output
}

use crate::backup::BackupService;
use crate::config::{Config, SiteEntry};
use crate::gallery::GalleryStore;
use crate::middleware::auth::{self, ActiveSessions};
use crate::middleware::security::{CaptchaStore, CsrfStore, EmailVerificationStore, PasswordResetStore};
use crate::middleware::stats::StatsLayer;
use crate::email::EmailService;
use crate::renderer::PageRenderer;
use crate::router::Router as AppRouter;

// ---- 按域拆分的子模块（P2） ----
mod spa;
mod seo;
mod guards;
mod nav;
mod media;
mod wallpaper;
mod content;
mod forum_api;
mod auth_api;
mod interactions;
mod admin;
mod nav_admin;
mod account_api;
mod setup;
mod restart;
use spa::*;
use guards::*;
use nav::*;
use media::*;
use wallpaper::*;
use content::*;
use auth_api::*;
use forum_api::*;
use interactions::*;
use admin::*;
use nav_admin::*;
use account_api::*;
use setup::*;
use restart::*;

pub struct Server {
    pub config: Arc<Config>,
    /// 生效的站点清单（来自 config.effective_sites()，启动时计算一次）。
    sites: Vec<SiteEntry>,
    router: Arc<AppRouter>,
    renderer: Arc<PageRenderer>,
    pub sessions: ActiveSessions,
    gallery_stores: HashMap<String, Arc<GalleryStore>>,
    diary_stores: HashMap<String, Arc<crate::diary::DiaryStore>>,
    collection_stores: HashMap<String, HashMap<String, Arc<crate::collection::CollectionStore>>>,
    comment_stores: HashMap<String, Arc<crate::comment::CommentStore>>,
    forum_stores: crate::forum::ForumStores,
    search_index: Arc<crate::search::SearchIndex>,
    stats_stores: HashMap<String, Arc<crate::stats::StatsStore>>,
    module_store: Arc<crate::module::ModuleStore>,
    pub rate_limiter: crate::middleware::security::RateLimiter,
    pub login_throttler: crate::middleware::security::LoginThrottler,
    pub bot_detector: crate::middleware::security::BotDetector,
    pub bot_limiter: crate::middleware::security::RateLimiter,
    pub suspicious_limiter: crate::middleware::security::RateLimiter,
    pub scan_limiter: crate::middleware::security::RateLimiter,
    pub user_store: Arc<crate::user::UserStore>,
    pub captcha_store: CaptchaStore,
    pub csrf_store: CsrfStore,
    pub email_service: Arc<EmailService>,
    pub email_verification_store: EmailVerificationStore,
    pub password_reset_tokens: PasswordResetStore,
    pub favicon_cache: Arc<RwLock<HashMap<String, (Vec<u8>, std::time::Instant)>>>,
    /// favicon 失败负缓存：domain → 失败时间。1h 内秒回 404，不再探测上游。
    pub favicon_fail_cache: Arc<RwLock<HashMap<String, std::time::Instant>>>,
    pub backup_service: Arc<BackupService>,
    pub backup_progress: Arc<RwLock<crate::backup::BackupProgress>>,
    /// moka 缓存（driver=none 时为 None）。用于收藏/日记/关于页等读取热路径。
    pub cache: Option<crate::cache::CacheRef>,
}

#[derive(Clone)]
pub struct AppState {
    pub router: Arc<AppRouter>,
    pub renderer: Arc<PageRenderer>,
    pub config: Arc<Config>,
    /// 生效的站点清单，用于按请求 Host 解析当前站点。
    pub sites: Vec<SiteEntry>,
    /// 初始化向导已提交、等待重启生效（与 config.setup_completed 配合，避免同进程刷新重复提交）。
    pub setup_pending_restart: Arc<std::sync::atomic::AtomicBool>,
    pub sessions: auth::ActiveSessions,
    pub gallery_stores: HashMap<String, Arc<GalleryStore>>,
    pub diary_stores: HashMap<String, Arc<crate::diary::DiaryStore>>,
    pub collection_stores: HashMap<String, HashMap<String, Arc<crate::collection::CollectionStore>>>,
    pub comment_stores: HashMap<String, Arc<crate::comment::CommentStore>>,
    pub forum_stores: crate::forum::ForumStores,
    pub search_index: Arc<crate::search::SearchIndex>,
    pub stats_stores: HashMap<String, Arc<crate::stats::StatsStore>>,
    pub module_store: Arc<crate::module::ModuleStore>,
    pub rate_limiter: crate::middleware::security::RateLimiter,
    pub login_throttler: crate::middleware::security::LoginThrottler,
    pub bot_detector: crate::middleware::security::BotDetector,
    pub bot_limiter: crate::middleware::security::RateLimiter,
    pub suspicious_limiter: crate::middleware::security::RateLimiter,
    pub scan_limiter: crate::middleware::security::RateLimiter,
    pub user_store: Arc<crate::user::UserStore>,
    pub captcha_store: CaptchaStore,
    pub csrf_store: CsrfStore,
    pub email_service: Arc<EmailService>,
    pub email_verification_store: EmailVerificationStore,
    pub password_reset_tokens: PasswordResetStore,
    pub favicon_cache: Arc<RwLock<HashMap<String, (Vec<u8>, std::time::Instant)>>>,
    pub favicon_fail_cache: Arc<RwLock<HashMap<String, std::time::Instant>>>,
    pub backup_service: Arc<BackupService>,
    pub backup_progress: Arc<RwLock<crate::backup::BackupProgress>>,
    /// moka 缓存（driver=none 时为 None）。用于收藏/日记/关于页等读取热路径。
    pub cache: Option<crate::cache::CacheRef>,
}

impl Server {
    pub fn new(config: Config) -> crate::Result<Self> {
        // Clone smtp config before wrapping config in Arc
        let smtp_config = crate::email::SmtpConfig {
            enabled: config.smtp.enabled,
            host: config.smtp.host.clone(),
            port: config.smtp.port,
            username: config.smtp.username.clone(),
            password: config.smtp.password.clone(),
            from_name: config.smtp.from_name.clone(),
            from_email: config.smtp.from_email.clone(),
        };

        let config = Arc::new(config);

        // 多站点：启动时把生效站点清单算好，避免每次请求重新推导。
        let sites = config.effective_sites();

        let pages_dir = config.build.pages_dir.clone();
        let router = Arc::new(AppRouter::new().with_filesystem(&pages_dir)?);

        let renderer = Arc::new(PageRenderer::new());

        let data_dir = std::path::PathBuf::from("data");
        let search_index = Arc::new(crate::search::SearchIndex::new(&data_dir));
        let module_store = Arc::new(crate::module::ModuleStore::new(&data_dir));

        // 多站点：每个站点拥有独立的 gallery/diary/collection/comment 数据目录。
        // 默认站点沿用全局 `data/`（向后兼容已有数据），其余站点隔离到 `data/sites/<id>/`。
        let mut gallery_stores: HashMap<String, Arc<GalleryStore>> = HashMap::new();
        let mut diary_stores: HashMap<String, Arc<crate::diary::DiaryStore>> = HashMap::new();
        let mut collection_stores: HashMap<String, HashMap<String, Arc<crate::collection::CollectionStore>>> = HashMap::new();
        let mut comment_stores: HashMap<String, Arc<crate::comment::CommentStore>> = HashMap::new();
        let mut forum_stores: HashMap<String, Arc<crate::forum::ForumStore>> = HashMap::new();
        let mut stats_stores: HashMap<String, Arc<crate::stats::StatsStore>> = HashMap::new();
        for site in &sites {
            let sd = site_data_dir(site);
            gallery_stores.insert(site.id.clone(), Arc::new(GalleryStore::new(&sd, config.gallery.cache_ttl)));
            diary_stores.insert(site.id.clone(), Arc::new(crate::diary::DiaryStore::new(&sd)));
            let mut cm: HashMap<String, Arc<crate::collection::CollectionStore>> = HashMap::new();
            for name in ["movies", "games", "projects", "links", "product"] {
                cm.insert(name.to_string(), Arc::new(crate::collection::CollectionStore::new(&sd, name)));
            }
            collection_stores.insert(site.id.clone(), cm);
            comment_stores.insert(site.id.clone(), Arc::new(crate::comment::CommentStore::new(&sd)));
            forum_stores.insert(site.id.clone(), Arc::new(crate::forum::ForumStore::new(&sd)));
            stats_stores.insert(site.id.clone(), Arc::new(crate::stats::StatsStore::new(&sd)));
        }
        let forum_stores = crate::forum::ForumStores::new(forum_stores);

        let rate_limiter = crate::middleware::security::RateLimiter::new(30, 60);
        let login_throttler = crate::middleware::security::LoginThrottler::new(5, 900);
        let bp = &config.bot_protection;
        let bot_detector = crate::middleware::security::BotDetector::from_config(bp);
        let bot_limiter = crate::middleware::security::RateLimiter::new(bp.bot_requests_per_minute.max(1), 60);
        let suspicious_limiter = crate::middleware::security::RateLimiter::new(bp.suspicious_requests_per_minute.max(1), 60);
        let scan_limiter = crate::middleware::security::RateLimiter::new(bp.scan_requests_per_minute.max(1), 60);
        let user_store = Arc::new(crate::user::UserStore::new(&data_dir));
        let backup_service = Arc::new(BackupService::new(std::path::Path::new(".")));
        let backup_progress = Arc::new(RwLock::new(crate::backup::BackupProgress::default()));

        Ok(Self {
            config,
            sites,
            router,
            renderer,
            sessions: auth::open_session_store(&data_dir),
            gallery_stores,
            diary_stores,
            collection_stores,
            comment_stores,
            forum_stores,
            search_index,
            stats_stores,
            module_store,
            rate_limiter,
            login_throttler,
            bot_detector,
            bot_limiter,
            suspicious_limiter,
            scan_limiter,
            user_store,
            captcha_store: CaptchaStore::new(),
            csrf_store: CsrfStore::new(),
            email_service: Arc::new(EmailService::new(smtp_config)),
            email_verification_store: EmailVerificationStore::new(),
            password_reset_tokens: PasswordResetStore::new(),
            favicon_cache: Arc::new(RwLock::new(HashMap::new())),
            favicon_fail_cache: Arc::new(RwLock::new(HashMap::new())),
            backup_service,
            backup_progress,
            cache: None,
        })
    }

    pub fn with_cache(mut self, cache: crate::cache::CacheRef) -> Self {
        self.cache = Some(cache);
        self
    }

    pub fn with_database(self, _db: crate::db::DatabaseRef) -> Self {
        self
    }

    pub fn with_theme(self, _theme: &crate::theme::Theme) -> Self {
        self
    }

    pub fn with_dev_mode(self) -> Self {
        self
    }

    pub async fn run(self) -> crate::Result<()> {
        let state = AppState {
            router: self.router.clone(),
            renderer: self.renderer.clone(),
            config: self.config.clone(),
            sites: self.sites.clone(),
            setup_pending_restart: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            sessions: self.sessions.clone(),
            gallery_stores: self.gallery_stores.clone(),
            diary_stores: self.diary_stores.clone(),
            collection_stores: self.collection_stores.clone(),
            comment_stores: self.comment_stores.clone(),
            forum_stores: self.forum_stores.clone(),
            search_index: self.search_index.clone(),
            stats_stores: self.stats_stores.clone(),
            module_store: self.module_store.clone(),
            rate_limiter: self.rate_limiter.clone(),
            login_throttler: self.login_throttler.clone(),
            bot_detector: self.bot_detector.clone(),
            bot_limiter: self.bot_limiter.clone(),
            suspicious_limiter: self.suspicious_limiter.clone(),
            scan_limiter: self.scan_limiter.clone(),
            user_store: self.user_store.clone(),
            captcha_store: self.captcha_store.clone(),
            csrf_store: self.csrf_store.clone(),
            email_service: self.email_service.clone(),
            email_verification_store: self.email_verification_store.clone(),
            password_reset_tokens: self.password_reset_tokens.clone(),
            favicon_cache: self.favicon_cache.clone(),
            favicon_fail_cache: self.favicon_fail_cache.clone(),
            backup_service: self.backup_service.clone(),
            backup_progress: self.backup_progress.clone(),
            cache: self.cache.clone(),
        };

        let _public_dir = &self.config.build.public_dir;

        // Admin API routes
        let admin_api_router = Router::new()
            .route("/sites/list/", get(handle_admin_sites_list))
            .route("/posts/list/", get(handle_admin_posts))
            .route("/posts/load/", get(handle_post_load))
            .route("/backup/list/", get(handle_admin_backup))
            .route("/stats/list/", get(handle_admin_stats))
            .route("/modules/list/", get(handle_admin_modules_json))
            .route("/changelog/list/", get(handle_admin_changelog_list))
            .route("/changelog/add/", post(handle_admin_changelog_add))
            .route("/changelog/delete/", post(handle_admin_changelog_delete))
            .route("/posts/save/", post(handle_post_save))
            .route("/posts/delete/", post(handle_post_delete))
            .route("/posts/import-doc/", post(handle_post_import_doc))
            .route("/media/album-images/", get(handle_media_album_images))
            .route("/media/delete/", post(handle_media_delete))
            .route("/media/rename/", post(handle_media_rename))
            .route("/media/replace/", post(handle_media_replace))
            .route("/media/album/rename/", post(handle_media_album_rename))
            .route("/media/album/delete/", post(handle_media_album_delete))
            .route("/media/album/create/", post(handle_media_album_create))
            .route("/media/size/refresh/", post(handle_media_size_refresh))
            .route("/media/album/upload/", post(handle_media_album_upload))
            .route("/media/all-images/", get(handle_media_all_images))
            .route("/cover/upload/", post(handle_cover_upload))
            .route("/backup/status/", get(handle_backup_status))
            .route("/assets/upload/", post(handle_asset_upload))
            .route("/assets/delete/", post(handle_asset_delete))
            .route("/gallery/import/", post(handle_gallery_import))
            .route("/gallery/import-upload/", post(handle_gallery_import_upload))
            .route("/gallery/clear-cache/", post(handle_gallery_clear_cache))
            .route("/gallery/albums/", get(handle_gallery_api_albums))
            .route("/gallery/album/{slug}", get(handle_gallery_api_images))
            .route("/diary/list/", get(handle_diary_list))
            .route("/diary/save/", post(handle_diary_save))
            .route("/diary/add/", post(handle_diary_add))
            .route("/diary/update/", post(handle_diary_update))
            .route("/diary/delete/", post(handle_diary_delete))
            .route("/diary/toggle-public/", post(handle_diary_toggle_public))
            .route("/movies/list/", get(handle_movies_list))
            .route("/movies/fetch-douban/", post(handle_movies_fetch_douban))
            .route("/games/list/", get(handle_games_list))
            .route("/games/import-obsidian/", post(handle_games_import_obsidian))
            .route("/projects/list/", get(handle_projects_list))
            .route("/links/list/", get(handle_links_list))
            .route("/products/list/", get(handle_products_list))
            // 收藏类（movies/games/projects/links/product）写接口：统一 {type} 动态路由，
            // 运行时按 Host 解析站点，落到对应 data/ 或 data/sites/<id>/ 目录。
            .route("/{type}/save/", post(handle_collection_save))
            .route("/{type}/add/", post(handle_collection_add))
            .route("/{type}/update/", post(handle_collection_update))
            .route("/{type}/delete/", post(handle_collection_delete))
            .route("/{type}/toggle-public/", post(handle_collection_toggle))
            .route("/comments/list/", get(handle_admin_comments_list))
            .route("/comments/approve/", post(handle_comments_approve))
            .route("/comments/delete/", post(handle_comments_delete))
            .route("/stats/data/", get(handle_stats_data))
            .route("/stats/realtime/", get(handle_stats_realtime))
            .route("/stats/export/", get(handle_stats_export))
            .route("/tags/list/", get(handle_tags_list))
            .route("/tags/rename/", post(handle_tags_rename))
            .route("/tags/merge/", post(handle_tags_merge))
            .route("/posts/versions/", get(handle_post_versions))
            .route("/posts/versions/restore/", post(handle_post_version_restore))
            .route("/scheduler/status/", get(handle_scheduler_status))
            .route("/sitemap/regenerate/", post(handle_sitemap_regenerate))
            .route("/api/docs/", get(handle_api_docs));

        // 高危操作：仅管理员角色可执行
        // （用户管理 / 站点设置 / 备份下载与恢复 / 站点推送）
        let admin_sensitive_router = Router::new()
            .route("/users/list/", get(handle_users_list))
            .route("/users/add/", post(handle_users_add))
            .route("/users/update/", post(handle_users_update))
            .route("/users/delete/", post(handle_users_delete))
            .route("/settings/list/", get(handle_admin_settings_json))
            .route("/settings/save/", post(handle_admin_settings_save))
            .route("/settings/upload-bg/", post(handle_upload_admin_bg))
            .route("/backup/create/", post(handle_backup_create))
            .route("/backup/download/", get(handle_backup_download))
            .route("/backup/restore/", post(handle_backup_restore_upload))
            .route("/backup/restore-file/", post(handle_backup_restore_file))
            .route("/backup/delete/", post(handle_backup_delete))
            .route("/site/export/", get(handle_admin_site_export))
            .route(
                "/site/import/",
                post(handle_admin_site_import)
                    .layer(axum::extract::DefaultBodyLimit::max(1024 * 1024 * 1024)),
            )
            .route("/restart/", post(handle_admin_restart))
            .route("/site/preview/", post(handle_admin_archive_preview).layer(
                axum::extract::DefaultBodyLimit::max(4 * 1024 * 1024 * 1024),
            ))
            .route("/instance/export/", get(handle_admin_instance_export))
            .route("/instance/import/", post(handle_admin_instance_import).layer(
                axum::extract::DefaultBodyLimit::max(4 * 1024 * 1024 * 1024),
            ))
            .route("/instance-snapshots/list/", get(handle_admin_instance_snapshots_list))
            .route("/instance-snapshots/create/", post(handle_admin_instance_snapshots_create))
            .route("/instance-snapshots/delete/", post(handle_admin_instance_snapshots_delete))
            .route("/instance-snapshots/download/", get(handle_admin_instance_snapshots_download))
            .route("/forum/overview/", get(handle_admin_forum_overview))
            .route("/forum/quest/save/", post(handle_admin_forum_quest_save))
            .route("/forum/quest/delete/", post(handle_admin_forum_quest_delete))
            .route("/forum/decoration/save/", post(handle_admin_forum_decoration_save))
            .route("/forum/decoration/delete/", post(handle_admin_forum_decoration_delete))
            .route("/forum/product/save/", post(handle_admin_forum_product_save))
            .route("/forum/product/delete/", post(handle_admin_forum_product_delete))
            .route("/forum/order/ship/", post(handle_admin_forum_order_ship))
            .route("/forum/order/mark-paid/", post(handle_admin_forum_order_mark_paid))
            .route("/forum/shop-review/delete/", post(handle_admin_forum_shop_review_delete))
            .route("/forum/rating/delete/", post(handle_admin_forum_rating_delete))
            .route("/forum/settings/save/", post(handle_admin_forum_settings_save))
            .route("/forum/site-settings/save/", post(handle_admin_forum_site_settings_save))
            .route("/nav/overview/", get(handle_admin_nav_overview))
            .route("/nav/site/save/", post(handle_admin_nav_site_save))
            .route("/nav/page/save/", post(handle_admin_nav_page_save))
            .route("/nav/page/delete/", post(handle_admin_nav_page_delete))
            .route("/nav/folder/save/", post(handle_admin_nav_folder_save))
            .route("/nav/folder/delete/", post(handle_admin_nav_folder_delete))
            .route("/nav/link/save/", post(handle_admin_nav_link_save))
            .route("/nav/link/delete/", post(handle_admin_nav_link_delete))
            .route("/site-policy/get/", get(handle_admin_site_policy_get))
            .route("/site-policy/save/", post(handle_admin_site_policy_save))
            .route("/seo/push/", post(handle_seo_push))
            .route("/scheduler/trigger/", post(handle_scheduler_trigger));

        // Admin page routes
        let admin_page_router = Router::new()
            .fallback(get(handle_admin_spa));

        // 所有 /admin/* 接口统一要求登录 + 管理员角色（layer 自内向外：角色 → 登录 → CSRF）。
        // /admin 页面路由保持公开，否则未登录时连登录页都打不开；登录后的角色门禁在前端 AdminApp。
        let admin_api_router = admin_api_router
            .merge(admin_sensitive_router)
            .layer(middleware::from_fn(require_admin_role))
            .layer(middleware::from_fn_with_state(
                state.clone(),
                require_admin_auth,
            ))
            .layer(middleware::from_fn(csrf_protect));

        let admin_router = admin_page_router
            .merge(admin_api_router)
            // 域名闸门挂最外层：先判断当前站点是否开放 /admin（见 admin_host_gate），
            // 再按 X-Site-Id 切换管理目标站点（见 admin_site_override），
            // 然后才是登录 / 角色校验。
            .layer(middleware::from_fn_with_state(
                state.clone(),
                admin_site_override,
            ))
            .layer(middleware::from_fn_with_state(
                state.clone(),
                admin_host_gate,
            ));

        // 修复（审计第二轮）：github-user-save 原挂在主路由，匿名用户即可改写 config.toml
        // （且 username 未转义 → TOML 注入/配置投毒）。改为仅管理员可调用，并配合 username 强校验。
        let heatmap_save_router = Router::new()
            .route("/api/heatmap/github-user-save", post(handle_heatmap_github_user_save))
            .layer(middleware::from_fn_with_state(
                state.clone(),
                require_admin_auth,
            ));

        // Main router
        let mut router = Router::new()
            // Navigation data endpoint
            .route("/index/all", get(handle_index_all))
            // API routes
            .route("/api/gallery/albums", get(handle_gallery_api_albums))
            .route("/api/gallery/images", get(handle_gallery_api_images))
            .route("/api/posts", get(handle_api_posts))
            .route("/api/post/{slug}", get(handle_api_post))
            .route("/api/post/{slug}/stats", get(handle_post_stats))
            .route("/api/post/{slug}/related", get(handle_related_posts))
            .route("/api/heatmap/site", get(handle_heatmap_site))
            .route("/api/heatmap/github", get(handle_heatmap_github))
            .route("/api/heatmap/github-user", get(handle_heatmap_github_user))
            .route("/api/comments/list", get(handle_comments_list))
            .route("/api/comments/add", post(handle_comments_add))
            // 统一账号中心（普通用户，与 /admin 管理后台分离）
            .route("/account", get(handle_account_page))
            .route("/account/", get(handle_account_page))
            .route("/account/assets/{file}", get(handle_account_asset))
            .route("/api/account/me", get(handle_account_me))
            .route("/api/account/profile", post(handle_account_profile))
            .route("/api/account/password", post(handle_account_password))
            .route("/api/account/logout-others", post(handle_account_logout_others))
            // 论坛：只读 + 可写 API
            .route("/api/forum/me", get(handle_forum_me))
            .route("/api/forum/me/profile", post(handle_forum_update_profile))
            .route("/api/forum/me/password", post(handle_forum_change_password))
            .route(
                "/api/forum/me/avatar",
                post(handle_forum_upload_avatar)
                    .layer(axum::extract::DefaultBodyLimit::max(3 * 1024 * 1024)),
            )
            .route("/forum-avatars/{*path}", get(handle_forum_avatar_file))
            .route("/api/forum/overview", get(handle_forum_overview))
            .route("/api/forum/tags", get(handle_forum_tags).post(handle_forum_tag_create))
            .route("/api/forum/tags/{id}", patch(handle_forum_tag_update).delete(handle_forum_tag_delete))
            .route("/api/forum/discussions", get(handle_forum_discussions).post(handle_forum_create_discussion))
            .route("/api/forum/discussions/{id}", get(handle_forum_discussion).patch(handle_forum_edit_discussion).delete(handle_forum_delete_discussion))
            .route("/api/forum/discussions/{id}/replies", post(handle_forum_reply))
            .route("/api/forum/discussions/{id}/chapters", post(handle_forum_create_chapter))
            .route(
                "/api/forum/images/upload",
                post(handle_forum_image_upload)
                    .layer(axum::extract::DefaultBodyLimit::max(6 * 1024 * 1024)),
            )
            .route("/forum-images/{*path}", get(handle_forum_image_file))
            .route("/api/forum/discussions/{id}/moderation", patch(handle_forum_moderate))
            .route("/api/forum/discussions/{id}/vote", post(handle_forum_vote_discussion))
            .route("/api/forum/posts/{id}", patch(handle_forum_edit_post).delete(handle_forum_delete_post))
            .route("/api/forum/posts/{id}/vote", post(handle_forum_vote_post))
            .route("/api/forum/posts/{id}/pin", post(handle_forum_pin_post))
            .route("/api/forum/notifications", get(handle_forum_notifications))
            .route("/api/forum/notifications/read-all", post(handle_forum_notifications_read_all))
            .route("/api/forum/notifications/{id}/read", post(handle_forum_notification_read))
            .route("/api/forum/reports", get(handle_forum_reports).post(handle_forum_create_report))
            .route("/api/forum/reports/{id}/resolve", post(handle_forum_resolve_report))
            // 论坛经济：猫猫币 / 任务 / 装扮 / 商城 / 投币
            .route("/api/forum/me/economy", get(handle_forum_economy_me))
            .route("/api/forum/quests", get(handle_forum_quests))
            .route("/api/forum/quests/claim", post(handle_forum_quest_claim_daily))
            .route(
                "/api/forum/quests/achievements/{id}/claim",
                post(handle_forum_quest_claim_achievement),
            )
            .route("/api/forum/decorations", get(handle_forum_decorations))
            .route("/api/forum/decorations/buy", post(handle_forum_buy_decoration))
            .route("/api/forum/decorations/equip", post(handle_forum_equip_decoration))
            .route("/api/forum/shop/products", get(handle_forum_shop_products))
            .route(
                "/api/forum/shop/orders",
                post(handle_forum_shop_create_order),
            )
            .route(
                "/api/forum/shop/orders/{order_no}/paid",
                post(handle_forum_shop_order_paid),
            )
            .route("/api/forum/shop/my-orders", get(handle_forum_shop_my_orders))
            .route(
                "/api/forum/shop/admin/orders",
                get(handle_forum_shop_admin_orders),
            )
            .route(
                "/api/forum/shop/admin/orders/{order_no}/ship",
                post(handle_forum_shop_admin_ship),
            )
            .route("/api/forum/shop/tip", post(handle_forum_shop_tip))
            .route("/api/forum/shop/tips", get(handle_forum_shop_tips))
            .route("/api/forum/shop/ledger", get(handle_forum_coin_ledger))
            .route("/api/forum/shop/settings", get(handle_forum_shop_settings))
            // P2-5 社区扩展
            .route("/api/forum/discussions/{id}/bookmark", post(handle_forum_bookmark_toggle))
            .route("/api/forum/me/bookmarks", get(handle_forum_bookmarks))
            .route("/api/forum/me/history", get(handle_forum_history).delete(handle_forum_history_clear))
            .route("/api/forum/me/collections", get(handle_forum_collections_list))
            .route("/api/forum/collections", post(handle_forum_collection_create))
            .route(
                "/api/forum/collections/{id}",
                get(handle_forum_collection_get)
                    .patch(handle_forum_collection_update)
                    .delete(handle_forum_collection_delete),
            )
            .route("/api/forum/collections/{id}/items", post(handle_forum_collection_add_item))
            .route(
                "/api/forum/collections/{cid}/items/{did}",
                axum::routing::delete(handle_forum_collection_remove_item),
            )
            .route(
                "/api/forum/users/{id}",
                get(handle_forum_user_profile).delete(handle_forum_delete_user),
            )
            .route("/api/forum/users/{id}/connections", get(handle_forum_user_connections))
            .route("/api/forum/users/{id}/collections", get(handle_forum_user_collections))
            .route("/api/forum/users/{id}/follow", post(handle_forum_user_follow))
            .route("/api/forum/tags/{id}/follow", post(handle_forum_tag_follow))
            .route("/api/forum/me/tag-follows", get(handle_forum_my_tag_follows))
            .route("/api/forum/me/likes", get(handle_forum_me_likes))
            .route("/api/forum/recent-users", get(handle_forum_recent_users))
            .route("/api/forum/hot-news", get(handle_forum_hot_news))
            .route("/api/forum/learn/tutorials", get(handle_forum_learn_tutorials))
            .route("/api/forum/learn/tutorials/{id}", get(handle_forum_learn_tutorial))
            .route("/api/forum/learn/tutorials/{id}/progress", post(handle_forum_learn_progress))
            .route("/api/forum/reviews/subjects", get(handle_forum_review_subjects))
            .route("/api/forum/reviews/subjects/{key}", get(handle_forum_review_subject))
            .route("/api/forum/reviews/subjects/{key}/rating", post(handle_forum_review_rate))
            .route("/api/forum/shop/reviews", get(handle_forum_shop_reviews).post(handle_forum_shop_review_create))
            .route("/api/forum/polls", get(handle_forum_polls_list).post(handle_forum_poll_create))
            .route("/api/forum/polls/{id}", get(handle_forum_poll_get))
            .route("/api/forum/polls/{id}/vote", post(handle_forum_poll_vote))
            .route("/api/forum/me/emojis", get(handle_forum_emojis_list).post(handle_forum_emoji_upload))
            .route("/api/forum/me/emojis/{id}", axum::routing::delete(handle_forum_emoji_delete))
            .route("/forum-emojis/{*path}", get(handle_forum_emoji_file))
            .route(
                "/api/forum/chat/messages",
                get(handle_forum_chat_list).post(handle_forum_chat_create),
            )
            .route("/api/forum/chat/messages/{id}", axum::routing::patch(handle_forum_chat_edit).delete(handle_forum_chat_delete))
            .route("/api/forum/chat/upload", post(handle_forum_chat_upload))
            .route("/forum-chat-images/{*path}", get(handle_forum_chat_image_file))
            .route("/api/forum/honors", get(handle_forum_honors))
            .route("/api/search", get(handle_search_api))
            .route("/api/favicon", get(handle_favicon_proxy))
            // 图片→WebP（静态/WebP 动图统一转换；壁纸上传用）
            .route("/api/to-webp", post(handle_to_webp))
            .route("/api/proxy-image", get(handle_proxy_image))
            .route("/api/wallpaper-thumb", get(handle_wallpaper_thumb))
            .route("/api/hot-search", get(handle_hot_search))
            .route("/api/weather", get(handle_weather))
            // 导航站点连通性批量检测（服务端探测，绕开浏览器 CORS 限制）
            .route("/api/nav/check-links", post(handle_nav_check_links))
            .route("/api/auth/login", post(handle_api_login))
            .route("/api/auth/register", post(handle_api_register))
            .route("/api/auth/logout", post(handle_api_logout))
            .route("/api/auth/check", get(handle_api_auth_check))
            // 首次部署初始化向导（仅 setup_completed = false 时开放）
            .route("/api/setup/status", get(handle_setup_status))
            .route("/api/setup/complete", post(handle_setup_complete))
            .route("/api/setup/restart", post(handle_setup_restart))
            .route(
                "/api/setup/preview",
                post(setup::handle_setup_preview).layer(
                    axum::extract::DefaultBodyLimit::max(1024 * 1024 * 1024),
                ),
            )
            .route(
                "/api/setup/import",
                post(setup::handle_setup_import).layer(
                    axum::extract::DefaultBodyLimit::max(4 * 1024 * 1024 * 1024),
                ),
            )
            .route("/setup", get(handle_setup_page))
            .route("/setup-assets/{*path}", get(handle_setup_asset))
            .route("/api/captcha", get(handle_captcha))
            .route("/api/csrf-token", get(handle_csrf_token))
            .route("/api/send-email-code", post(handle_send_email_code))
            // Static file routes
            .route("/gallery/{game}/", get(handle_gallery_game))
            .route("/gallery-img/{*path}", get(handle_gallery_image))
            .route("/gallery-uploads/{*path}", get(handle_gallery_upload_image))
            .route("/collection-images/{id}/{filename}", get(handle_collection_image))
            .route("/rss.xml", get(seo::handle_rss))
            .route("/feed.xml", get(seo::handle_rss))
            .route("/rss", get(seo::handle_rss))
            .route("/feed", get(seo::handle_rss))
            .route("/robots.txt", get(seo::handle_robots_txt))
            .route("/sitemap.xml", get(seo::handle_sitemap))
            .route("/navcathi/{*path}", get(handle_navcathi_static))
            .route("/images/{*path}", get(handle_navcathi_static))
            .route("/static/{*path}", get(handle_navcathi_static))
            .route("/plugins/{*path}", get(handle_navcathi_static))
            .route("/favicon.png", get(handle_navcathi_favicon))
            .route("/favicon.ico", get(handle_navcathi_favicon))
            .route("/favicon", get(handle_navcathi_favicon))
            // ★ 2026-10-05：PWA / iOS 图标路由。
            // 之前 index.html 只声明 /favicon.png，所以没暴露问题；这次补齐
            // apple-touch-icon + 192/512 后，若不注册路由它们会落到 SPA fallback
            // 返回 HTML —— 浏览器把 HTML 当图片解码必然失败（控制台报
            // "error loading dynamically imported module" 同类问题）。
            .route("/icon-192.png", get(handle_navcathi_favicon))
            .route("/icon-512.png", get(handle_navcathi_favicon))
            .route("/apple-touch-icon.png", get(handle_navcathi_favicon))
            .route("/assets/{*path}", get(handle_spa_asset))
            .route("/site-boot.js", get(handle_site_boot_js))
            // ★ 2026-11-08：彻底移除对 free.中国（free.xn--fiqs8s）上游 API 的反向代理。
            //   背景：导航数据里大量站点链接是 https://free.中国/go/?url=<base64> 的跳转
            //   包裹，点开就落到该域名的安全警告页；同时 /Api、/user、/apps.json 等代理
            //   让整个导航页依赖一个外部中国域名站点存活。
            //   现在全部改为本地静态数据源（public/navcathi/），不再有任何外部依赖：
            //     /index/*        → public/navcathi/index/*        （all.json 见 handle_index_all）
            //     /searchEngine/* → public/navcathi/searchEngine/*
            .route("/index/{*path}", get(handle_navcathi_static))
            .route("/searchEngine/{*path}", get(handle_navcathi_static))
            // API routes for data
            .route("/api/wallpaper-gallery", get(handle_wallpaper_gallery))
            .route("/api/wallpaper-anime", get(handle_wallpaper_anime))
            // ★ 2026-10-06：Bing 高清从 anime 接口拆出，避免污染「动漫壁纸」分区
            .route("/api/wallpaper-hd", get(handle_wallpaper_hd))
            .route("/api/wallpaper-scenic", get(handle_wallpaper_scenic))
            // ★ 2026-10-16：每个随机壁纸 API 一个独立分类（用户要求）。
            //   `?src=<id>` 只抓那一个源，返回体结构与 anime 一致（含 refreshing）。
            .route("/api/wallpaper-feed", get(handle_wallpaper_feed))
            // 源清单：前端启动时拉一次，保证分类 id 与后端表一致
            .route("/api/wallpaper-feed-sources", get(handle_wallpaper_feed_sources))
            // 随机壁纸源的原图本地落盘读取（token 过期后仍可用，见 handler 注释）
            .route("/api/feed-image", get(handle_feed_image))
            .route("/api/wallpaper-video", get(handle_wallpaper_video))
            .route("/api/wallpaper-animated", get(handle_wallpaper_animated))
            // 壁纸亮度：服务端算（2026-10-06）
            .route("/api/wallpaper-brightness", get(handle_wallpaper_brightness))
            .route("/api/proxy-video", get(handle_proxy_video))
            .route("/api/movies", get(handle_api_movies))
            .route("/api/games", get(handle_api_games))
            .route("/api/projects", get(handle_api_projects))
            .route("/api/links", get(handle_api_links))
            .route("/api/products", get(handle_api_products))
            .route("/api/diary", get(handle_api_diary))
            .route("/api/tags/list", get(handle_tags_list))
            // 改进5（a）：让前端 getModules() 有地方可调，从已有 ModuleStore 读
            .route("/api/modules", get(handle_api_modules))
            // 改进5（b）：让前端 getStats() 有地方可调，统计各 store 数量
            .route("/api/stats", get(handle_api_stats))
            // 改进1 配套：前端/或用户可能加尾斜杠，统一接受
            .route("/api/tags/list/", get(handle_tags_list))
            .route("/api/about", get(handle_api_about))
            .route("/api/config", get(handle_api_config))
            .nest("/admin", admin_router)
            .fallback(handle_frontend_spa_or_404);

        // 审计第二轮：github-user-save 收敛到管理员权限（见 heatmap_save_router）
        router = router.merge(heatmap_save_router);

        let addr = SocketAddr::new(
            self.config.server.host.parse().unwrap(),
            self.config.server.port,
        );

        tracing::info!("Starting server on http://{}", addr);

        // 定期清理各内存态的过期条目。这些 store 的 cleanup() 早就实现了却从未被调用，
        // 于是限流窗口、CSRF/captcha/邮件验证码、密码重置令牌、登录失败记录都会永久驻留，
        // 长期运行下随访问量缓慢增长（内存泄漏 + 陈旧条目误判）。
        {
            let state = state.clone();
            tokio::spawn(async move {
                let mut ticker = tokio::time::interval(std::time::Duration::from_secs(300));
                ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                loop {
                    ticker.tick().await;
                    state.rate_limiter.cleanup().await;
                    state.bot_limiter.cleanup().await;
                    state.suspicious_limiter.cleanup().await;
                    state.scan_limiter.cleanup().await;
                    state.login_throttler.cleanup().await;
                    auth::cleanup_sessions(&state.sessions).await;
                    state.csrf_store.cleanup();
                    state.captcha_store.cleanup();
                    state.email_verification_store.cleanup();
                    state.password_reset_tokens.cleanup();
                    // favicon 正/负缓存原来只增不减（key 来自用户可控的 ?domain=），
                    // 长期运行会被随机域名塞满内存。这里按各自 TTL 清理。
                    if let Ok(mut fc) = state.favicon_cache.write() {
                        fc.retain(|_, (_, ts)| ts.elapsed().as_secs() < 24 * 3600);
                    }
                    if let Ok(mut ff) = state.favicon_fail_cache.write() {
                        ff.retain(|k, ts| {
                            let ttl = if k.starts_with("soft:") { 3 * 60 } else { 7 * 24 * 3600 };
                            ts.elapsed().as_secs() < ttl
                        });
                    }
                    if let Ok(mut wb) = WALLPAPER_BRIGHTNESS.lock() {
                        wb.retain(|_, (_, ts)| ts.elapsed().as_secs() < 24 * 3600);
                    }
                }
            });
        }

        // 自动整实例快照：按 scheduler.backup_interval_hours 周期生成，并按保留策略清理旧快照。
        {
            let state = state.clone();
            tokio::spawn(async move {
                if !state.config.scheduler.enabled {
                    return;
                }
                // 启动后先留出一段稳定时间，避免刚重启又立刻打包。
                tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                loop {
                    if state.config.setup_completed {
                        if let Some(raw_cfg) = state.config.config_path.clone() {
                            let root = project_root(&state);
                            let cfg_path = if raw_cfg.is_absolute() {
                                raw_cfg
                            } else {
                                root.join(raw_cfg)
                            };
                            let interval_secs = state
                                .config
                                .scheduler
                                .backup_interval_hours
                                .max(1)
                                .saturating_mul(3600);
                            if state.backup_service.instance_snapshot_due(interval_secs) {
                                match state
                                    .backup_service
                                    .create_instance_snapshot(&cfg_path, "instance-auto")
                                    .await
                                {
                                    Ok((filename, size)) => {
                                        let scheduler_cfg = &state.config.scheduler;
                                        let deleted = state
                                            .backup_service
                                            .prune_instance_snapshots(
                                                scheduler_cfg.backup_retention_count,
                                                scheduler_cfg.backup_retention_days,
                                            )
                                            .unwrap_or_default();
                                        tracing::info!(
                                            "自动整实例快照完成: {}（{} 字节），按保留策略清理 {} 份旧快照",
                                            filename,
                                            size,
                                            deleted.len()
                                        );
                                    }
                                    Err(e) => {
                                        tracing::warn!("自动整实例快照失败: {e}");
                                    }
                                }
                            }
                        }
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(600)).await;
                }
            });
        }

        // 本地自重启（带 MOLECULE_RESTART_DELAY_MS 的新进程）时，旧进程退出后 Windows 可能
        // 仍短暂占用端口（残留连接/TIME_WAIT），这里重试绑定，避免刚拉起的新进程直接退出。
        let listener = if std::env::var_os("MOLECULE_RESTART_DELAY_MS").is_some() {
            let mut waited_ms = 0u64;
            loop {
                let attempt = (|| -> std::io::Result<tokio::net::TcpListener> {
                    let sock = if addr.is_ipv4() {
                        tokio::net::TcpSocket::new_v4()?
                    } else {
                        tokio::net::TcpSocket::new_v6()?
                    };
                    // Windows 上旧进程退出后端口可能处于 TIME_WAIT（os error 10048），
                    // 没有 SO_REUSEADDR 会持续数十秒到数分钟无法重新绑定。
                    sock.set_reuseaddr(true)?;
                    sock.bind(addr)?;
                    sock.listen(1024)
                })();
                match attempt {
                    Ok(l) => break l,
                    Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && waited_ms < 30_000 => {
                        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                        waited_ms += 300;
                    }
                    Err(e) => return Err(e.into()),
                }
            }
        } else {
            tokio::net::TcpListener::bind(addr).await?
        };
        let router = router
            .layer(middleware::from_fn(security_headers_middleware))
            .layer(middleware::from_fn_with_state(
                state.clone(),
                crate::middleware::auth::refresh_session_cookie_middleware,
            ))
            .layer(middleware::from_fn_with_state(
                state.clone(),
                crate::middleware::security::rate_limit_middleware,
            ))
            .layer(middleware::from_fn_with_state(
                state.clone(),
                crate::middleware::security::check_bot_protection,
            ))
            .layer(StatsLayer::new(state.clone()))
            // 响应压缩放在最外层：覆盖全部路由（含 ServeDir 静态资源、SSR 页面、API JSON）。
            // 前端 bundle 约 2MB，gzip 后约 500KB。本项目无 SSE/流式响应，压缩不会产生缓冲问题。
            .layer(CompressionLayer::new())
            .with_state(state);
        axum::serve(listener, router).await?;

        Ok(())
    }
}

// ============================================================================
// AppState 辅助方法
// ============================================================================

impl AppState {
    /// 按请求 Host 头解析当前应服务的站点。
    ///
    /// 优先匹配 `domain`（精确或 `*.` 通配，忽略端口与大小写）；未命中则回退到
    /// `default = true` 的站点，再回退到列表首站点。`sites` 由
    /// `config.effective_sites()` 保证至少包含一个站点，故不会越界。
    pub fn resolve_site(&self, host: &str) -> &SiteEntry {
        let host = host.split(':').next().unwrap_or(host);
        // 站点级管理：后台请求携带 X-Site-Id 时，admin_site_override 会把 Host
        // 改写成 `x-site.<id>` 指向目标站点，这里按 id 直接命中。
        if let Some(id) = host.strip_prefix("x-site.") {
            if let Some(site) = self.sites.iter().find(|s| s.id == id) {
                return site;
            }
        }
        for site in &self.sites {
            if !site.domain.is_empty() && crate::config::site_domain_matches(&site.domain, host) {
                return site;
            }
        }
        self.sites
            .iter()
            .find(|s| s.default)
            .or_else(|| self.sites.first())
            .unwrap()
    }

    /// 返回指定 Host 对应站点的文章目录（`<content_dir>/posts`）。
    pub fn posts_dir(&self, host: &str) -> std::path::PathBuf {
        self.resolve_site(host).content_dir.join("posts")
    }
}

/// 站点专属数据目录：默认站点沿用全局 `data/`（向后兼容已有数据），
/// 其余站点隔离到 `data/sites/<id>/`，实现「多套房子」下的媒体/相册/日记/收藏独立。
/// 收藏类名称白名单与别名归一化（见 `Server::new` 中注册的 5 个 store）。
fn normalize_collection_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "movies" => Some("movies"),
        "games" => Some("games"),
        "projects" => Some("projects"),
        "links" => Some("links"),
        "product" | "products" => Some("product"),
        _ => None,
    }
}

fn site_data_dir(site: &SiteEntry) -> std::path::PathBuf {
    if site.default {
        std::path::PathBuf::from("data")
    } else {
        std::path::PathBuf::from("data").join("sites").join(&site.id)
    }
}

impl AppState {
    /// 返回指定 Host 对应站点的画廊存储（gallery.json + gallery-uploads）。
    pub fn gallery_store(&self, host: &str) -> Arc<GalleryStore> {
        let site = self.resolve_site(host);
        self.gallery_stores
            .get(&site.id)
            .cloned()
            .unwrap_or_else(|| self.gallery_stores.values().next().cloned().unwrap())
    }

    /// 返回指定 Host 对应站点的日记存储。
    pub fn diary_store(&self, host: &str) -> Arc<crate::diary::DiaryStore> {
        let site = self.resolve_site(host);
        self.diary_stores
            .get(&site.id)
            .cloned()
            .unwrap_or_else(|| self.diary_stores.values().next().cloned().unwrap())
    }

    /// 返回指定 Host 对应站点的收藏类存储（movies/games/projects/links/product）。
    /// 收藏类的路由名归一化：前端管理台用 `products`，历史上后端 store 又叫 `product`。
    /// 不在白名单里的 `{type}` 必须返回 None（调用方回 400），不能落进任何 store —— 否则
    /// `/admin/anything/delete/` 这样的请求会一路走到 `unwrap()` 直接把进程打崩。
    pub fn collection_store(&self, host: &str, name: &str) -> Arc<crate::collection::CollectionStore> {
        let kind = normalize_collection_kind(name).unwrap_or("movies");
        let site = self.resolve_site(host);
        self.collection_stores
            .get(&site.id)
            .and_then(|m| m.get(kind).cloned())
            .or_else(|| {
                self.collection_stores
                    .values()
                    .next()
                    .and_then(|m| m.get(kind).cloned())
            })
            // 兜底：取任意一个已注册的 store，绝不 panic。
            .or_else(|| {
                self.collection_stores
                    .values()
                    .next()
                    .and_then(|m| m.values().next().cloned())
            })
            .expect("collection_stores is never empty")
    }

    /// 返回指定 Host 对应站点的评论存储（评论依附于各站点的文章，需按站隔离）。
    pub fn comment_store(&self, host: &str) -> Arc<crate::comment::CommentStore> {
        let site = self.resolve_site(host);
        self.comment_stores
            .get(&site.id)
            .cloned()
            .unwrap_or_else(|| self.comment_stores.values().next().cloned().unwrap())
    }

    /// 返回指定 Host 对应站点的论坛存储（forum.db，懒加载）。
    pub fn forum_store(&self, host: &str) -> Arc<crate::forum::ForumStore> {
        let site = self.resolve_site(host);
        self.forum_stores.get(&site.id)
    }

    pub fn stats_store(&self, host: &str) -> Arc<crate::stats::StatsStore> {
        let site = self.resolve_site(host);
        self.stats_stores
            .get(&site.id)
            .cloned()
            .unwrap_or_else(|| self.stats_stores.values().next().cloned().unwrap())
    }

    /// 站点专属的画廊上传目录（用于静态资源路由按 Host 隔离）。
    pub fn gallery_uploads_dir(&self, host: &str) -> std::path::PathBuf {
        site_data_dir(self.resolve_site(host)).join("gallery-uploads")
    }

    /// 站点专属的收藏图片目录（用于静态资源路由按 Host 隔离）。
    pub fn collection_images_dir(&self, host: &str) -> std::path::PathBuf {
        site_data_dir(self.resolve_site(host)).join("collection-images")
    }

    /// 站点专属的论坛用户头像目录（P2-3 个人资料上传）。
    pub fn forum_avatars_dir(&self, host: &str) -> std::path::PathBuf {
        site_data_dir(self.resolve_site(host)).join("forum-avatars")
    }
    pub fn forum_emojis_dir(&self, host: &str) -> std::path::PathBuf {
        site_data_dir(self.resolve_site(host)).join("forum-emojis")
    }
    pub fn forum_chat_images_dir(&self, host: &str) -> std::path::PathBuf {
        site_data_dir(self.resolve_site(host)).join("forum-chat-images")
    }
    pub fn forum_post_images_dir(&self, host: &str) -> std::path::PathBuf {
        site_data_dir(self.resolve_site(host)).join("forum-images")
    }
}

// ============================================================================
// moka 业务缓存：收藏 / 日记 / 关于页 的读取走缓存，写入时显式失效
// ============================================================================

impl AppState {
    /// 集合类（movies/games/projects/links/product）读取走 moka 缓存，命中即免磁盘 IO。
    /// 写入接口（handle_collection_*）会调用 [`invalidate_collection`] 主动失效。
    pub async fn cached_collection(&self, host: &str, kind: &str) -> serde_json::Value {
        let key = format!("col:{}:{}", self.resolve_site(host).id, kind);
        if let Some(cache) = &self.cache {
            if let Ok(Some(v)) = cache.get::<serde_json::Value>(&key).await {
                return v;
            }
        }
        let items = self.collection_store(host, kind).get_all_items().await;
        let payload = serde_json::json!({ "items": items, "success": true });
        if let Some(cache) = &self.cache {
            let _ = cache
                .set(&key, &payload, Some(std::time::Duration::from_secs(300)))
                .await;
        }
        payload
    }

    pub async fn invalidate_collection(&self, host: &str, kind: &str) {
        if let Some(cache) = &self.cache {
            let key = format!("col:{}:{}", self.resolve_site(host).id, kind);
            let _ = cache.delete(&key).await;
        }
    }

    /// 公开日记列表走 moka 缓存；写入接口（handle_diary_*）调用 [`invalidate_diary`] 失效。
    pub async fn cached_diary(&self, host: &str) -> serde_json::Value {
        let key = format!("diary:{}", self.resolve_site(host).id);
        if let Some(cache) = &self.cache {
            if let Ok(Some(v)) = cache.get::<serde_json::Value>(&key).await {
                return v;
            }
        }
        let entries = self.diary_store(host).get_public_entries().await;
        let payload = serde_json::json!({ "entries": entries, "success": true });
        if let Some(cache) = &self.cache {
            let _ = cache
                .set(&key, &payload, Some(std::time::Duration::from_secs(300)))
                .await;
        }
        payload
    }

    pub async fn invalidate_diary(&self, host: &str) {
        if let Some(cache) = &self.cache {
            let key = format!("diary:{}", self.resolve_site(host).id);
            let _ = cache.delete(&key).await;
        }
    }

    /// 关于页（content/about.md → HTML）走 moka 缓存，避免每次请求重新读文件 + 渲染 Markdown。
    pub async fn cached_about(&self) -> serde_json::Value {
        const KEY: &str = "about:page";
        if let Some(cache) = &self.cache {
            if let Ok(Some(v)) = cache.get::<serde_json::Value>(KEY).await {
                return v;
            }
        }
        let payload = read_about_page();
        // 仅缓存成功读取，文件缺失不缓存（下次请求会重试）。
        if payload
            .get("success")
            .and_then(|b| b.as_bool())
            .unwrap_or(false)
        {
            if let Some(cache) = &self.cache {
                let _ = cache
                    .set(KEY, &payload, Some(std::time::Duration::from_secs(600)))
                    .await;
            }
        }
        payload
    }
}

/// 读取并渲染关于页 Markdown（与前端展示一致的前置/正文切分）。
fn read_about_page() -> serde_json::Value {
    let file_path = std::path::PathBuf::from("content/about.md");
    match std::fs::read_to_string(&file_path) {
        Ok(content) => {
            let title = content
                .lines()
                .find(|l| l.starts_with("title:"))
                .and_then(|l| l.splitn(2, ':').nth(1))
                .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
                .unwrap_or_else(|| "关于".to_string());
            let body = content
                .lines()
                .skip_while(|l| !l.starts_with("---"))
                .skip(1)
                .skip_while(|l| !l.starts_with("---"))
                .skip(1)
                .collect::<Vec<_>>()
                .join("\n");
            let html_body = markdown_to_html(&body);
            serde_json::json!({ "title": title, "content": html_body, "success": true })
        }
        Err(_) => serde_json::json!({ "error": "About page not found", "success": false }),
    }
}

 #[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collection_kind_whitelist_and_alias() {
        // 前端管理台传 products，后端 store 注册名是 product —— 必须归一到同一个
        assert_eq!(normalize_collection_kind("products"), Some("product"));
        assert_eq!(normalize_collection_kind("product"), Some("product"));
        for ok in ["movies", "games", "projects", "links"] {
            assert_eq!(normalize_collection_kind(ok), Some(ok));
        }
        // 其余任意 {type} 必须被拒绝，绝不能让 collection_store 走到 panic
        for bad in ["modules", "diary", "anything", "", "..", "product s"] {
            assert_eq!(normalize_collection_kind(bad), None, "{bad:?} 不应通过白名单");
        }
    }

    #[test]
    fn settings_save_preserves_comments_and_updates_values() {
        let src = r#"# 顶部说明
[site]
title = "旧标题" # 行内注释

# 多站点说明段落
[[sites]]
id = "blog"
domain = "blog.cathi.cn"

[server]
port = 3002
"#;
        let mut doc: toml_edit::DocumentMut = src.parse().unwrap();
        set_toml_dotted(doc.as_table_mut(), &["site", "title"], &serde_json::json!("新标题"));
        set_toml_dotted(doc.as_table_mut(), &["server", "port"], &serde_json::json!(3003));
        set_toml_dotted(doc.as_table_mut(), &["newtable", "flag"], &serde_json::json!(true));
        set_toml_dotted(doc.as_table_mut(), &["server", "cors", "allowed_origins"], &serde_json::json!(["https://a.example"]));
        let out = doc.to_string();
        // 注释（顶部 / 行内 / 多站点说明）必须原样保留
        assert!(out.contains("# 顶部说明"), "{out}");
        assert!(out.contains("# 行内注释"), "{out}");
        assert!(out.contains("# 多站点说明段落"), "{out}");
        assert!(out.contains("[[sites]]"), "{out}");
        // 值必须被正确更新
        assert!(out.contains("title = \"新标题\""), "{out}");
        assert!(out.contains("port = 3003"), "{out}");
        assert!(out.contains("flag = true"), "{out}");
        assert!(out.contains("allowed_origins = [\"https://a.example\"]"), "{out}");
    }

    #[test]
    fn site_settings_save_targets_only_selected_site() {
        let src = r#"# 顶部说明
[site]
title = "全局旧标题"
favicon = "/global.ico"

[[sites]]
id = "nav"
title = "导航旧标题" # 站点行内注释
social = { qq = "10001" }
template = "nav"

[[sites]]
id = "blog"
title = "博客标题"
template = "blog"
"#;
        let mut doc: toml_edit::DocumentMut = src.parse().unwrap();
        assert!(set_site_entry_value(&mut doc, "nav", &["title"], &serde_json::json!("导航新标题")));
        assert!(set_site_entry_value(&mut doc, "nav", &["social", "qq"], &serde_json::json!("20002")));
        assert!(set_site_entry_value(&mut doc, "nav", &["social", "wx"], &serde_json::json!("navwx")));
        assert!(!set_site_entry_value(&mut doc, "nope", &["title"], &serde_json::json!("x")));
        let out = doc.to_string();
        assert!(out.contains("# 顶部说明") && out.contains("# 站点行内注释"), "{out}");
        assert!(out.contains("title = \"导航新标题\""), "{out}");
        assert!(out.contains("qq = \"20002\""), "{out}");
        assert!(out.contains("wx = \"navwx\""), "{out}");

        // 解析结果校验：全局 [site] 与另一个站点不受影响
        let parsed: toml::Value = toml::from_str(&out).unwrap();
        assert_eq!(parsed["site"]["title"].as_str(), Some("全局旧标题"));
        assert_eq!(parsed["sites"][0]["title"].as_str(), Some("导航新标题"));
        assert_eq!(parsed["sites"][1]["title"].as_str(), Some("博客标题"));

        // 读取侧：站点 overlay 必须清掉全局 site.* 残留（如 favicon），只保留当前站点元信息
        let mut settings = flatten_settings(&parsed);
        let mut nav = SiteEntry {
            id: "nav".into(),
            domain: "nav.example.com".into(),
            title: "导航新标题".into(),
            template: "nav".into(),
            admin_enabled: Some(true),
            ..Default::default()
        };
        nav.social.insert("qq".into(), "20002".into());
        apply_site_settings_overlay(&mut settings, &nav);
        assert!(!settings.contains_key("site.favicon"), "不应串入全局 site.favicon");
        assert_eq!(settings["site.title"].as_str(), Some("导航新标题"));
        assert_eq!(settings["site.domain"].as_str(), Some("nav.example.com"));
        assert_eq!(settings["site.template"].as_str(), Some("nav"));
        assert_eq!(settings["site.admin_enabled"].as_bool(), Some(true));
        assert_eq!(settings["site.social.qq"].as_str(), Some("20002"));
    }

    #[test]
    fn spa_asset_mime_guesses_by_extension() {
        assert_eq!(guess_asset_mime("assets/index-abc.js"), "text/javascript; charset=utf-8");
        assert_eq!(guess_asset_mime("assets/app.CSS"), "text/css; charset=utf-8");
        assert_eq!(guess_asset_mime("font.woff2"), "font/woff2");
        assert_eq!(guess_asset_mime("model.glb"), "model/gltf-binary");
        assert_eq!(guess_asset_mime("noext"), "application/octet-stream");
    }

    #[test]
    fn site_admin_gate_rules() {
        let mut s = SiteEntry {
            id: "x".into(),
            template: "nav".into(),
            ..Default::default()
        };
        // 未配置 admin_enabled：导航模板且非默认站点 → 关闭
        assert!(!site_admin_allowed(&s));
        // 默认站点 → 开放
        s.default = true;
        assert!(site_admin_allowed(&s));
        // 博客模板 → 开放
        s.default = false;
        s.template = "blog".into();
        assert!(site_admin_allowed(&s));
        // 显式 false 覆盖一切
        s.admin_enabled = Some(false);
        assert!(!site_admin_allowed(&s));
        // 显式 true 让导航站也能开后台
        s.template = "nav".into();
        s.admin_enabled = Some(true);
        assert!(site_admin_allowed(&s));
    }

    #[test]
    fn spa_boot_injection_carries_template_and_escapes_script() {
        let site = SiteEntry {
            id: "nav".into(),
            title: "导</script><b>x</b>".into(),
            template: "nav".into(),
            ..Default::default()
        };
        let html = "<html><head><title>t</title></head><body></body></html>";
        let out = inject_site_boot(html);
        // boot 改由同源外链脚本下发，避免被 CSP script-src 'self' 拦截
        assert!(out.contains("<script src=\"/site-boot.js\"></script>"));
        assert!(out.find("site-boot.js").unwrap() < out.find("</head>").unwrap());
        // JSON 里的结束标签序列必须转义
        let json = site_boot_json(&site);
        assert!(json.contains("\"template\":\"nav\""));
        assert!(!json.contains("</script>"));
        assert!(json.contains("<\\/script>"));
    }
}
