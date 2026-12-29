use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, HeaderValue, StatusCode},
    middleware::Next,
    response::Response,
};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::RwLock;
use rand::Rng;

use crate::server::AppState;

pub struct SecurityHeaders;

impl SecurityHeaders {
    /// `https` 为 true 时才下发 HSTS：本地纯 HTTP 调试若带上 HSTS，浏览器会把
    /// 127.0.0.1 记住并强制跳 https，导致本地开发页直接打不开。
    ///
    /// CSP 收敛说明：
    ///   - script-src 去掉 `'unsafe-inline' 'unsafe-eval'`：Vite 产物只有外链 module
    ///     脚本，源码里没有 eval / new Function，React 也不依赖内联脚本；
    ///   - style-src 保留 `'unsafe-inline'`：组件大量使用 `style={{...}}` 内联样式属性，
    ///     CSP 对 style 属性没有 hash/nonce 方案；
    ///   - 其余指令用 'self' / https: / blob: 补齐 object/base-uri/frame-ancestors 等兜底。
    pub fn add_headers(response: Response, https: bool) -> Response {
        let mut res = response;
        let headers = res.headers_mut();
        headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
        headers.insert(header::X_XSS_PROTECTION, HeaderValue::from_static("1; mode=block"));
        headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("SAMEORIGIN"));
        headers.insert(header::REFERRER_POLICY, HeaderValue::from_static("strict-origin-when-cross-origin"));
        if https {
            headers.insert(header::STRICT_TRANSPORT_SECURITY, HeaderValue::from_static("max-age=31536000; includeSubDomains"));
        }
        headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "default-src 'self'; \
                 script-src 'self'; \
                 style-src 'self' 'unsafe-inline'; \
                 img-src 'self' data: blob: https:; \
                 font-src 'self' data:; \
                 connect-src 'self' https:; \
                 media-src 'self' blob: https:; \
                 frame-src 'self' https://player.bilibili.com https://www.acfun.cn https://v.qq.com https://music.163.com https://www.ixigua.com https://ixigua.com; \
                 object-src 'none'; \
                 base-uri 'self'; \
                 frame-ancestors 'self'; \
                 form-action 'self'"
            )
        );
        res
    }
}

#[derive(Clone)]
pub struct CsrfStore {
    tokens: Arc<std::sync::RwLock<HashMap<String, CsrfToken>>>,
}

struct CsrfToken {
    value: String,
    created_at: Instant,
    used: bool,
}

impl CsrfStore {
    pub fn new() -> Self {
        Self {
            tokens: Arc::new(std::sync::RwLock::new(HashMap::new())),
        }
    }

    pub fn generate(&self) -> (String, String) {
        let mut rng = rand::thread_rng();
        let token: String = (0..64)
            .map(|_| {
                const CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
                CHARS[rng.gen_range(0..CHARS.len())] as char
            })
            .collect();
        
        let id: String = (0..32)
            .map(|_| {
                const CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
                CHARS[rng.gen_range(0..CHARS.len())] as char
            })
            .collect();

        self.tokens.write().unwrap().insert(id.clone(), CsrfToken {
            value: token.clone(),
            created_at: Instant::now(),
            used: false,
        });

        (id, token)
    }

    pub fn verify(&self, id: &str, token: &str) -> bool {
        let mut tokens = self.tokens.write().unwrap();
        if let Some(csrf) = tokens.get_mut(id) {
            if !csrf.used && Instant::now().duration_since(csrf.created_at) < Duration::from_secs(3600) && csrf.value == token {
                csrf.used = true;
                return true;
            }
        }
        false
    }

    pub fn cleanup(&self) {
        let mut tokens = self.tokens.write().unwrap();
        let now = Instant::now();
        tokens.retain(|_, t| now.duration_since(t.created_at) < Duration::from_secs(3600));
    }
}

impl Default for CsrfStore {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone)]
pub struct PasswordResetStore {
    tokens: Arc<std::sync::RwLock<HashMap<String, PasswordResetData>>>,
}

#[derive(Clone)]
pub struct PasswordResetData {
    pub email: String,
    pub created_at: Instant,
}

impl PasswordResetStore {
    pub fn new() -> Self {
        Self {
            tokens: Arc::new(std::sync::RwLock::new(HashMap::new())),
        }
    }

    pub fn insert(&self, token: String, data: PasswordResetData) {
        self.tokens.write().unwrap().insert(token, data);
    }

    pub fn get(&self, token: &str) -> Option<PasswordResetData> {
        self.tokens.read().unwrap().get(token).cloned()
    }

    pub fn remove(&self, token: &str) {
        self.tokens.write().unwrap().remove(token);
    }

    pub fn cleanup(&self) {
        let mut tokens = self.tokens.write().unwrap();
        let now = Instant::now();
        tokens.retain(|_, data| now.duration_since(data.created_at) < Duration::from_secs(1800));
    }
}

impl Default for PasswordResetStore {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone)]
pub struct RateLimiter {
    requests: Arc<RwLock<HashMap<String, Vec<Instant>>>>,
    max_requests: usize,
    window_secs: u64,
}

/// 不做自伤式限流的**静态资源代理**路径前缀。
///
/// ⚠️ 这条是 2026-10-16 修「壁纸中心 0/0 张、换一批没反应」的根因。
/// 默认桶只有 30 次/60 秒，而打开壁纸中心这一个交互就会并发几十张图：
///   1 个 `/api/wallpaper-feed` + N 个 `/api/wallpaper-thumb`（网格每张缩略图一个）
///   + 点预览的 `/api/proxy-image` + 每个缩略图的下载按钮也是 `/api/proxy-image`；
/// 再叠上「换一批」每 3 秒轮询一次、最长 90 秒 = 整整 30 次，
/// **正好把配额吃干**。之后同一 IP 的所有请求全 429：
///   · 列表接口 429 → 前端 catch → 网格空（用户看到的「0 / 0 张」）
///   · 缩略图 429 → `LazyImage` 的 `onImgError` 逐张把图从列表移除 → 网格彻底空白
///   · 轮询 catch 里要等 30 tick 才解锁 → 换一批按钮 `disabled` 90 秒（"点了没反应"）
///
/// 这些端点的上游访问已被 **SSRF 域名白名单 + 落盘缓存**吸收
/// （命中缓存零网络，未命中也只打白名单内的图床），限流在这里没有任何
/// 防护收益，只有自伤。与 `/api/favicon` 同理，直接放行。
const UNLIMITED_PROXY_PATHS: &[&str] = &[
    "/api/favicon",
    "/api/wallpaper-thumb",
    "/api/proxy-image",
    "/api/feed-image",
    "/api/gallery-img",
];

/// 按路径给出 (每窗口最大请求数, 窗口秒数)。
///
/// 抽成纯函数以便单测：登录限流桶必须与真实登录路由一致，否则会静默退化成默认桶。
/// 登录路由是 `/api/auth/login`，改动路由时务必同步这里。
fn rate_bucket(path: &str, default_max: usize, default_window: u64) -> (usize, u64) {
    if path.starts_with("/login")
        || path.starts_with("/admin/login")
        || path.starts_with("/api/auth/login")
    {
        (5, 300)
    } else if path.starts_with("/api/send-email-code") {
        (3, 300)
    } else if path.starts_with("/api/comments") {
        (10, 60)
    } else if path.starts_with("/api/search") {
        (30, 60)
    } else if path.starts_with("/api/forum/chat") {
        // 聊天室轮询（约 4 秒一次）会长期命中同一路径，默认 30/60 会被打满。
        (240, 60)
    } else if path.starts_with("/api/wallpaper") {
        // ★ 壁纸列表接口放宽到 240/60。
        //   默认 30/60 的问题见 UNLIMITED_PROXY_PATHS 注释：「换一批」轮询
        //   3s × 30ticks = 30 次精准打满默认桶，之后整个壁纸中心全 429。
        //   真正的上游抓取有自己的并发/去重闸门（`FEED_REFRESHING`、
        //   anime 的 refresh 锁），放宽不会造成对上游的压力风暴。
        (240, 60)
    } else if path.starts_with("/admin/media") || path.starts_with("/admin/gallery") {
        (20, 60)
    } else if path.starts_with("/admin/") {
        (60, 60)
    } else {
        (default_max, default_window)
    }
}

/// 限流表 key 的硬上限：超过后先清空过期条目，仍超限则整表清空，避免被
/// 「每个 slug / 路径一个 key」的请求撑爆内存。
const MAX_RATE_KEYS: usize = 20_000;

/// 把含动态段的路径归一成固定 key，防止轮换 slug 绕过限流并无限增长限流表。
fn normalize_rate_path(path: &str) -> &str {
    if path.starts_with("/api/post/") {
        return "/api/post/*";
    }
    path
}

impl RateLimiter {
    pub fn new(max_requests: usize, window_secs: u64) -> Self {
        Self {
            requests: Arc::new(RwLock::new(HashMap::new())),
            max_requests,
            window_secs,
        }
    }

    pub async fn check_rate_limit(&self, key: &str) -> bool {
        let mut requests = self.requests.write().await;
        let now = Instant::now();
        let window = Duration::from_secs(self.window_secs);
        let entry = requests.entry(key.to_string()).or_insert_with(Vec::new);
        entry.retain(|&t| now.duration_since(t) < window);
        if entry.len() >= self.max_requests {
            return false;
        }
        entry.push(now);
        true
    }

    pub async fn check_endpoint_rate(&self, ip: &str, path: &str) -> bool {
        // ★ 2026-10-16：静态资源代理（favicon / 缩略图 / 图片下载 / feed 原图 /
        //   画廊图）**完全放行**。原因见 UNLIMITED_PROXY_PATHS 的注释 ——
        //   一次「打开壁纸中心」交互就会并发几十个请求，默认桶 30/60 必然自伤，
        //   导致缩略图全 429 → 前端逐张移除 → 网格空白。
        //   这些路径的上游访问已由 SSRF 白名单 + 落盘缓存收口，限流无防护收益。
        if UNLIMITED_PROXY_PATHS.iter().any(|p| path.starts_with(p)) {
            return true;
        }
        let (max_req, window) = rate_bucket(path, self.max_requests, self.window_secs);
        let key = format!("ep:{}:{}", ip, normalize_rate_path(path));
        let mut requests = self.requests.write().await;
        let now = Instant::now();
        let window = Duration::from_secs(window);
        // 防止内存被撑爆：新 key 到来且总量触顶时，先清掉窗口内已无记录的空 key；
        // 仍超限则整表清空（宁可短暂放宽限流，也不能 OOM）。
        if !requests.contains_key(&key) && requests.len() >= MAX_RATE_KEYS {
            requests.retain(|_, times| {
                times.retain(|&t| now.duration_since(t) < window);
                !times.is_empty()
            });
            if requests.len() >= MAX_RATE_KEYS {
                requests.clear();
            }
        }
        let entry = requests.entry(key).or_insert_with(Vec::new);
        entry.retain(|&t| now.duration_since(t) < window);
        if entry.len() >= max_req {
            return false;
        }
        entry.push(now);
        true
    }

    pub async fn cleanup(&self) {
        let mut requests = self.requests.write().await;
        let now = Instant::now();
        let window = Duration::from_secs(self.window_secs);
        requests.retain(|_, times| {
            times.retain(|&t| now.duration_since(t) < window);
            !times.is_empty()
        });
    }
}

pub struct LoginThrottler {
    failures: Arc<RwLock<HashMap<String, (u32, Instant)>>>,
    max_failures: u32,
    lockout_secs: u64,
}

impl Clone for LoginThrottler {
    fn clone(&self) -> Self {
        Self {
            failures: self.failures.clone(),
            max_failures: self.max_failures,
            lockout_secs: self.lockout_secs,
        }
    }
}

impl LoginThrottler {
    pub fn new(max_failures: u32, lockout_secs: u64) -> Self {
        Self {
            failures: Arc::new(RwLock::new(HashMap::new())),
            max_failures,
            lockout_secs,
        }
    }

    pub async fn record_failure(&self, key: &str) -> bool {
        let mut failures = self.failures.write().await;
        let now = Instant::now();
        let entry = failures.entry(key.to_string()).or_insert_with(|| (0, now));
        let (count, start) = *entry;
        if now.duration_since(start) > Duration::from_secs(self.lockout_secs) {
            *entry = (1, now);
            return true;
        }
        if count >= self.max_failures {
            return false;
        }
        *entry = (count + 1, start);
        true
    }

    pub async fn clear_failure(&self, key: &str) {
        let mut failures = self.failures.write().await;
        failures.remove(key);
    }

    pub async fn is_locked(&self, key: &str) -> bool {
        let failures = self.failures.read().await;
        if let Some((count, start)) = failures.get(key) {
            if *count >= self.max_failures {
                let elapsed = Instant::now().duration_since(*start);
                if elapsed < Duration::from_secs(self.lockout_secs) {
                    return true;
                }
            }
        }
        false
    }

    /// 丢弃已过锁定窗口的记录。过期条目的判定与 `is_locked`/`record_failure` 一致：
    /// 距首次失败超过 `lockout_secs` 即已解锁，无需继续驻留内存。
    pub async fn cleanup(&self) {
        let mut failures = self.failures.write().await;
        let now = Instant::now();
        failures.retain(|_, (_, start)| {
            now.duration_since(*start) < Duration::from_secs(self.lockout_secs)
        });
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BotVerdict {
    /// 普通浏览器（不额外限速，按接口级限流处理）
    Normal,
    /// 放行的主流搜索引擎（允许抓取，但按爬虫速率限速）
    AllowedBot,
    /// 明确要拦截的 AI 采集器 / 批量外链爬虫 / 无头浏览器 / 自定义封禁
    Blocked(&'static str),
    /// 声称自己是机器人，但不属于放行名单 → 按爬虫速率限速
    OtherBot,
    /// 空 UA、脚本库或伪装不完整的 UA → 按更严格的速率限速
    Suspicious,
}

#[derive(Clone)]
pub struct BotDetector {
    enabled: bool,
    custom_blocked: Vec<String>,
    allowed_bots: Vec<String>,
    suspicious_agents: Vec<String>,
}

impl BotDetector {
    pub fn new() -> Self {
        Self::from_config(&crate::config::BotProtectionConfig::default())
    }

    pub fn from_config(cfg: &crate::config::BotProtectionConfig) -> Self {
        let mut allowed_bots: Vec<String> = [
            "googlebot",
            "bingbot",
            "baiduspider",
            "yandexbot",
            "applebot",
            "duckduckbot",
            "sogou web spider",
            "360spider",
            "haosouspider",
            "msnbot",
            // AI 搜索 / 用户主动引用类抓取器：保留来自 AI 搜索的导流。
            // 注意：训练采集器（GPTBot/ClaudeBot/CCBot/Bytespider 等）仍会被下方封禁；
            // 若站长用 blocked_user_agents 显式点名，也会优先于这里被拦截。
            "oai-searchbot",
            "chatgpt-user",
            "perplexitybot",
            "perplexity-user",
            "claude-searchbot",
            "claude-user",
            "duckassistbot",
            "youbot",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        allowed_bots.extend(cfg.allowed_user_agents.iter().map(|s| s.to_lowercase()));

        let mut custom_blocked: Vec<String> = cfg
            .blocked_user_agents
            .iter()
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty())
            .collect();
        if cfg.block_ai_crawlers {
            custom_blocked.extend(
                [
                    "gptbot",
                    "ccbot",
                    "anthropic-ai",
                    "claudebot/",
                    "claude-web",
                    "google-extended",
                    "applebot-extended",
                    "bytespider",
                    "amazonbot",
                    "meta-externalagent",
                    "facebookbot",
                    "diffbot",
                ]
                .iter()
                .map(|s| s.to_string()),
            );
        }
        if cfg.block_seo_scrapers {
            custom_blocked.extend(
                [
                    "semrushbot",
                    "ahrefsbot",
                    "mj12bot",
                    "dotbot",
                    "blexbot",
                    "dataforseo",
                    "serpstatbot",
                ]
                .iter()
                .map(|s| s.to_string()),
            );
        }

        Self {
            enabled: cfg.enabled,
            custom_blocked,
            allowed_bots,
            suspicious_agents: [
                "curl",
                "wget",
                "python-requests",
                "python-urllib",
                "scrapy",
                "axios",
                "go-http-client",
                "java/",
                "libwww-perl",
                "httpclient",
                "okhttp",
                "phantomjs",
                "selenium",
                "puppeteer",
                "playwright",
                "masscan",
                "nmap",
                "zgrab",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
        }
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    /// 根据 UA 给出处置建议。顺序很重要：显式封禁优先于搜索引擎放行，
    /// 避免 `Applebot-Extended` 被 `applebot` 子串误放行。
    pub fn classify(&self, user_agent: &str) -> BotVerdict {
        if !self.enabled {
            return BotVerdict::Normal;
        }
        let ua = user_agent.to_lowercase();
        let trimmed = ua.trim();
        if trimmed.is_empty() || trimmed == "-" {
            return BotVerdict::Suspicious;
        }
        if ua.contains("headless") || ua.contains("phantom") || ua.contains("puppeteer") {
            return BotVerdict::Blocked("headless");
        }
        for pat in &self.custom_blocked {
            if ua.contains(pat) {
                return BotVerdict::Blocked("unwanted-bot");
            }
        }
        if self.allowed_bots.iter().any(|a| !a.is_empty() && ua.contains(a)) {
            return BotVerdict::AllowedBot;
        }
        if ua.contains("bot") || ua.contains("spider") || ua.contains("crawl") || ua.contains("slurp") {
            return BotVerdict::OtherBot;
        }
        let looks_like_browser = ["mozilla", "chrome", "safari", "firefox", "edg", "opera"]
            .iter()
            .any(|r| ua.contains(r));
        if !looks_like_browser || self.suspicious_agents.iter().any(|a| ua.contains(a)) {
            return BotVerdict::Suspicious;
        }
        BotVerdict::Normal
    }

    /// 旧接口保留：是否应直接拒绝。
    pub fn should_block(&self, user_agent: &str) -> bool {
        matches!(self.classify(user_agent), BotVerdict::Blocked(_))
    }

    /// 旧接口保留：是否属于需要限速的可疑 UA。
    pub fn is_suspicious(&self, user_agent: &str) -> bool {
        matches!(
            self.classify(user_agent),
            BotVerdict::OtherBot | BotVerdict::Suspicious
        )
    }
}

impl Default for BotDetector {
    fn default() -> Self {
        Self::new()
    }
}

/// 爬虫治理中间件：
/// 1. 对明确不合规/未授权采集的 UA 返回 403；
/// 2. 对放行搜索引擎、其他 bot、可疑/空 UA 分桶按 IP 限速；
/// 3. 对不是搜索引擎却高频访问不存在页面（目录扫描）的 IP 返回 429。
pub async fn check_bot_protection(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let ua = request
        .headers()
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let verdict = state.bot_detector.classify(ua);
    let client_ip = extract_client_ip(&request);
    let path = request.uri().path().to_string();

    match verdict {
        BotVerdict::Blocked(reason) => {
            tracing::debug!(reason, ua = %ua.chars().take(120).collect::<String>(), "拦截不合规爬虫");
            return Response::builder()
                .status(StatusCode::FORBIDDEN)
                .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
                .header(header::CACHE_CONTROL, "no-store")
                .body(Body::from("Forbidden: automated crawling is not allowed.\n"))
                .unwrap();
        }
        BotVerdict::AllowedBot | BotVerdict::OtherBot => {
            if !state
                .bot_limiter
                .check_rate_limit(&format!("bot:{}", client_ip))
                .await
            {
                return too_many_requests();
            }
        }
        BotVerdict::Suspicious => {
            if !state
                .suspicious_limiter
                .check_rate_limit(&format!("suspicious:{}", client_ip))
                .await
            {
                return too_many_requests();
            }
        }
        BotVerdict::Normal => {}
    }

    // 明显的目录/漏洞探测（.php/.env/wp-admin 等）直接 404 并计入扫描限流，
    // 不让 SPA fallback 返回 200（既是 soft-404 问题，也会掩盖扫描行为）。
    if verdict != BotVerdict::AllowedBot && looks_like_probe_path(&path) {
        if !state
            .scan_limiter
            .check_rate_limit(&format!("scan:{}", client_ip))
            .await
        {
            return too_many_requests();
        }
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(Body::from("Not Found\n"))
            .unwrap();
    }

    let response = next.run(request).await;
    if response.status() == StatusCode::NOT_FOUND
        && verdict != BotVerdict::AllowedBot
        && looks_like_scan_path(&path)
        && !state
            .scan_limiter
            .check_rate_limit(&format!("scan:{}", client_ip))
            .await
    {
        return too_many_requests();
    }
    response
}

fn too_many_requests() -> Response {
    Response::builder()
        .status(StatusCode::TOO_MANY_REQUESTS)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::RETRY_AFTER, "60")
        .body(Body::from("Too Many Requests\n"))
        .unwrap()
}

/// 明显的目录扫描/漏洞探测路径。
fn looks_like_probe_path(path: &str) -> bool {
    let p = path.to_lowercase();
    if p.contains("..")
        || p.contains("%2e%2e")
        || p.starts_with("/.env")
        || p.starts_with("/.git")
        || p.starts_with("/.svn")
        || p.starts_with("/.aws")
        || p.starts_with("/.ds_store")
        || p.starts_with("/.vscode")
    {
        return true;
    }
    let exts = [".php", ".asp", ".aspx", ".jsp", ".cgi", ".action", ".do"];
    if exts.iter().any(|e| p.ends_with(e)) {
        return true;
    }
    [
        "/wp-admin",
        "/wp-login",
        "/wp-content",
        "/wp-includes",
        "/wordpress",
        "/phpmyadmin",
        "/pma/",
        "/cgi-bin/",
        "/vendor/phpunit",
        "/actuator",
        "/xmlrpc",
        "/administrator",
        "/config.php",
        "/backup.sql",
    ]
    .iter()
    .any(|m| p.contains(m))
}

/// 只把「看起来是页面/目录探测」的 404 计入扫描阈值；缺图片/静态资源不算。
fn looks_like_scan_path(path: &str) -> bool {
    if path.starts_with("/assets/") || path.starts_with("/navcathi/") {
        return false;
    }
    let last = path.rsplit('/').next().unwrap_or("");
    !last.contains('.')
}

pub async fn rate_limit_middleware(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let client_ip = extract_client_ip(&request);
    let path = request.uri().path();

    if !state.rate_limiter.check_endpoint_rate(&client_ip, path).await {
        let mut response = Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .header(header::RETRY_AFTER, "60")
            .body(Body::empty())
            .unwrap();
        *response.status_mut() = StatusCode::TOO_MANY_REQUESTS;
        return response;
    }

    next.run(request).await
}

/// 解析真实客户端 IP（限流 / 封禁的键）。
///
/// ⚠️ nginx 侧是 `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`
/// ——它把 `$remote_addr` **追加**到客户端自带的 XFF 后面，所以最左边那截完全由
/// 客户端伪造。原实现取最左值，等于 `X-Forwarded-For: 1.2.3.4` 就能把限流/封禁
/// 全绕过去（每次换一个假 IP 即可）。这里只信 nginx 亲自写的那一份：
///   1) `X-Real-IP`：nginx 用 `$remote_addr` 覆盖写入，客户端无法污染；
///   2) 否则取 XFF 的**最右**项——最近的代理追加的，即 nginx 的 `$remote_addr`；
///   3) 都没有才回退 `unknown`。
pub fn extract_client_ip(request: &Request) -> String {
    if let Some(ip) = request
        .headers()
        .get("x-real-ip")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 64)
    {
        return ip.to_string();
    }
    if let Some(ip) = request
        .headers()
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.rsplit(',').next())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 64)
    {
        return ip.to_string();
    }
    "unknown".to_string()
}

pub fn extract_ip_from_request(request: &Request) -> String {
    extract_client_ip(request)
}

#[derive(Clone)]
pub struct CaptchaStore {
    codes: Arc<std::sync::RwLock<HashMap<String, CaptchaData>>>,
}

struct CaptchaData {
    answer: u8,
    created_at: Instant,
}

impl CaptchaStore {
    pub fn new() -> Self {
        Self {
            codes: Arc::new(std::sync::RwLock::new(HashMap::new())),
        }
    }

    pub fn generate(&self) -> (String, String) {
        use rand::Rng;
        let mut rng = rand::thread_rng();
        let a = rng.gen_range(0..10);
        let b = rng.gen_range(0..10);
        let answer = a + b;
        let id: String = (0..16)
            .map(|_| {
                const CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
                CHARS[rng.gen_range(0..CHARS.len())] as char
            })
            .collect();
        let question = format!("{} + {} = ?", a, b);

        self.codes.write().unwrap().insert(
            id.clone(),
            CaptchaData {
                answer,
                created_at: Instant::now(),
            },
        );

        (id, question)
    }

    pub fn verify(&self, id: &str, answer: &str) -> bool {
        let mut codes = self.codes.write().unwrap();
        if let Some(captcha) = codes.remove(id) {
            if Instant::now().duration_since(captcha.created_at) < Duration::from_secs(300) {
                return answer.parse::<u8>().map_or(false, |a| a == captcha.answer);
            }
        }
        false
    }

    pub fn cleanup(&self) {
        let mut codes = self.codes.write().unwrap();
        let now = Instant::now();
        codes.retain(|_, data| now.duration_since(data.created_at) < Duration::from_secs(300));
    }
}

impl Default for CaptchaStore {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone)]
pub struct EmailVerificationStore {
    codes: Arc<std::sync::RwLock<HashMap<String, EmailVerificationData>>>,
}

struct EmailVerificationData {
    code: String,
    email: String,
    created_at: Instant,
    verified: bool,
}

impl EmailVerificationStore {
    pub fn new() -> Self {
        Self {
            codes: Arc::new(std::sync::RwLock::new(HashMap::new())),
        }
    }

    pub fn generate_code(&self, email: &str) -> (String, String) {
        use rand::Rng;
        let mut rng = rand::thread_rng();
        let code: String = (0..6)
            .map(|_| rng.gen_range(0..10).to_string())
            .collect();
        
        let id: String = (0..16)
            .map(|_| {
                const CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
                CHARS[rng.gen_range(0..CHARS.len())] as char
            })
            .collect();

        self.codes.write().unwrap().insert(
            id.clone(),
            EmailVerificationData {
                code: code.clone(),
                email: email.to_lowercase(),
                created_at: Instant::now(),
                verified: false,
            },
        );

        (id, code)
    }

    pub fn verify(&self, id: &str, code: &str) -> Option<String> {
        let mut codes = self.codes.write().unwrap();
        if let Some(data) = codes.get_mut(id) {
            if Instant::now().duration_since(data.created_at) < Duration::from_secs(300) && data.code == code {
                data.verified = true;
                return Some(data.email.clone());
            }
        }
        None
    }

    pub fn is_verified(&self, id: &str) -> bool {
        if let Some(data) = self.codes.read().unwrap().get(id) {
            data.verified
        } else {
            false
        }
    }

    /// 同一邮箱 60 秒内只允许发一次验证码，防止邮件轰炸。
    pub fn has_recent_code(&self, email: &str, window_secs: u64) -> bool {
        let email = email.trim().to_lowercase();
        let codes = self.codes.read().unwrap();
        let now = Instant::now();
        codes.values().any(|d| {
            d.email == email
                && now.duration_since(d.created_at) < Duration::from_secs(window_secs)
        })
    }

    /// 注册时校验「验证码 + 邮箱」是否匹配；成功后立即消费（单次有效）。
    pub fn verify_for_email(&self, id: &str, code: &str, email: &str) -> bool {
        let email = email.trim().to_lowercase();
        let mut codes = self.codes.write().unwrap();
        let ok = match codes.get(id) {
            Some(data) => {
                Instant::now().duration_since(data.created_at) < Duration::from_secs(300)
                    && data.email == email
                    && data.code == code.trim()
            }
            None => false,
        };
        if ok {
            codes.remove(id);
        }
        ok
    }

    pub fn discard(&self, id: &str) {
        self.codes.write().unwrap().remove(id);
    }

    pub fn cleanup(&self) {
        let mut codes = self.codes.write().unwrap();
        let now = Instant::now();
        codes.retain(|_, data| now.duration_since(data.created_at) < Duration::from_secs(300));
    }
}

impl Default for EmailVerificationStore {
    fn default() -> Self {
        Self::new()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::Request as HttpRequest;

    fn req_with(pairs: &[(&str, &str)]) -> Request {
        let mut b = HttpRequest::builder();
        for (k, v) in pairs {
            b = b.header(*k, *v);
        }
        b.body(Body::empty()).unwrap()
    }

    #[test]
    fn client_ip_prefers_x_real_ip_over_spoofable_xff() {
        // nginx 会用 $remote_addr 覆盖写 X-Real-IP，客户端伪造的 XFF 不得影响结果
        let r = req_with(&[
            ("x-forwarded-for", "1.2.3.4"),
            ("x-real-ip", "203.0.113.7"),
        ]);
        assert_eq!(extract_client_ip(&r), "203.0.113.7");
    }

    #[test]
    fn client_ip_uses_rightmost_xff_not_client_supplied_leftmost() {
        // $proxy_add_x_forwarded_for：客户端那截在左，nginx 追加的真实 IP 在右
        let r = req_with(&[("x-forwarded-for", "6.6.6.6, 203.0.113.9")]);
        assert_eq!(extract_client_ip(&r), "203.0.113.9");
    }

    #[test]
    fn client_ip_falls_back_to_unknown() {
        assert_eq!(extract_client_ip(&req_with(&[])), "unknown");
        assert_eq!(extract_client_ip(&req_with(&[("x-real-ip", "  ")])), "unknown");
    }

    #[test]
    fn login_route_gets_strict_bucket() {
        // 真实登录路由是 /api/auth/login，必须落在 5/300 的严格桶里
        assert_eq!(rate_bucket("/api/auth/login", 30, 60), (5, 300));
        assert_eq!(rate_bucket("/login", 30, 60), (5, 300));
        assert_eq!(rate_bucket("/admin/login", 30, 60), (5, 300));
        // 非登录路径不得误入严格桶
        assert_eq!(rate_bucket("/api/auth/check", 30, 60), (30, 60));
        assert_eq!(rate_bucket("/api/posts", 30, 60), (30, 60));
    }

    #[test]
    fn wallpaper_list_buckets_are_wide_enough_for_polling() {
        // 「换一批」轮询 3s × 30 ticks = 30 次/90s，外加 11 个 feed 分类来回切，
        // 默认 30/60 必然打满 → 429 → 缩略图被前端逐张移除 → 网格空白。
        // 壁纸列表接口必须显著宽于默认桶。
        for p in [
            "/api/wallpaper-anime",
            "/api/wallpaper-hd",
            "/api/wallpaper-scenic",
            "/api/wallpaper-feed",
            "/api/wallpaper-feed-sources",
        ] {
            let (max, _w) = rate_bucket(p, 30, 60);
            assert!(max >= 120, "{} 的桶只有 {}，扛不住轮询", p, max);
        }
    }

    #[tokio::test]
    async fn cleanup_evicts_empty_keys_instead_of_leaking() {
        let rl = RateLimiter::new(30, 60);
        assert!(rl.check_endpoint_rate("1.2.3.4", "/api/posts").await);
        // 人为把所有时间戳挪到窗口之外，模拟过期
        {
            let mut map = rl.requests.write().await;
            for times in map.values_mut() {
                for t in times.iter_mut() {
                    *t = Instant::now() - Duration::from_secs(3600);
                }
            }
        }
        rl.cleanup().await;
        assert!(rl.requests.read().await.is_empty(), "过期 key 必须被移除，否则 map 无限增长");
    }

    #[test]
    fn dynamic_post_slug_shares_one_rate_bucket() {
        assert_eq!(normalize_rate_path("/api/post/abc"), "/api/post/*");
        assert_eq!(normalize_rate_path("/api/post/def"), "/api/post/*");
        assert_eq!(normalize_rate_path("/api/posts"), "/api/posts");
    }

    #[tokio::test]
    async fn static_image_proxies_are_never_rate_limited() {
        // 打开壁纸中心一次就会并发几十张缩略图 + 下载代理，
        // 这些路径一旦 429，前端 onImgError 会把整屏清空。
        let rl = RateLimiter::new(30, 60);
        for p in [
            "/api/wallpaper-thumb",
            "/api/proxy-image",
            "/api/feed-image",
            "/api/favicon",
            "/api/gallery-img",
        ] {
            for i in 0..200 {
                assert!(
                    rl.check_endpoint_rate("1.2.3.4", p).await,
                    "{} 第 {} 次被限流了",
                    p,
                    i
                );
            }
        }
    }
}
