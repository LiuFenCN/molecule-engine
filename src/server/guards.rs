// 由 src/server/mod.rs 拆分而来：guards 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;



// ============================================================================
// Admin 鉴权中间件
// ============================================================================

pub(super) fn session_unauthorized_response(message: &str) -> Response {
    (
        StatusCode::UNAUTHORIZED,
        Json(serde_json::json!({
            "ok": false,
            "code": "UNAUTHORIZED",
            "error": message
        })),
    )
        .into_response()
}



/// 要求请求已登录：校验会话 Cookie，解析用户角色并写入请求扩展。
///
/// 修复前 `check_session()` 定义了却从未被调用，约 80 个 `/admin/*` 接口完全
/// 无鉴权：任何人都能改文章、创建管理员、读取 config.toml（含 SMTP 密码）、
/// 下载或删除备份。
pub(super) async fn require_admin_auth(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    // 注意：不能把 `&request` 传进被 await 的异步函数 —— axum 的 `Body` 不是 Sync，
    // 一旦让 `&Request` 跨越 await 点，整个中间件的 future 就不再 Send，
    // `from_fn_with_state` 会直接编译失败。这里先同步取出 token，再异步查会话。
    let username = match auth::extract_session_token(&request) {
        Some(token) => match auth::lookup_session(&state.sessions, &token).await {
            Some(u) => u,
            None => {
                return session_unauthorized_response("未登录或会话已过期，请重新登录");
            }
        },
        None => return session_unauthorized_response("未登录或会话已过期，请重新登录"),
    };

    let role = match state.user_store.get_user_by_username(&username).await {
        Some(u) => u.role,
        // 会话里的用户名在用户表里查不到（被删除或改名）时，原实现按 Admin 兜底，
        // 等于旧 cookie 自动升格为管理员。改为默认拒绝，并立刻作废这个 token。
        None => {
            if let Some(token) = auth::extract_session_token(&request) {
                auth::remove_session(&state.sessions, &token).await;
            }
            tracing::warn!("会话用户 {username} 已不存在，token 已作废");
            return session_unauthorized_response("会话已失效，请重新登录");
        }
    };

    tracing::debug!("admin 请求：用户 {} 角色 {:?}", username, role);

    request
        .extensions_mut()
        .insert(auth::AuthUser { username, role });

    next.run(request).await
}



/// 要求管理员角色。必须挂在 `require_admin_auth` 之后（依赖其写入的扩展）。
pub(super) async fn require_admin_role(request: Request, next: Next) -> Response {
    let is_admin = request
        .extensions()
        .get::<auth::AuthUser>()
        .map(|u| u.is_admin())
        .unwrap_or(false);

    if !is_admin {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "ok": false,
                "code": "FORBIDDEN",
                "error": "该操作需要管理员权限"
            })),
        )
            .into_response();
    }

    next.run(request).await
}



/// `/admin` 域名闸门。
///
/// 多站点部署下 `/admin` 只对开放后台的站点可见，其余站点一律 404（页面与接口同时关闭）：
///   - `admin_enabled = true`  → 开放
///   - `admin_enabled = false` → 关闭
///   - 未配置（None）→ 默认规则：博客模板（`template = "blog"`）或默认站点开放
///
/// 注意：这是可见性收敛，不是安全边界——真正的权限边界仍是
/// `require_admin_auth` / `require_admin_role`（登录 + 角色校验）。
/// 站点是否开放 `/admin`：显式 `admin_enabled` 优先，未配置时博客模板或默认站点开放。
pub(super) fn site_admin_allowed(site: &SiteEntry) -> bool {
    // 默认允许所有站点进入管理后台；只有配置里显式 admin_enabled = false 才关闭。
    // 此前默认只放行 blog 和 default 站点，导致 forum 等非默认站点 /admin 直接 404。
    site.admin_enabled.unwrap_or(true)
}



pub(super) async fn admin_host_gate(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let site = state.resolve_site(&host_of(request.headers()));
    let allowed = site_admin_allowed(site);
    if allowed {
        next.run(request).await
    } else {
        (
            StatusCode::NOT_FOUND,
            [("content-type", "application/json; charset=utf-8")],
            r#"{"success":false,"code":404,"error":"Not Found"}"#,
        )
            .into_response()
    }
}



/// 站点级管理：后台可切换要管理的目标站点。
///
/// 前端在 `/admin/*` 的请求头携带 `X-Site-Id: <站点 id>`；这里校验站点存在后，
/// 把 Host 改写成 `x-site.<id>`，后续所有按 Host 解析站点的处理器都会落到目标站点
/// （内容目录、data/sites/<id>/ 媒体/评论/日记/收藏、设置等）。不带该头时行为不变。
pub(super) async fn admin_site_override(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    let target = request
        .headers()
        .get("x-site-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(id) = target {
        if !id.contains('.') && state.sites.iter().any(|s| s.id == id) {
            if let Ok(value) = HeaderValue::from_str(&format!("x-site.{}", id)) {
                request.headers_mut().insert(header::HOST, value);
            }
        }
    }
    next.run(request).await
}



/// 后台站点列表（站点切换器用）。`current` 是本次请求实际命中的站点，
/// 已应用 `X-Site-Id` 覆盖。
pub(super) async fn handle_admin_sites_list(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let current = state.resolve_site(&host_of(&headers)).id.clone();
    let sites: Vec<serde_json::Value> = state
        .sites
        .iter()
        .map(|s| {
            serde_json::json!({
                "id": s.id,
                "domain": s.domain,
                "title": s.title,
                "description": s.description,
                "template": s.template,
                "default": s.default,
            })
        })
        .collect();
    Json(serde_json::json!({
        "success": true,
        "current": current,
        "sites": sites,
    }))
    .into_response()
}



/// 响应头安全中间件：统一注入 CSP / HSTS / X-Content-Type-Options 等安全头。
/// 原本 `SecurityHeaders` 已定义却从未挂载，导致安全头实际不生效。
pub(super) async fn security_headers_middleware(request: Request, next: Next) -> Response {
    // 判断本次请求是否走 HTTPS：反代 nginx 用 `X-Forwarded-Proto $scheme` 覆盖写入，
    // 直连时看 URI scheme。仅 HTTPS 才下发 HSTS。
    let is_https = request.uri().scheme_str() == Some("https")
        || request
            .headers()
            .get("x-forwarded-proto")
            .and_then(|v| v.to_str().ok())
            .map(|v| v.split(',').next().unwrap_or("").trim().eq_ignore_ascii_case("https"))
            .unwrap_or(false);
    let response = next.run(request).await;
    crate::middleware::security::SecurityHeaders::add_headers(response, is_https)
}



/// 从 Cookie 头中提取指定名称的值。
pub(super) fn cookie_value(cookie_header: &str, name: &str) -> Option<String> {
    cookie_header
        .split(';')
        .map(|s| s.trim())
        .find(|s| s.starts_with(&format!("{}=", name)))
        .map(|s| s[name.len() + 1..].to_string())
}



/// 双提交 CSRF 防护：要求不安全方法（POST/PUT/DELETE/PATCH）携带
/// `X-CSRF-Token` 请求头，且其值必须与登录时下发的 `csrf_token` Cookie 一致。
/// 跨站请求因无法设置自定义头而被拦截，同源请求由前端自动带上。
pub(super) async fn csrf_protect(request: Request, next: Next) -> Response {
    use axum::http::Method;
    let method = request.method().clone();
    if matches!(method, Method::GET | Method::HEAD | Method::OPTIONS | Method::TRACE) {
        return next.run(request).await;
    }
    let cookie_header = request
        .headers()
        .get(header::COOKIE)
        .and_then(|c| c.to_str().ok())
        .unwrap_or("");
    let cookie_token = cookie_value(cookie_header, "csrf_token");
    let header_token = request
        .headers()
        .get("X-CSRF-Token")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    match (cookie_token, header_token) {
        (Some(c), Some(h)) if !c.is_empty() && c == h => next.run(request).await,
        _ => (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "ok": false,
                "code": "CSRF",
                "error": "CSRF 校验失败，请刷新页面后重试"
            })),
        )
            .into_response(),
    }
}

