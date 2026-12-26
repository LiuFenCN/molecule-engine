// 由 src/server/mod.rs 拆分而来：spa 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;


// ============================================================================
// Helper functions
// ============================================================================

/// 引擎项目根目录（由 `build.public_dir` 的父目录推导；通常就是当前工作目录）。
pub(super) fn project_root(state: &AppState) -> std::path::PathBuf {
    let parent = state.config.build.public_dir.parent();
    parent
        .unwrap_or_else(|| std::path::Path::new("."))
        .to_path_buf()
}

/// 模板自带的独立静态站点目录：`templates/<template>/site/`（含 index.html）。
/// 模板站点是通用简单模板；个人定制站点通过显式 `spa_dir` 指向自己的前端构建。
pub(super) fn template_site_dir(state: &AppState, site: &SiteEntry) -> Option<std::path::PathBuf> {
    let name = site.template.trim().to_ascii_lowercase();
    if !crate::server::setup::validate_setup_template_name(&name) {
        return None;
    }
    let dir = project_root(state).join("templates").join(&name).join("site");
    if dir.join("index.html").is_file() {
        Some(dir)
    } else {
        None
    }
}

/// 站点 SPA 构建目录：优先站点专属 `spa_dir`，其次模板自带静态站点
/// `templates/<template>/site`，最后回退全局 `frontend/dist`。
pub(super) fn spa_dist_dir(state: &AppState, site: &SiteEntry) -> std::path::PathBuf {
    match &site.spa_dir {
        Some(d) => d.clone(),
        None => template_site_dir(state, site)
            .unwrap_or_else(|| global_spa_dist_dir(state)),
    }
}

/// 全局默认的 `frontend/dist` 目录（供站点专属构建目录缺失时回退共享资源）。
pub(super) fn global_spa_dist_dir(state: &AppState) -> std::path::PathBuf {
    project_root(state).join("frontend").join("dist")
}

/// 当前站点可用的静态资源目录列表（按优先级）：
/// 显式 `spa_dir/assets` 或模板自带 `templates/<name>/site/assets`，再回退全局前端资源。
fn asset_dirs(state: &AppState, site: &SiteEntry) -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    if site.spa_dir.is_some() {
        dirs.push(spa_dist_dir(state, site).join("assets"));
    } else if let Some(d) = template_site_dir(state, site) {
        dirs.push(d.join("assets"));
    }
    dirs.push(global_spa_dist_dir(state).join("assets"));
    dirs
}

/// 按扩展名给出静态资源 Content-Type（站点专属 / 全局 SPA 构建产物共用）。
pub(super) fn guess_asset_mime(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "html" | "htm" => "text/html; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

/// `/assets/{*path}`：按当前站点解析 SPA 构建产物。
/// 站点配置了 `spa_dir` 时优先读该目录的 `assets/`，未命中再回退全局 `frontend/dist/assets`；
/// 路径经 `safe_join` 规范化，杜绝 `..` 穿越。
pub(super) async fn handle_spa_asset(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(path): Path<String>,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let site = state.resolve_site(&host);
    for dir in asset_dirs(&state, site) {
        if let Some(file) = crate::fs_util::safe_join(&dir, &path) {
            if file.is_file() {
                if let Ok(bytes) = tokio::fs::read(&file).await {
                    let mime = guess_asset_mime(&path);
                    let mut resp = Response::new(Body::from(bytes));
                    resp.headers_mut().insert(
                        header::CONTENT_TYPE,
                        HeaderValue::from_static(mime),
                    );
                    return resp;
                }
            }
        }
    }
    StatusCode::NOT_FOUND.into_response()
}

async fn serve_spa_index(
    _state: &AppState,
    site: &SiteEntry,
    frontend_dist: &std::path::Path,
) -> axum::response::Response {
    if let Ok(html) = tokio::fs::read_to_string(frontend_dist.join("index.html")).await {
        // 注入当前站点标题与站点信息（模板名等），使前端不再硬编码任何域名。
        let html = inject_site_title(&html, &site.title);
        let html = inject_site_boot(&html);
        let mut response = Html(html).into_response();
        response.headers_mut().insert(
            axum::http::header::CACHE_CONTROL,
            HeaderValue::from_static("no-cache"),
        );
        response
    } else {
        (StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error").into_response()
    }
}

pub(super) async fn handle_react_spa(state: &AppState, host: Option<&str>) -> axum::response::Response {
    // 解析当前站点（无 host 时回退到首个站点，用于 /admin 等全局页面）。
    let site = match host {
        Some(h) => state.resolve_site(h),
        None => state.sites.first().unwrap(),
    };

    let frontend_dist = spa_dist_dir(state, site);
    serve_spa_index(state, site, &frontend_dist).await
}



/// 从请求头取出 Host（不含端口）；缺失时返回空串（resolve_site 会回退默认站点）。
pub(super) fn host_of(headers: &HeaderMap) -> String {
    headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string()
}



/// 当前站点 boot JSON（`window.__SITE__` 的数据体）。
/// 前端据 `template` 决定落地页、据 `title` / `description` / `author` 渲染站点品牌，
/// 不再通过域名或硬编码判断站点类型。
pub(super) fn site_boot_json(site: &SiteEntry) -> String {
    let boot = serde_json::json!({
        "id": site.id,
        "title": site.title,
        "description": site.description,
        "domain": site.domain,
        "url": site.url,
        "author": site.author,
        "language": site.language,
        "template": site.template,
        "default": site.default,
    });
    // 防止 JSON 中出现 `</script>` 之类的结束标签序列
    boot.to_string().replace("</", "<\\/")
}

/// `GET /site-boot.js`：以同源外链脚本下发当前站点的 `window.__SITE__`。
/// 之前把 boot 内联写在 index.html 里，会被 CSP `script-src 'self'` 拦截，
/// 导致站点标题/模板配置全部失效；改为外链脚本后保持 CSP 严格策略且配置生效。
pub(super) async fn handle_site_boot_js(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let site = state.resolve_site(&host);
    let js = format!("window.__SITE__={};", site_boot_json(site));
    let mut resp = Response::new(Body::from(js));
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/javascript; charset=utf-8"),
    );
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache"),
    );
    resp
}

/// 在 HTML 的 `</head>` 之前插入同源启动脚本引用；真正的站点数据由 `/site-boot.js` 下发。
pub(super) fn inject_site_boot(html: &str) -> String {
    let script = "<script src=\"/site-boot.js\"></script>";
    if let Some(pos) = html.find("</head>") {
        let mut s = String::with_capacity(html.len() + script.len());
        s.push_str(&html[..pos]);
        s.push_str(script);
        s.push_str(&html[pos..]);
        return s;
    }
    html.to_string()
}



/// 将 HTML 中首个 `<title>…</title>` 替换为给定站点标题（用于多站点品牌区分）。
pub(super) fn inject_site_title(html: &str, title: &str) -> String {
    if let Some(start) = html.find("<title>") {
        if let Some(rel_end) = html[start..].find("</title>") {
            let end = start + rel_end + "</title>".len();
            let mut s = String::with_capacity(html.len());
            s.push_str(&html[..start]);
            s.push_str(&format!("<title>{}</title>", title));
            s.push_str(&html[end..]);
            return s;
        }
    }
    html.to_string()
}



pub(super) async fn handle_frontend_spa_or_404(
    State(state): State<AppState>,
    request: axum::http::Request<axum::body::Body>,
) -> impl IntoResponse {
    let path = request.uri().path();

    if path.starts_with("/api/") {
        // 未注册的 API 必须返回 JSON 404，绝不返回 SPA HTML / 初始化页。
        return (
            StatusCode::NOT_FOUND,
            [("content-type", "application/json; charset=utf-8")],
            serde_json::json!({
                "success": false,
                "code": 404,
                "error": "API not found",
                "path": path,
            })
            .to_string(),
        )
            .into_response();
    }

    // 后台入口与登录页始终走全局管理前端，不落到模板站点首页。
    // `/admin` 由上面的 nest 处理；这里兜住带尾斜杠的 `/admin/` 以及旧的 `/login/` 入口。
    if path == "/admin/" || path == "/login" || path == "/login/" {
        return handle_admin_spa(State(state), request.headers().clone())
            .await
            .into_response();
    }

    // 首次部署：所有页面入口都先进入初始化向导，不展示任何模板页面。
    if !state.config.setup_completed {
        return handle_setup_page(State(state)).await.into_response();
    }

    if path == "/articles" || path == "/articles/" {
        // Redirect /articles to /blog/articles
        Response::builder()
            .status(302)
            .header("Location", "/blog/articles")
            .body(Body::empty())
            .unwrap()
    } else if path.starts_with("/articles/") {
        // Redirect /articles/slug to /blog/article/slug
        let slug = &path["/articles/".len()..];
        let location = format!("/blog/article/{}", slug);
        Response::builder()
            .status(302)
            .header("Location", location)
            .body(Body::empty())
            .unwrap()
    } else if path.starts_with("/api/") {
        // 已在上方统一拦截，这里不会到达。
        StatusCode::NOT_FOUND.into_response()
    } else {
        let host = request
            .headers()
            .get(header::HOST)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        handle_react_spa(&state, Some(host)).await.into_response()
    }
}



pub(super) async fn handle_admin_spa(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    // 首次部署未初始化时后台入口也走初始化向导
    if !state.config.setup_completed {
        return handle_setup_page(State(state)).await;
    }
    // /admin 始终使用全局管理前端（frontend/dist），不受站点模板影响。
    // 仍按当前 Host 解析站点以注入对应站点信息。
    let site = state.resolve_site(&host_of(&headers));
    let dist = global_spa_dist_dir(&state);
    serve_spa_index(&state, site, &dist).await
}

