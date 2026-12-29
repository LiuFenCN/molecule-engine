//! 统一账号中心（普通用户）与站点级登录/注册/留言策略管理。
//!
//! - `/api/account/*`：普通用户账号中心接口，和 `/admin/*` 管理后台完全分开；
//!   账号是全局的，用户在任一站点登录后看到的是同一个 `id` / 资料 / 密码。
//! - `/account`：独立账号中心页面（templates/account/index.html）。
//! - `/admin/site-policy/*`：管理员按当前站点配置登录模式、开放注册、访客留言。
use super::*;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;

async fn current_account(state: &AppState, headers: &HeaderMap) -> Option<(crate::user::User, String)> {
    let token = auth::session_token_from_headers(headers)?;
    let stored = auth::lookup_session(&state.sessions, &token).await?;
    let user = match state.user_store.get_user_by_username(&stored).await {
        Some(u) => Some(u),
        None => state.user_store.get_user_by_email(&stored).await,
    };
    match user {
        Some(u) => Some((u, token)),
        None => {
            auth::remove_session(&state.sessions, &token).await;
            None
        }
    }
}

fn site_public_url(site: &SiteEntry) -> String {
    if !site.url.trim().is_empty() {
        return site.url.trim().trim_end_matches('/').to_string();
    }
    if !site.domain.trim().is_empty() {
        return format!("https://{}", site.domain.trim().trim_end_matches('/'));
    }
    String::new()
}

fn sites_json(state: &AppState) -> Vec<serde_json::Value> {
    state
        .sites
        .iter()
        .map(|s| {
            serde_json::json!({
                "id": s.id,
                "title": s.title,
                "url": site_public_url(s),
                "template": s.template,
            })
        })
        .collect()
}

fn account_user_json(user: &crate::user::User) -> serde_json::Value {
    serde_json::json!({
        "id": user.id,
        "username": user.username,
        "display_name": user.display_name,
        "email": user.email,
        "bio": user.bio.clone().unwrap_or_default(),
        "avatar": user.avatar.clone().unwrap_or_default(),
        "role": match user.role {
            crate::user::UserRole::Admin => "admin",
            crate::user::UserRole::Editor => "editor",
            crate::user::UserRole::Author => "author",
            crate::user::UserRole::Subscriber => "subscriber",
        },
        "role_label": user.role.display_name(),
        "can_manage_users": user.role.can_manage_users(),
        "can_moderate": user.role.can_moderate(),
        "created_at": user.created_at,
    })
}

pub(super) async fn handle_account_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let host = host_of(&headers);
    let site = state.resolve_site(&host);
    let policy = crate::site_policy::load(site);
    let register_enabled = policy.register_enabled && state.config.register.enabled;
    let email_verification_required = state.email_service.is_configured().await;
    let force_https = state.config.server.force_https;

    let payload = match current_account(&state, &headers).await {
        Some((user, _)) => {
            let session_count = auth::count_user_sessions(&state.sessions, &user.username).await;
            serde_json::json!({
                "ok": true,
                "authenticated": true,
                "user": account_user_json(&user),
                "session_count": session_count,
                "login_mode": policy.login_mode,
                "register_enabled": register_enabled,
                "comments_enabled": policy.comments_enabled,
                "email_verification_required": email_verification_required,
                "site": {
                    "id": site.id,
                    "title": site.title,
                    "template": site.template,
                    "login_mode": policy.login_mode,
                },
                "sites": sites_json(&state),
            })
        }
        None => serde_json::json!({
            "ok": true,
            "authenticated": false,
            "user": null,
            "session_count": 0,
            "login_mode": policy.login_mode,
            "register_enabled": register_enabled,
            "comments_enabled": policy.comments_enabled,
            "email_verification_required": email_verification_required,
            "site": {
                "id": site.id,
                "title": site.title,
                "template": site.template,
                "login_mode": policy.login_mode,
            },
            "sites": sites_json(&state),
        }),
    };
    let mut resp = Json(payload).into_response();
    append_csrf_cookie(&mut resp, &headers, force_https);
    resp
}

pub(super) async fn handle_account_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    if !csrf_ok(&headers) {
        return json_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新页面后重试");
    }
    let Some((user, _)) = current_account(&state, &headers).await else {
        return json_error(StatusCode::UNAUTHORIZED, "请先登录");
    };
    let display_name = body_str(&body, "display_name").trim().to_string();
    let email = body_str(&body, "email").trim().to_string();
    let bio = body_str(&body, "bio").trim().chars().take(200).collect::<String>();
    if display_name.is_empty() || display_name.chars().count() > 32 || display_name.chars().any(|c| c.is_control()) {
        return json_error(StatusCode::BAD_REQUEST, "昵称长度需为 1–32 个字符");
    }
    if email.is_empty() || !email.contains('@') || email.len() > 120 || email.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return json_error(StatusCode::BAD_REQUEST, "请填写有效的邮箱地址");
    }
    if let Some(other) = state.user_store.get_user_by_email(&email).await {
        if other.id != user.id {
            return json_error(StatusCode::CONFLICT, "邮箱已被其他账号使用");
        }
    }
    let update = crate::user::UserUpdate {
        display_name: Some(display_name.clone()),
        email: Some(email.clone()),
        bio: Some(bio.clone()),
        ..Default::default()
    };
    match state.user_store.update_user(&user.id, update).await {
        Ok(updated) => {
            // 同步各站点论坛资料里的昵称/简介/头像（只按 auth_user_id 关联）。
            let avatar = updated.avatar.clone().unwrap_or_default();
            for store in state.forum_stores.all() {
                let _ = store
                    .update_bound_profile(&updated.id, &updated.display_name, &bio, &avatar)
                    .await;
            }
            Json(serde_json::json!({
                "ok": true,
                "user": account_user_json(&updated),
            }))
            .into_response()
        }
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

pub(super) async fn handle_account_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    if !csrf_ok(&headers) {
        return json_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新页面后重试");
    }
    let Some((user, token)) = current_account(&state, &headers).await else {
        return json_error(StatusCode::UNAUTHORIZED, "请先登录");
    };
    let current_password = body_str(&body, "current_password");
    let new_password = body_str(&body, "new_password");
    if new_password.chars().count() < 8 || new_password.chars().count() > 128 {
        return json_error(StatusCode::BAD_REQUEST, "新密码长度需为 8–128 位");
    }
    match state.user_store.authenticate(&user.username, current_password).await {
        Some(u) if u.id == user.id => {}
        _ => return json_error(StatusCode::BAD_REQUEST, "当前密码不正确"),
    }
    let update = crate::user::UserUpdate {
        password: Some(new_password.to_string()),
        ..Default::default()
    };
    match state.user_store.update_user(&user.id, update).await {
        Ok(_) => {
            // 吊销其它设备的会话，保留当前账号中心页面的登录态。
            let revoked = auth::revoke_other_sessions(&state.sessions, &user.username, Some(token.as_str())).await;
            Json(serde_json::json!({ "ok": true, "revoked_other_sessions": revoked })).into_response()
        }
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

pub(super) async fn handle_account_logout_others(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    if !csrf_ok(&headers) {
        return json_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新页面后重试");
    }
    let Some((user, token)) = current_account(&state, &headers).await else {
        return json_error(StatusCode::UNAUTHORIZED, "请先登录");
    };
    let revoked = auth::revoke_other_sessions(&state.sessions, &user.username, Some(token.as_str())).await;
    Json(serde_json::json!({ "ok": true, "revoked_other_sessions": revoked })).into_response()
}

/* ---------------- 站点级访问策略（管理员） ---------------- */

fn policy_payload(state: &AppState, site: &SiteEntry, email_required: bool) -> serde_json::Value {
    let policy = crate::site_policy::load(site);
    serde_json::json!({
        "success": true,
        "site_id": site.id,
        "site_title": site.title,
        "template": site.template,
        "policy": policy,
        "global_register_enabled": state.config.register.enabled,
        "effective_register_enabled": policy.register_enabled && state.config.register.enabled,
        "global_comments_enabled": state.config.comments.enabled,
        "email_verification_required": email_required,
    })
}

pub(super) async fn handle_admin_site_policy_get(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let site = state.resolve_site(&host_of(&headers));
    let email_required = state.email_service.is_configured().await;
    Json(policy_payload(&state, site, email_required)).into_response()
}

pub(super) async fn handle_admin_site_policy_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let site = state.resolve_site(&host_of(&headers));
    let mut policy = crate::site_policy::load(site);
    if let Some(mode) = body.get("login_mode").and_then(|v| v.as_str()) {
        if mode != "open" && mode != "admin_only" {
            return json_error(StatusCode::BAD_REQUEST, "登录模式不合法");
        }
        policy.login_mode = mode.to_string();
    }
    if let Some(v) = body.get("register_enabled").and_then(|v| v.as_bool()) {
        policy.register_enabled = v;
    }
    if let Some(v) = body.get("comments_enabled").and_then(|v| v.as_bool()) {
        policy.comments_enabled = v;
    }
    if let Err(e) = crate::site_policy::save(site, &policy) {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("保存失败: {e}"));
    }
    let email_required = state.email_service.is_configured().await;
    Json(policy_payload(&state, site, email_required)).into_response()
}

/* ---------------- 账号中心页面 ---------------- */

pub(super) async fn handle_account_page(State(state): State<AppState>) -> axum::response::Response {
    if !state.config.setup_completed {
        return handle_setup_page(State(state)).await.into_response();
    }
    let path = project_root(&state).join("templates/account/index.html");
    match tokio::fs::read_to_string(&path).await {
        Ok(html) => {
            let mut resp = Html(html).into_response();
            resp.headers_mut().insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("no-cache"),
            );
            resp
        }
        Err(e) => {
            tracing::error!("读取账号中心页面失败 {}: {e}", path.display());
            (StatusCode::NOT_FOUND, "账号中心页面不存在").into_response()
        }
    }
}

pub(super) async fn handle_account_asset(
    State(state): State<AppState>,
    Path(file): Path<String>,
) -> axum::response::Response {
    let (mime, safe_name) = match file.as_str() {
        "account.js" => ("application/javascript; charset=utf-8", "account.js"),
        "account.css" => ("text/css; charset=utf-8", "account.css"),
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let path = project_root(&state).join("templates/account").join(safe_name);
    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let mut resp = Response::new(Body::from(bytes));
            resp.headers_mut().insert(header::CONTENT_TYPE, header::HeaderValue::from_static(mime));
            resp.headers_mut().insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("no-cache"),
            );
            resp
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
