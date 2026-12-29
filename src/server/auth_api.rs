// 由 src/server/mod.rs 拆分而来：auth_api 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;


// ============================================================================
// Auth handlers
// ============================================================================

pub(super) async fn handle_api_login(
    State(state): State<AppState>,
    axum::extract::Json(form): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let username = form.get("username").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let password = form.get("password").and_then(|v| v.as_str()).unwrap_or_default().to_string();

    if state.login_throttler.is_locked(&username).await {
        return Json(serde_json::json!({"ok": false, "error": "登录失败次数过多"})).into_response();
    }

    // 只认 user_store：原先这里有一条「user_store 为空就用内置 admin/admin123」的
    // 兜底通道，配合 UserStore 的自动建号，等于线上任何时候都可能存在弱口令管理员。
    let valid = state.user_store.authenticate(&username, &password).await.is_some();

    if valid {
        state.login_throttler.clear_failure(&username).await;
        let token = auth::generate_session_token();
        auth::insert_session(&state.sessions, &token, &username).await;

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
        resp.headers_mut().append(header::SET_COOKIE, header::HeaderValue::from_str(&cookie).unwrap());
        resp.headers_mut().append(header::SET_COOKIE, header::HeaderValue::from_str(&csrf_cookie).unwrap());
        resp
    } else {
        state.login_throttler.record_failure(&username).await;
        Json(serde_json::json!({"ok": false, "error": "用户名或密码错误"})).into_response()
    }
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
            let Some(user) = state.user_store.get_user_by_username(&username).await else {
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
                "username": username,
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
    req: axum::extract::Json<serde_json::Value>,
) -> Json<serde_json::Value> {
    let email = req.get("email").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();

    if email.is_empty() || !email.contains('@') {
        return Json(serde_json::json!({"ok": false, "error": "请输入有效的邮箱地址"}));
    }

    let (verification_id, _code) = state.email_verification_store.generate_code(&email);
    Json(serde_json::json!({"ok": true, "verification_id": verification_id}))
}

