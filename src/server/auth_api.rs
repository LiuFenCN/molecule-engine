// 由 src/server/mod.rs 拆分而来：auth_api 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;

// ============================================================================
// Auth handlers
// ============================================================================

pub(super) async fn handle_api_login(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(form): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let username = form.get("username").and_then(|v| v.as_str()).unwrap_or_default().trim().to_string();
    let password = form.get("password").and_then(|v| v.as_str()).unwrap_or_default().to_string();

    if state.login_throttler.is_locked(&username).await {
        return Json(serde_json::json!({"ok": false, "error": "登录失败次数过多"})).into_response();
    }

    // 只认 user_store：原先这里有一条「user_store 为空就用内置 admin/admin123」的
    // 兜底通道，配合 UserStore 的自动建号，等于线上任何时候都可能存在弱口令管理员。
    let Some(user) = state.user_store.authenticate(&username, &password).await else {
        state.login_throttler.record_failure(&username).await;
        return Json(serde_json::json!({"ok": false, "error": "用户名或密码错误"})).into_response();
    };

    // 站点级登录策略：个人博客默认仅管理员可登录，普通用户账号仍可登录论坛等开放站点。
    let site = state.resolve_site(&host_of(&headers));
    let policy = crate::site_policy::load(site);
    if policy.login_mode == "admin_only" && !user.role.can_manage_users() {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"ok": false, "error": "本站仅站主可登录"})),
        )
            .into_response();
    }

    state.login_throttler.clear_failure(&username).await;
    let token = auth::generate_session_token();
    // 用账号的规范用户名写会话，避免用户用邮箱登录后会话里存的是邮箱、后续查不到账号。
    auth::insert_session(&state.sessions, &token, &user.username).await;

    let force_https = state.config.server.force_https;
    let cookie = auth::session_cookie(&token, force_https);
    // 双提交 CSRF：下发可被 JS 读取的 csrf_token Cookie，前端需在
    // 不安全请求中通过 X-CSRF-Token 头回传相同值（见 csrf_protect 中间件）。
    let csrf_token = auth::generate_session_token();
    let mut csrf_cookie = format!("csrf_token={}; Path=/; SameSite=Lax", csrf_token);
    if force_https {
        csrf_cookie.push_str("; Secure");
    }
    let mut resp = Json(serde_json::json!({"ok": true})).into_response();
    if let Ok(value) = header::HeaderValue::from_str(&cookie) {
        resp.headers_mut().append(header::SET_COOKIE, value);
    }
    if let Ok(value) = header::HeaderValue::from_str(&csrf_cookie) {
        resp.headers_mut().append(header::SET_COOKIE, value);
    }
    resp
}

pub(super) async fn handle_api_logout(
    State(state): State<AppState>,
    request: axum::http::Request<axum::body::Body>,
) -> impl IntoResponse {
    if let Some(token) = auth::extract_session_token(&request) {
        auth::remove_session(&state.sessions, &token).await;
    }
    let mut resp = Json(serde_json::json!({"ok": true})).into_response();
    let expired = auth::expired_session_cookie(state.config.server.force_https);
    resp.headers_mut().insert(header::SET_COOKIE, header::HeaderValue::from_static(expired));
    resp
}

pub(super) async fn handle_api_auth_check(
    State(state): State<AppState>,
    request: axum::http::Request<axum::body::Body>,
) -> impl IntoResponse {
    if let Some(token) = auth::extract_session_token(&request) {
        if let Some(username) = auth::lookup_session(&state.sessions, &token).await {
            let user = match state.user_store.get_user_by_username(&username).await {
                Some(u) => Some(u),
                None => state.user_store.get_user_by_email(&username).await,
            };
            let Some(user) = user else {
                // 用户已被删除或改名：立刻作废旧会话，不能再按已登录处理
                auth::remove_session(&state.sessions, &token).await;
                return Json(serde_json::json!({"ok": false})).into_response();
            };
            let role_key = match user.role {
                crate::user::UserRole::Admin => "admin",
                crate::user::UserRole::Editor => "editor",
                crate::user::UserRole::Author => "author",
                crate::user::UserRole::Subscriber => "subscriber",
            };
            return Json(serde_json::json!({
                "ok": true,
                "username": user.username,
                "role": role_key,
                "role_label": user.role.display_name(),
                "is_admin": user.role.can_manage_users(),
            }))
            .into_response();
        }
    }
    Json(serde_json::json!({"ok": false})).into_response()
}

pub(super) async fn handle_captcha(State(state): State<AppState>) -> Json<serde_json::Value> {
    let (id, question) = state.captcha_store.generate();
    Json(serde_json::json!({"ok": true, "id": id, "question": question}))
}

pub(super) async fn handle_csrf_token(State(state): State<AppState>) -> Json<serde_json::Value> {
    let (id, token) = state.csrf_store.generate();
    Json(serde_json::json!({"ok": true, "csrf_id": id, "csrf_token": token}))
}

pub(super) async fn handle_send_email_code(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(req): axum::extract::Json<serde_json::Value>,
) -> axum::response::Response {
    if !csrf_ok(&headers) {
        return json_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新页面后重试");
    }
    let host = host_of(&headers);
    let site = state.resolve_site(&host);
    let policy = crate::site_policy::load(site);
    if !policy.register_enabled || !state.config.register.enabled {
        return json_error(StatusCode::FORBIDDEN, "站点当前未开放注册");
    }

    let email = req.get("email").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if email.is_empty() || !email.contains('@') || email.len() > 120 || email.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return json_error(StatusCode::BAD_REQUEST, "请输入有效的邮箱地址");
    }

    // 与注册一致的一次性邮箱域名守门，避免给临时邮箱发验证码。
    let reg_settings = state
        .forum_store(&host)
        .forum_settings()
        .await
        .unwrap_or_default();
    let guard_enabled = reg_settings
        .get("register_email_guard_enabled")
        .map(|v| !matches!(v.trim(), "0" | "false" | "off"))
        .unwrap_or(true);
    if guard_enabled {
        let extra = reg_settings
            .get("register_blocked_domains")
            .map(String::as_str)
            .unwrap_or("");
        if crate::forum::register_guard::is_blocked_email(&email, extra) {
            return json_error(
                StatusCode::BAD_REQUEST,
                "该邮箱域名被判定为临时/一次性邮箱，无法用于注册，请换用常用邮箱。",
            );
        }
    }

    if state.user_store.get_user_by_email(&email).await.is_some() {
        return json_error(StatusCode::CONFLICT, "邮箱已被注册");
    }
    if !state.email_service.is_configured().await {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, "邮件服务未配置，暂无法发送验证码");
    }
    if state.email_verification_store.has_recent_code(&email, 60) {
        return json_error(StatusCode::TOO_MANY_REQUESTS, "验证码发送过于频繁，请 60 秒后再试");
    }

    let (verification_id, code) = state.email_verification_store.generate_code(&email);
    match state.email_service.send_verification_code(&email, &code).await {
        Ok(()) => Json(serde_json::json!({
            "ok": true,
            "verification_id": verification_id,
            "expires_in": 300,
        }))
        .into_response(),
        Err(e) => {
            state.email_verification_store.discard(&verification_id);
            tracing::warn!("发送注册验证码邮件失败: {e}");
            json_error(StatusCode::BAD_GATEWAY, "验证码邮件发送失败，请稍后再试")
        }
    }
}