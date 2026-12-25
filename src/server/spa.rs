// 由 src/server/mod.rs 拆分而来：spa 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;


// ============================================================================
// Helper functions
// ============================================================================

/// 站点 SPA 构建目录：优先站点专属 `spa_dir`，否则回退全局 `frontend/dist`。
pub(super) fn spa_dist_dir(state: &AppState, site: &SiteEntry) -> std::path::PathBuf {
    let parent = state.config.build.public_dir.parent();
    let base = parent.unwrap_or_else(|| std::path::Path::new("."));
    match &site.spa_dir {
        Some(d) => d.clone(),
        None => base.join("frontend").join("dist"),
    }
}

/// 全局默认的 `frontend/dist` 目录（供站点专属构建目录缺失时回退共享资源）。
pub(super) fn global_spa_dist_dir(state: &AppState) -> std::path::PathBuf {
    let parent = state.config.build.public_dir.parent();
    parent
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("frontend")
        .join("dist")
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
    let mut dirs: Vec<std::path::PathBuf> = Vec::new();
    if site.spa_dir.is_some() {
        dirs.push(spa_dist_dir(&state, site).join("assets"));
    }
    dirs.push(global_spa_dist_dir(&state).join("assets"));
    for dir in dirs {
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

pub(super) async fn handle_react_spa(state: &AppState, host: Option<&str>) -> axum::response::Response {
    // 解析当前站点（无 host 时回退到首个站点，用于 /admin 等全局页面）。
    let site = match host {
        Some(h) => state.resolve_site(h),
        None => state.sites.first().unwrap(),
    };

    let frontend_dist = spa_dist_dir(state, site);

    if let Ok(html) = tokio::fs::read_to_string(frontend_dist.join("index.html")).await {
        // 注入当前站点标题与站点信息（模板名等），使前端不再硬编码任何域名。
        let html = inject_site_title(&html, &site.title);
        let html = inject_site_boot(&html, site);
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



/// 从请求头取出 Host（不含端口）；缺失时返回空串（resolve_site 会回退默认站点）。
pub(super) fn host_of(headers: &HeaderMap) -> String {
    headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string()
}



/// 将站点信息注入 HTML（`window.__SITE__`），前端据 `template` 决定落地页，
/// 不再通过域名判断站点类型。
pub(super) fn inject_site_boot(html: &str, site: &SiteEntry) -> String {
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
    // 防止 JSON 中的 `</script>` 提前闭合内联脚本
    let json = boot.to_string().replace("</", "<\\/");
    let script = format!("<script>window.__SITE__={};</script>", json);
    if let Some(pos) = html.find("</head>") {
        let mut s = String::with_capacity(html.len() + script.len());
        s.push_str(&html[..pos]);
        s.push_str(&script);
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
        // 改进1：未注册的 API 必须返回 JSON 404，绝不返回 SPA HTML。
        // 否则前端的 JSON.parse 会炸（白屏/转圈/吞异常），调试困难。
        // 注意：前端 fetch fetch 拿到 404 时 res.ok=false，res.json() 是合法的 404 JSON 不会崩。
        (
            StatusCode::NOT_FOUND,
            [("content-type", "application/json; charset=utf-8")],
            serde_json::json!({
                "success": false,
                "code": 404,
                "error": "API not found",
                // 用 serde_json 序列化：手拼字符串在路径含反斜杠/引号/控制字符时会产出非法 JSON。
                "path": path,
            })
            .to_string(),
        )
            .into_response()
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
    // /admin 页面按当前 Host 解析站点（注入对应站点信息）；已过域名闸门。
    handle_react_spa(&state, Some(&host_of(&headers))).await
}

