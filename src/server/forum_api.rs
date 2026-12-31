//! 论坛 API：只读浏览（P0）+ 账号 / 发帖 / 回复 / 编辑 / 管理（P1）。
use super::*;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use std::collections::HashMap;

use crate::forum::{ForumUser, WriteError};

fn host_of(headers: &HeaderMap) -> String {
    headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string()
}

pub(super) fn json_error(status: StatusCode, message: &str) -> axum::response::Response {
    (
        status,
        Json(serde_json::json!({ "ok": false, "error": message })),
    )
        .into_response()
}

pub(super) fn cookie_of(headers: &HeaderMap, name: &str) -> Option<String> {
    let cookies = headers.get(header::COOKIE)?.to_str().ok()?;
    cookies
        .split(';')
        .map(str::trim)
        .find(|s| s.starts_with(&format!("{name}=")))
        .map(|s| s[name.len() + 1..].to_string())
        .filter(|v| !v.is_empty())
}

pub(super) fn csrf_ok(headers: &HeaderMap) -> bool {
    let Some(cookie) = cookie_of(headers, "csrf_token") else {
        return false;
    };
    let header_token = headers
        .get("X-CSRF-Token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    !cookie.is_empty() && cookie == header_token
}

/// 给响应补一个可读的 csrf_token Cookie（已有则不覆盖），让登录页/发帖前
/// 的双提交校验始终有值可用。
pub(super) fn append_csrf_cookie(response: &mut axum::response::Response, headers: &HeaderMap, force_https: bool) {
    if cookie_of(headers, "csrf_token").is_some() {
        return;
    }
    let token = auth::generate_session_token();
    let mut cookie = format!("csrf_token={token}; Path=/; SameSite=Lax");
    if force_https {
        cookie.push_str("; Secure");
    }
    if let Ok(value) = header::HeaderValue::from_str(&cookie) {
        response.headers_mut().append(header::SET_COOKIE, value);
    }
}

fn role_label(role: &crate::user::UserRole) -> &'static str {
    match role {
        crate::user::UserRole::Admin => "admin",
        crate::user::UserRole::Editor => "editor",
        crate::user::UserRole::Author => "author",
        crate::user::UserRole::Subscriber => "subscriber",
    }
}

struct ForumActor {
    auth_id: String,
    username: String,
    display_name: String,
    avatar: String,
    role: crate::user::UserRole,
    forum_user: ForumUser,
}

async fn resolve_actor(state: &AppState, headers: &HeaderMap) -> Result<Option<ForumActor>, String> {
    let Some(token) = cookie_of(headers, "site_admin_session") else {
        return Ok(None);
    };
    let Some(stored) = auth::lookup_session(&state.sessions, &token).await else {
        return Ok(None);
    };
    // 登录时可能填的是用户名，也可能是邮箱；两种都认。
    let user = match state.user_store.get_user_by_username(&stored).await {
        Some(u) => Some(u),
        None => state.user_store.get_user_by_email(&stored).await,
    };
    let Some(user) = user else {
        return Ok(None);
    };
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let store = state.forum_store(host);
    let forum_user = store
        .ensure_engine_user(
            &user.id,
            &user.username,
            &user.display_name,
            user.avatar.as_deref().unwrap_or(""),
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(Some(ForumActor {
        auth_id: user.id.clone(),
        username: user.username.clone(),
        display_name: user.display_name.clone(),
        avatar: user.avatar.clone().unwrap_or_default(),
        role: user.role.clone(),
        forum_user,
    }))
}

async fn require_actor(
    state: &AppState,
    headers: &HeaderMap,
    need_csrf: bool,
) -> Result<ForumActor, axum::response::Response> {
    if need_csrf && !csrf_ok(headers) {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            "CSRF 校验失败，请刷新页面后重试",
        ));
    }
    match resolve_actor(state, headers).await {
        Ok(Some(actor)) => Ok(actor),
        Ok(None) => Err(json_error(StatusCode::UNAUTHORIZED, "请先登录后再操作")),
        Err(e) => Err(json_error(StatusCode::INTERNAL_SERVER_ERROR, &e)),
    }
}

fn write_error(err: WriteError) -> axum::response::Response {
    match err {
        WriteError::NotFound(msg) => json_error(StatusCode::NOT_FOUND, &msg),
        WriteError::Forbidden(msg) => json_error(StatusCode::FORBIDDEN, &msg),
        WriteError::Locked => json_error(StatusCode::from_u16(423).unwrap(), &err.to_string()),
        WriteError::BadRequest(msg) => json_error(StatusCode::BAD_REQUEST, &msg),
        WriteError::Conflict(msg) => json_error(StatusCode::CONFLICT, &msg),
        WriteError::Internal(msg) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &msg),
    }
}

fn parse_tag_ids(body: &serde_json::Value) -> Vec<i64> {
    body.get("tag_ids")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    v.as_i64()
                        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
                })
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn body_str<'a>(body: &'a serde_json::Value, key: &str) -> &'a str {
    body.get(key).and_then(|v| v.as_str()).unwrap_or("")
}

fn body_i64(body: &serde_json::Value, key: &str) -> Option<i64> {
    body.get(key).and_then(|v| {
        v.as_i64()
            .or_else(|| v.as_f64().map(|f| f as i64))
            .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
    })
}

/* ---------------- P2-3 个人资料 / 头像 / 改密 ---------------- */

fn valid_avatar_url(url: &str) -> bool {
    if url.is_empty() {
        return true;
    }
    if url.chars().count() > 500 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    (url.starts_with("http://") || url.starts_with("https://"))
        || (url.starts_with("/forum-avatars/") && !url.contains("..") && !url.contains('\\'))
}

fn avatar_file_stem(auth_id: &str) -> String {
    let raw: String = auth_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(48)
        .collect();
    if raw.is_empty() {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        auth_id.hash(&mut h);
        format!("u{:016x}", h.finish())
    } else {
        raw
    }
}

/// 校验并裁剪上传的头像：仅接受位图，输出 256×256 PNG。
fn normalize_avatar_image(data: &[u8]) -> Result<Vec<u8>, &'static str> {
    use image::ImageFormat;
    if data.is_empty() {
        return Err("头像文件为空");
    }
    if data.len() > 2 * 1024 * 1024 {
        return Err("头像文件不能超过 2MB");
    }
    match image::guess_format(data) {
        Ok(ImageFormat::Jpeg) | Ok(ImageFormat::Png) | Ok(ImageFormat::WebP) | Ok(ImageFormat::Gif) => {}
        _ => return Err("仅支持 JPG / PNG / WebP / GIF 头像"),
    }
    let img = image::load_from_memory(data).map_err(|_| "头像图片无法解析")?;
    let resized = img.resize_to_fill(256, 256, image::imageops::FilterType::Lanczos3);
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    resized
        .write_to(&mut cursor, ImageFormat::Png)
        .map_err(|_| "头像图片处理失败")?;
    Ok(out)
}

pub(super) async fn handle_forum_update_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(resp) => return resp,
    };
    let display_name = body_str(&body, "display_name").trim().to_string();
    let bio = body_str(&body, "bio").trim().to_string();
    let avatar_url = body_str(&body, "avatar_url").trim().to_string();
    if display_name.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "昵称不能为空");
    }
    if display_name.chars().count() > 32 {
        return json_error(StatusCode::BAD_REQUEST, "昵称不能超过 32 个字符");
    }
    if bio.chars().count() > 200 {
        return json_error(StatusCode::BAD_REQUEST, "个人简介不能超过 200 个字符");
    }
    if !valid_avatar_url(&avatar_url) {
        return json_error(StatusCode::BAD_REQUEST, "头像地址需为 http(s) 链接或已上传的站点头像");
    }
    let update = crate::user::UserUpdate {
        display_name: Some(display_name.clone()),
        bio: Some(bio.clone()),
        avatar: Some(avatar_url.clone()),
        ..Default::default()
    };
    if let Err(e) = state.user_store.update_user(&actor.auth_id, update).await {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string());
    }
    let store = state.forum_store(&host_of(&headers));
    if let Err(e) = store
        .update_bound_profile(&actor.auth_id, &display_name, &bio, &avatar_url)
        .await
    {
        return write_error(e);
    }
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "display_name": display_name,
            "bio": bio,
            "avatar_url": avatar_url,
        })),
    )
        .into_response()
}

pub(super) async fn handle_forum_change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(resp) => return resp,
    };
    let current_password = body_str(&body, "current_password");
    let new_password = body_str(&body, "new_password");
    if new_password.chars().count() < 8 || new_password.chars().count() > 128 {
        return json_error(StatusCode::BAD_REQUEST, "新密码长度需为 8–128 位");
    }
    match state
        .user_store
        .authenticate(&actor.username, current_password)
        .await
    {
        Some(user) if user.id == actor.auth_id => {}
        _ => return json_error(StatusCode::BAD_REQUEST, "当前密码不正确"),
    }
    let update = crate::user::UserUpdate {
        password: Some(new_password.to_string()),
        ..Default::default()
    };
    match state.user_store.update_user(&actor.auth_id, update).await {
        Ok(_) => {
            // 改密后吊销该账号其它设备的会话，保留当前浏览器登录态。
            let current_token = auth::session_token_from_headers(&headers);
            let revoked = auth::revoke_other_sessions(
                &state.sessions,
                &actor.username,
                current_token.as_deref(),
            )
            .await;
            (
                StatusCode::OK,
                Json(serde_json::json!({ "ok": true, "revoked_other_sessions": revoked })),
            )
                .into_response()
        }
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

pub(super) async fn handle_forum_upload_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    mut multipart: axum::extract::Multipart,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(resp) => return resp,
    };
    let mut bytes: Option<Vec<u8>> = None;
    loop {
        match multipart.next_field().await {
            Ok(Some(field)) => {
                let is_file = field.name() == Some("file") || field.file_name().is_some();
                if !is_file {
                    continue;
                }
                match field.bytes().await {
                    Ok(data) => {
                        if data.len() > 2 * 1024 * 1024 {
                            return json_error(StatusCode::PAYLOAD_TOO_LARGE, "头像文件不能超过 2MB");
                        }
                        bytes = Some(data.to_vec());
                        break;
                    }
                    Err(_) => {
                        return json_error(StatusCode::BAD_REQUEST, "头像上传失败：文件过大或内容不完整")
                    }
                }
            }
            Ok(None) => break,
            Err(_) => return json_error(StatusCode::BAD_REQUEST, "上传内容解析失败"),
        }
    }
    let Some(data) = bytes else {
        return json_error(StatusCode::BAD_REQUEST, "请选择要上传的头像图片");
    };
    let png = match normalize_avatar_image(&data) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let dir = state.forum_avatars_dir(&host_of(&headers));
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            &format!("头像目录创建失败: {e}"),
        );
    }
    let stem = avatar_file_stem(&actor.auth_id);
    let file_name = format!("{stem}.png");
    let path = dir.join(&file_name);
    if let Err(e) = std::fs::write(&path, &png) {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            &format!("头像写入失败: {e}"),
        );
    }
    let stamp = chrono::Utc::now().timestamp();
    let url = format!("/forum-avatars/{file_name}?v={stamp}");
    let update = crate::user::UserUpdate {
        avatar: Some(url.clone()),
        ..Default::default()
    };
    if let Err(e) = state.user_store.update_user(&actor.auth_id, update).await {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string());
    }
    let store = state.forum_store(&host_of(&headers));
    let display = if actor.forum_user.display_name.trim().is_empty() {
        actor.username.as_str()
    } else {
        actor.forum_user.display_name.as_str()
    };
    if let Err(e) = store
        .update_bound_profile(&actor.auth_id, display, &actor.forum_user.bio, &url)
        .await
    {
        return write_error(e);
    }
    (
        StatusCode::OK,
        Json(serde_json::json!({ "ok": true, "avatar_url": url })),
    )
        .into_response()
}

pub(super) async fn handle_forum_avatar_file(
    State(state): State<AppState>,
    Path(path): Path<String>,
    headers: HeaderMap,
) -> axum::response::Response {
    let base = state.forum_avatars_dir(&host_of(&headers));
    let base_str = base.to_string_lossy().into_owned();
    let Some(file_path) = crate::fs_util::safe_join(&base_str, &path) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    if let Ok(content) = tokio::fs::read(&file_path).await {
        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
        return axum::response::Response::builder()
            .header(header::CONTENT_TYPE, mime.as_ref())
            .header(axum::http::header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .header(axum::http::header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(axum::body::Body::from(content))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }
    StatusCode::NOT_FOUND.into_response()
}

/* ---------------- 账号状态 / 注册 ---------------- */

#[cfg(test)]
mod avatar_validation_tests {
    use super::*;

    #[test]
    fn avatar_urls_accept_http_and_uploaded_site_paths_only() {
        assert!(valid_avatar_url(""));
        assert!(valid_avatar_url("https://example.com/a.png"));
        assert!(valid_avatar_url("http://example.com/a.png"));
        assert!(valid_avatar_url("/forum-avatars/flarum-2.png?v=123"));
        assert!(!valid_avatar_url("javascript:alert(1)"));
        assert!(!valid_avatar_url("data:image/png;base64,AAAA"));
        assert!(!valid_avatar_url("//evil.example/a.png"));
        assert!(!valid_avatar_url("/forum-avatars/../users.json"));
        assert!(!valid_avatar_url("https://example.com/a b.png"));
    }

    #[test]
    fn avatar_stem_keeps_safe_ascii_and_hashes_empty() {
        assert_eq!(avatar_file_stem("flarum-2"), "flarum-2");
        assert_eq!(avatar_file_stem("u17982171983589526382"), "u17982171983589526382");
        let hashed = avatar_file_stem("中文/../");
        assert!(hashed.starts_with('u'));
        assert_eq!(hashed.len(), 17);
        assert_eq!(hashed, avatar_file_stem("中文/../"));
    }

    #[test]
    fn normalize_avatar_image_resizes_to_256_png_and_rejects_garbage() {
        assert!(normalize_avatar_image(b"not an image").is_err());
        assert!(normalize_avatar_image(b"").is_err());
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            32,
            64,
            image::Rgba([30, 180, 120, 255]),
        ));
        let mut input = Vec::new();
        let mut cursor = std::io::Cursor::new(&mut input);
        img.write_to(&mut cursor, image::ImageFormat::Png).unwrap();
        let out = normalize_avatar_image(&input).expect("png should normalize");
        let decoded = image::load_from_memory(&out).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (256, 256));
    }
}

pub(super) async fn handle_forum_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    let force_https = state.config.server.force_https;
    let site = state.resolve_site(&host);
    let policy = crate::site_policy::load(site);
    let effective_register = policy.register_enabled && state.config.register.enabled;
    let email_verification_required = state.email_service.is_configured().await;
    let mut response = match resolve_actor(&state, &headers).await {
        Ok(Some(actor)) => {
            let stats = store
                .forum_user_stats(&actor.auth_id)
                .await
                .unwrap_or_default();
            let economy = store
                .economy_me(actor.forum_user.id)
                .await
                .unwrap_or_default();
            let tag_follows = store
                .user_followed_tag_ids(actor.forum_user.id)
                .await
                .unwrap_or_default();
            Json(serde_json::json!({
                "ok": true,
                "authenticated": true,
                "user": {
                    "username": actor.username,
                    "display_name": actor.display_name,
                    "avatar_url": actor.avatar,
                    "role": role_label(&actor.role),
                    "role_label": actor.role.display_name(),
                    "can_moderate": actor.role.can_moderate(),
                },
                "forum_user": actor.forum_user,
                "stats": stats,
                "economy": economy,
                "tag_follows": tag_follows,
                "register_enabled": effective_register,
                "login_mode": policy.login_mode,
                "email_verification_required": email_verification_required,
            }))
            .into_response()
        }
        Ok(None) => Json(serde_json::json!({
            "ok": true,
            "authenticated": false,
            "user": null,
            "forum_user": null,
            "stats": { "discussions": 0, "posts": 0 },
            "economy": null,
            "register_enabled": effective_register,
            "login_mode": policy.login_mode,
            "email_verification_required": email_verification_required,
        }))
        .into_response(),
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &e),
    };
    append_csrf_cookie(&mut response, &headers, force_https);
    response
}

pub(super) async fn handle_api_register(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    if !csrf_ok(&headers) {
        return json_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新页面后重试");
    }
    let reg_host = host_of(&headers);
    let reg_policy = crate::site_policy::load(state.resolve_site(&reg_host));
    if !state.config.register.enabled || !reg_policy.register_enabled {
        return json_error(StatusCode::FORBIDDEN, "站点当前未开放注册");
    }
    let username = body_str(&body, "username").trim().to_string();
    let password = body_str(&body, "password").to_string();
    let email = body_str(&body, "email").trim().to_string();
    let display_name = body_str(&body, "display_name").trim().to_string();

    if username.chars().count() < 2 || username.chars().count() > 24 {
        return json_error(StatusCode::BAD_REQUEST, "用户名长度需为 2–24 个字符");
    }
    if username.chars().any(|c| c.is_control() || c.is_whitespace() || c == '/' || c == '\\') {
        return json_error(StatusCode::BAD_REQUEST, "用户名不能包含空白或斜杠");
    }
    if password.chars().count() < 8 || password.chars().count() > 128 {
        return json_error(StatusCode::BAD_REQUEST, "密码长度需为 8–128 位");
    }
    if email.is_empty() || !email.contains('@') || email.len() > 120 || email.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return json_error(StatusCode::BAD_REQUEST, "请填写有效的邮箱地址");
    }
    // 注册邮箱守门：默认开启内置一次性邮箱域名库，可在后台「站点设置」关闭或追加域名。
    let reg_settings = state
        .forum_store(&reg_host)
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
                "该邮箱域名被判定为临时/一次性邮箱，无法用于注册。请换用常用邮箱（QQ、163、Gmail、Outlook 等）。如果这是你自己的企业邮箱被误判，请联系站长。",
            );
        }
    }
    if state.user_store.get_user_by_username(&username).await.is_some() {
        return json_error(StatusCode::CONFLICT, "用户名已被占用");
    }
    if state.user_store.get_user_by_email(&email).await.is_some() {
        return json_error(StatusCode::CONFLICT, "邮箱已被注册");
    }
    // 邮件服务可用时强制校验邮箱验证码，确认注册人拥有该邮箱。
    if state.email_service.is_configured().await {
        let verification_id = body_str(&body, "verification_id").trim();
        let email_code = body_str(&body, "email_code").trim();
        if verification_id.is_empty() || email_code.is_empty() {
            return json_error(StatusCode::BAD_REQUEST, "请填写邮箱验证码");
        }
        if !state.email_verification_store.verify_for_email(verification_id, email_code, &email) {
            return json_error(StatusCode::BAD_REQUEST, "邮箱验证码错误或已过期，请重新获取");
        }
    }
    let shown = if display_name.is_empty() {
        username.clone()
    } else {
        display_name.chars().take(32).collect()
    };
    match state
        .user_store
        .add_user(&username, &shown, &password, &email, crate::user::UserRole::Subscriber)
        .await
    {
        Ok(_) => {}
        Err(e) => return json_error(StatusCode::BAD_REQUEST, &e.to_string()),
    }

    // 注册即登录，直接下发会话与 CSRF Cookie。
    let token = auth::generate_session_token();
    auth::insert_session(&state.sessions, &token, &username).await;
    let force_https = state.config.server.force_https;
    let mut resp = Json(serde_json::json!({
        "ok": true,
        "username": username,
        "display_name": shown,
    }))
    .into_response();
    if let Ok(value) = header::HeaderValue::from_str(&auth::session_cookie(&token, force_https)) {
        resp.headers_mut().append(header::SET_COOKIE, value);
    }
    let csrf_token = auth::generate_session_token();
    let mut csrf_cookie = format!("csrf_token={csrf_token}; Path=/; SameSite=Lax");
    if force_https {
        csrf_cookie.push_str("; Secure");
    }
    if let Ok(value) = header::HeaderValue::from_str(&csrf_cookie) {
        resp.headers_mut().append(header::SET_COOKIE, value);
    }
    resp
}

/* ---------------- 只读浏览 ---------------- */

pub(super) async fn handle_forum_overview(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let site = state.resolve_site(&host).clone();
    let store = state.forum_store(&host);
    let stats = match store.stats().await {
        Ok(s) => s,
        Err(e) => return json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    };
    let tags = store.tag_tree().await.unwrap_or_default();
    let popular_tags = store.popular_tags(10).await.unwrap_or_default();
    let hot = store.hot_discussions(8).await.unwrap_or_default();
    let site_settings = crate::forum::site_settings::public_json(
        &store.forum_settings().await.unwrap_or_default(),
    );
    Json(serde_json::json!({
        "ok": true,
        "site": {
            "id": site.id,
            "title": site.title,
            "description": site.description,
            "author": site.author,
        },
        "stats": stats,
        "tags": tags,
        "popular_tags": popular_tags,
        "hot": hot,
        "settings": site_settings,
    }))
    .into_response()
}

pub(super) async fn handle_forum_tags(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.tag_tree().await {
        Ok(tags) => Json(serde_json::json!({ "ok": true, "tags": tags })).into_response(),
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

pub(super) async fn handle_forum_discussions(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let store = state.forum_store(&host);

    let tag_id = match params.get("tag").map(|s| s.trim()).filter(|s| !s.is_empty()) {
        Some(raw) => {
            if let Ok(id) = raw.parse::<i64>() {
                Some(id)
            } else {
                // 支持标签 slug 过滤
                let tags = store.tags().await.unwrap_or_default();
                tags.into_iter()
                    .find(|t| t.slug.eq_ignore_ascii_case(raw))
                    .map(|t| t.id)
            }
        }
        None => None,
    };
    let sort = params.get("sort").map(String::as_str).unwrap_or("latest");
    let q = params.get("q").map(String::as_str);
    let page = params
        .get("page")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(1);
    let limit = params
        .get("limit")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(12);
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let viewer = actor.as_ref().map(|a| a.auth_id.as_str());
    let followed_req = matches!(params.get("followed").map(String::as_str), Some("1") | Some("true"));
    if followed_req && actor.is_none() {
        return Json(serde_json::json!({
            "ok": true,
            "items": [],
            "total": 0,
            "page": page.max(1),
            "page_size": limit.clamp(1, 50),
        }))
        .into_response();
    }
    let followed_by = if followed_req {
        actor.as_ref().map(|a| a.forum_user.id)
    } else {
        None
    };

    match store
        .discussions(tag_id, sort, q, page, limit, viewer, followed_by)
        .await
    {
        Ok((items, total)) => Json(serde_json::json!({
            "ok": true,
            "items": items,
            "total": total,
            "page": page.max(1),
            "page_size": limit.clamp(1, 50),
        }))
        .into_response(),
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

pub(super) async fn handle_forum_discussion(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    // Flarum 兼容：/d/267-title 前半段数字可解析；这里直接接受数字 id。
    let id_part = raw_id.split(['-', '_']).next().unwrap_or(&raw_id);
    let Ok(id) = id_part.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid discussion id");
    };
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let viewer = actor.as_ref().map(|a| a.auth_id.clone());
    if let Some(a) = &actor {
        let _ = store.record_view(a.forum_user.id, id).await;
    }
    match store.discussion_for(id, viewer.as_deref()).await {
        Ok(Some(detail)) => Json(serde_json::json!({
            "ok": true,
            "discussion": detail.discussion,
            "posts": detail.posts,
            "bookmarked": detail.bookmarked,
        }))
        .into_response(),
        Ok(None) => json_error(StatusCode::NOT_FOUND, "discussion not found"),
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

/* ---------------- 写操作（P1） ---------------- */

pub(super) async fn handle_forum_create_discussion(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    let tag_ids = parse_tag_ids(&body);
    let content = body
        .get("content")
        .and_then(|v| v.as_str())
        .or_else(|| body.get("content_md").and_then(|v| v.as_str()))
        .unwrap_or("");
    let post_type = body
        .get("post_type")
        .and_then(|v| v.as_str())
        .unwrap_or("standard");
    let meta = body
        .get("meta")
        .cloned()
        .unwrap_or_else(|| serde_json::json!({}));
    let review_subject_id = body_i64(&body, "review_subject_id").filter(|id| *id > 0);
    match store
        .create_discussion_typed(
            actor.forum_user.id,
            body_str(&body, "title"),
            content,
            &tag_ids,
            post_type,
            &meta,
            review_subject_id,
        )
        .await
    {
        Ok(id) => Json(serde_json::json!({ "ok": true, "id": id, "discussion_id": id })).into_response(),
        Err(e) => write_error(e),
    }
}

/// 连载作品：发布新章节。
pub(super) async fn handle_forum_create_chapter(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(discussion_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid discussion id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    let title = body_str(&body, "title");
    let content = body
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let note = body.get("note").and_then(|v| v.as_str()).unwrap_or("");
    match store
        .create_chapter(
            discussion_id,
            actor.forum_user.id,
            actor.role.can_moderate(),
            title,
            content,
            note,
        )
        .await
    {
        Ok((post_id, number)) => Json(serde_json::json!({
            "ok": true,
            "post_id": post_id,
            "number": number,
            "chapter_id": post_id,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_reply(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(discussion_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid discussion id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    let content = body
        .get("content")
        .and_then(|v| v.as_str())
        .or_else(|| body.get("content_md").and_then(|v| v.as_str()))
        .unwrap_or("");
    let parent_id = body_i64(&body, "parent_post_id")
        .or_else(|| body_i64(&body, "reply_to_post_id"))
        .filter(|id| *id > 0);
    match store
        .create_reply_ex(
            discussion_id,
            actor.forum_user.id,
            content,
            actor.role.can_moderate(),
            parent_id,
        )
        .await
    {
        Ok((post_id, number)) => Json(serde_json::json!({
            "ok": true,
            "post_id": post_id,
            "number": number,
            "discussion_id": discussion_id,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_edit_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(post_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid post id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    let content = body
        .get("content")
        .and_then(|v| v.as_str())
        .or_else(|| body.get("content_md").and_then(|v| v.as_str()))
        .unwrap_or("");
    match store
        .edit_post(post_id, actor.forum_user.id, actor.role.can_moderate(), content)
        .await
    {
        Ok(discussion_id) => Json(serde_json::json!({ "ok": true, "discussion_id": discussion_id })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_delete_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(post_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid post id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store
        .delete_post(post_id, actor.forum_user.id, actor.role.can_moderate())
        .await
    {
        Ok(discussion_id) => Json(serde_json::json!({ "ok": true, "discussion_id": discussion_id })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_edit_discussion(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(discussion_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid discussion id");
    };
    let title = body.get("title").and_then(|v| v.as_str());
    let tag_ids = if body.get("tag_ids").is_some() {
        Some(parse_tag_ids(&body))
    } else {
        None
    };
    let meta_update = body.get("meta").filter(|v| v.is_object());
    if title.is_none() && tag_ids.is_none() && meta_update.is_none() {
        return json_error(StatusCode::BAD_REQUEST, "没有需要更新的内容");
    }
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    if title.is_some() || tag_ids.is_some() {
        if let Err(e) = store
            .edit_discussion(
                discussion_id,
                actor.forum_user.id,
                actor.role.can_moderate(),
                title,
                tag_ids.as_deref(),
            )
            .await
        {
            return write_error(e);
        }
    }
    if let Some(meta) = meta_update {
        if let Err(e) = store
            .update_discussion_meta(
                discussion_id,
                actor.forum_user.id,
                actor.role.can_moderate(),
                meta,
            )
            .await
        {
            return write_error(e);
        }
    }
    Json(serde_json::json!({ "ok": true, "discussion_id": discussion_id })).into_response()
}

pub(super) async fn handle_forum_delete_discussion(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(discussion_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid discussion id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store
        .delete_discussion(discussion_id, actor.forum_user.id, actor.role.can_moderate())
        .await
    {
        Ok(()) => Json(serde_json::json!({ "ok": true, "discussion_id": discussion_id })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_moderate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let Ok(discussion_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid discussion id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store
        .moderate_discussion(
            discussion_id,
            body.get("is_sticky").and_then(|v| v.as_bool()),
            body.get("tag_sticky").and_then(|v| v.as_bool()),
            body.get("is_locked").and_then(|v| v.as_bool()),
            body.get("has_best_answer").and_then(|v| v.as_bool()),
        )
        .await
    {
        Ok(()) => Json(serde_json::json!({ "ok": true, "discussion_id": discussion_id })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_pin_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let Ok(post_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid post id");
    };
    let pinned = body.get("pinned").and_then(|v| v.as_bool()).unwrap_or(true);
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.set_post_pinned(post_id, pinned).await {
        Ok(discussion_id) => Json(serde_json::json!({
            "ok": true,
            "post_id": post_id,
            "pinned": pinned,
            "discussion_id": discussion_id
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_tag_create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let raw_name = body_str(&body, "name").trim();
    let parent_id = body_i64(&body, "parent_id");
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.create_tag_path(parent_id, raw_name).await {
        Ok(tags) => {
            let tag = tags.last().cloned().unwrap_or_default();
            Json(serde_json::json!({ "ok": true, "tags": tags, "tag": tag })).into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_tag_update(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let Ok(tag_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid tag id");
    };
    let name = body.get("name").and_then(|v| v.as_str());
    let color = body.get("color").and_then(|v| v.as_str());
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.update_tag(tag_id, name, color).await {
        Ok(tag) => Json(serde_json::json!({ "ok": true, "tag": tag })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_tag_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let Ok(tag_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid tag id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.delete_tag(tag_id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true, "tag_id": tag_id })).into_response(),
        Err(e) => write_error(e),
    }
}

/* ---------------- 点赞 / 通知 / 举报（P2） ---------------- */

pub(super) async fn handle_forum_vote_discussion(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(discussion_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid discussion id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.toggle_discussion_vote(discussion_id, &actor.auth_id).await {
        Ok((voted, votes)) => {
            Json(serde_json::json!({ "ok": true, "voted": voted, "votes": votes })).into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_vote_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(post_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid post id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.toggle_post_vote(post_id, &actor.auth_id).await {
        Ok((voted, votes)) => {
            Json(serde_json::json!({ "ok": true, "voted": voted, "votes": votes })).into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_notifications(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let limit = params
        .get("limit")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(20);
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.notifications(&actor.auth_id, limit).await {
        Ok((items, unread_count)) => Json(serde_json::json!({
            "ok": true,
            "items": items,
            "unread_count": unread_count,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_notification_read(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(notification_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid notification id");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.mark_notification_read(&actor.auth_id, notification_id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_notifications_read_all(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.mark_all_notifications_read(&actor.auth_id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_create_report(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let target_type = body_str(&body, "target_type").trim();
    let Some(target_id) = body.get("target_id").and_then(|v| v.as_i64()) else {
        return json_error(StatusCode::BAD_REQUEST, "缺少举报对象");
    };
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store
        .create_report(
            actor.forum_user.id,
            target_type,
            target_id,
            body_str(&body, "reason"),
            body_str(&body, "detail"),
        )
        .await
    {
        Ok(id) => Json(serde_json::json!({ "ok": true, "id": id })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_reports(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let limit = params
        .get("limit")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(50);
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store.reports(limit).await {
        Ok(items) => {
            let total = items.len();
            Json(serde_json::json!({ "ok": true, "items": items, "total": total })).into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_resolve_report(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let Ok(report_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid report id");
    };
    let action = body_str(&body, "action").trim();
    let delete_target = body
        .get("delete_target")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let host = host_of(&headers);
    let store = state.forum_store(&host);
    match store
        .resolve_report(report_id, actor.forum_user.id, action, delete_target)
        .await
    {
        Ok(()) => Json(serde_json::json!({ "ok": true, "id": report_id })).into_response(),
        Err(e) => write_error(e),
    }
}

/* ---------------- 经济 / 任务 / 装扮 / 商城 / 投币（P2-4） ---------------- */

pub(super) async fn handle_forum_economy_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    match store.economy_me(actor.forum_user.id).await {
        Ok(me) => Json(serde_json::json!({
            "ok": true,
            "stats": me.stats,
            "owned_decorations": me.owned_decorations,
            "equipped": me.equipped,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_quests(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    match store
        .quest_center(actor.forum_user.id, Some(&actor.auth_id))
        .await
    {
        Ok(center) => Json(serde_json::json!({
            "ok": true,
            "daily": center.daily,
            "achievements": center.achievements,
            "stats": center.stats,
            "today": center.today,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_quest_claim_daily(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let quest_key = body_str(&body, "quest_key").trim();
    let store = state.forum_store(&host_of(&headers));
    match store
        .claim_daily_quest(actor.forum_user.id, Some(&actor.auth_id), quest_key)
        .await
    {
        Ok(r) => Json(serde_json::json!({
            "ok": true,
            "claimed": r.claimed,
            "quest_key": r.quest_key,
            "reward": r.reward,
            "already": r.already,
            "points": r.points,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_quest_claim_achievement(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(quest_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid quest id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store
        .claim_achievement_quest(actor.forum_user.id, quest_id)
        .await
    {
        Ok(stats) => Json(serde_json::json!({ "ok": true, "stats": stats })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_decorations(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let store = state.forum_store(&host_of(&headers));
    match store.decorations().await {
        Ok(items) => {
            Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() }))
                .into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_buy_decoration(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Some(item_id) = body_i64(&body, "item_id") else {
        return json_error(StatusCode::BAD_REQUEST, "缺少 item_id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.buy_decoration(actor.forum_user.id, item_id).await {
        Ok(r) => Json(serde_json::json!({
            "ok": true,
            "bought": r.bought,
            "already_owned": r.already_owned,
            "item_id": r.item_id,
            "item_name": r.item_name,
            "cost": r.cost,
            "coins": r.coins,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_equip_decoration(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Some(item_id) = body_i64(&body, "item_id") else {
        return json_error(StatusCode::BAD_REQUEST, "缺少 item_id");
    };
    let slot = body_str(&body, "type").trim();
    let store = state.forum_store(&host_of(&headers));
    match store
        .equip_decoration(actor.forum_user.id, item_id, slot)
        .await
    {
        Ok(r) => Json(serde_json::json!({
            "ok": true,
            "equipped": r.equipped,
            "coins": r.coins,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_products(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let store = state.forum_store(&host_of(&headers));
    let cat = params.get("cat").map(String::as_str);
    let q = params.get("q").map(String::as_str);
    match store.shop_products(cat, q).await {
        Ok(items) => {
            Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() }))
                .into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_create_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(resp) => return resp,
    };
    let mut items: Vec<(i64, i64)> = Vec::new();
    if let Some(arr) = body.get("items").and_then(|v| v.as_array()) {
        for it in arr {
            let id = it
                .get("id")
                .and_then(|v| {
                    v.as_i64()
                        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
                })
                .unwrap_or(0);
            let qty = it
                .get("qty")
                .and_then(|v| {
                    v.as_i64()
                        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
                })
                .unwrap_or(1);
            if id > 0 {
                items.push((id, qty));
            }
        }
    }
    let store = state.forum_store(&host_of(&headers));
    match store
        .create_shop_order(
            Some(actor.forum_user.id),
            &items,
            body_str(&body, "pay_channel"),
            body_str(&body, "contact"),
            body_str(&body, "buyer_note"),
        )
        .await
    {
        Ok(order) => Json(serde_json::json!({
            "ok": true,
            "order_no": order.order_no,
            "total": order.total,
            "status": order.status,
            "pay_channel": order.pay_channel,
            "order": order,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_order_paid(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(order_no): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(resp) => return resp,
    };
    let store = state.forum_store(&host_of(&headers));
    match store
        .mark_shop_order_paid(
            &order_no,
            Some(actor.forum_user.id),
            actor.role.can_moderate(),
        )
        .await
    {
        Ok(order) => Json(serde_json::json!({ "ok": true, "order": order })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_my_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    match store.my_shop_orders(actor.forum_user.id).await {
        Ok(items) => {
            Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() }))
                .into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_admin_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let status = params.get("status").map(String::as_str);
    let store = state.forum_store(&host_of(&headers));
    match store.admin_shop_orders(status).await {
        Ok(items) => {
            Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() }))
                .into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_admin_ship(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(order_no): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_moderate() {
        return json_error(StatusCode::FORBIDDEN, "该操作需要管理员或编辑权限");
    }
    let store = state.forum_store(&host_of(&headers));
    match store
        .ship_shop_order(actor.forum_user.id, &order_no, body_str(&body, "ship_note"))
        .await
    {
        Ok(order) => Json(serde_json::json!({ "ok": true, "order": order })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_tip(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let discussion_id = body_i64(&body, "discussionId")
        .or_else(|| body_i64(&body, "discussion_id"))
        .unwrap_or(0);
    let amount = body_i64(&body, "amount").unwrap_or(0);
    let store = state.forum_store(&host_of(&headers));
    match store
        .tip_discussion(actor.forum_user.id, discussion_id, amount)
        .await
    {
        Ok(r) => Json(serde_json::json!({
            "ok": true,
            "amount": r.amount,
            "left": r.left,
            "total": r.total,
            "to_points": r.to_points,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_tips(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let store = state.forum_store(&host_of(&headers));
    let mut ids: Vec<i64> = Vec::new();
    if let Some(raw) = params.get("ids") {
        for part in raw.split(',') {
            if let Ok(id) = part.trim().parse::<i64>() {
                if id > 0 && !ids.contains(&id) {
                    ids.push(id);
                }
            }
        }
    }
    let viewer = resolve_actor(&state, &headers)
        .await
        .ok()
        .flatten()
        .map(|a| a.forum_user.id);
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    match store.tip_totals(&ids, viewer, &today).await {
        Ok((data, mine)) => Json(serde_json::json!({
            "ok": true,
            "data": data,
            "mine": mine,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_coin_ledger(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    match store.coin_ledger(actor.forum_user.id, 100).await {
        Ok(items) => {
            Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() }))
                .into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let store = state.forum_store(&host_of(&headers));
    let settings = store.shop_settings().await.unwrap_or_default();
    Json(serde_json::json!({
        "ok": true,
        "notice": settings.get("cathi_shop_notice").cloned().unwrap_or_default(),
        "pay_name": settings.get("cathi_shop_pay_name").cloned().unwrap_or_default(),
    }))
    .into_response()
}

/* ============================================================================ */
/* P2-5 社区扩展：收藏 / 合集 / 历史 / 关注 / 学习 / 评价 / 投票 / 表情 / 楼中楼     */
/* ============================================================================ */

fn opt_viewer_id(actor: &Option<ForumActor>) -> Option<i64> {
    actor.as_ref().map(|a| a.forum_user.id)
}

pub(super) async fn handle_forum_bookmark_toggle(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(discussion_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid discussion id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.toggle_bookmark(actor.forum_user.id, discussion_id).await {
        Ok(bookmarked) => Json(serde_json::json!({ "ok": true, "bookmarked": bookmarked })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_bookmarks(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let page = params.get("page").and_then(|v| v.parse::<i64>().ok()).unwrap_or(1);
    let limit = params.get("limit").and_then(|v| v.parse::<i64>().ok()).unwrap_or(50);
    let store = state.forum_store(&host_of(&headers));
    match store.list_bookmarks(actor.forum_user.id, page, limit).await {
        Ok((items, total)) => Json(serde_json::json!({ "ok": true, "items": items, "total": total })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_history(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    match store.list_history(actor.forum_user.id, 100).await {
        Ok(items) => Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_history_clear(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    match store.clear_history(actor.forum_user.id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_collections_list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    match store.list_collections(actor.forum_user.id, Some(actor.forum_user.id)).await {
        Ok(items) => Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_user_collections(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let Ok(owner_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid user id");
    };
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store.list_collections(owner_id, opt_viewer_id(&actor)).await {
        Ok(items) => Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_collection_create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    let is_public = body.get("is_public").and_then(|v| v.as_bool()).unwrap_or(false);
    match store
        .create_collection(
            actor.forum_user.id,
            body_str(&body, "title"),
            body_str(&body, "description"),
            is_public,
            body_str(&body, "kind"),
        )
        .await
    {
        Ok(c) => Json(serde_json::json!({ "ok": true, "collection": c })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_collection_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let Ok(collection_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid collection id");
    };
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store.collection_detail(opt_viewer_id(&actor), collection_id).await {
        Ok(c) => Json(serde_json::json!({ "ok": true, "collection": c })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_collection_update(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(collection_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid collection id");
    };
    let is_public = body.get("is_public").and_then(|v| v.as_bool()).unwrap_or(false);
    let store = state.forum_store(&host_of(&headers));
    match store
        .update_collection(
            actor.forum_user.id,
            collection_id,
            body_str(&body, "title"),
            body_str(&body, "description"),
            is_public,
        )
        .await
    {
        Ok(c) => Json(serde_json::json!({ "ok": true, "collection": c })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_collection_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(collection_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid collection id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.delete_collection(actor.forum_user.id, collection_id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_collection_add_item(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(collection_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid collection id");
    };
    let Some(discussion_id) = body_i64(&body, "discussion_id") else {
        return json_error(StatusCode::BAD_REQUEST, "缺少 discussion_id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store
        .add_collection_item(
            actor.forum_user.id,
            collection_id,
            discussion_id,
            body_str(&body, "note"),
        )
        .await
    {
        Ok(c) => Json(serde_json::json!({ "ok": true, "collection": c })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_collection_remove_item(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((raw_cid, raw_did)): Path<(String, String)>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let (Ok(cid), Ok(did)) = (raw_cid.parse::<i64>(), raw_did.parse::<i64>()) else {
        return json_error(StatusCode::BAD_REQUEST, "invalid id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.remove_collection_item(actor.forum_user.id, cid, did).await {
        Ok(c) => Json(serde_json::json!({ "ok": true, "collection": c })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_user_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let Ok(target_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid user id");
    };
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store.user_profile(opt_viewer_id(&actor), target_id).await {
        Ok(p) => Json(serde_json::json!({ "ok": true, "profile": p })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_delete_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !actor.role.can_manage_users() {
        return json_error(StatusCode::FORBIDDEN, "仅管理员可删除用户");
    }
    let Ok(target_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid user id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.delete_forum_user(actor.forum_user.id, target_id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true, "deleted_user_id": target_id })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_user_connections(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let Ok(target_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid user id");
    };
    let kind = params.get("type").map(String::as_str).unwrap_or("followers");
    let store = state.forum_store(&host_of(&headers));
    match store.user_connections(target_id, kind).await {
        Ok(items) => Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_user_follow(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(target_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid user id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.toggle_follow(actor.forum_user.id, target_id).await {
        Ok((following, followers)) => {
            Json(serde_json::json!({ "ok": true, "following": following, "followers": followers })).into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_tag_follow(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(tag_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid tag id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.toggle_tag_follow(actor.forum_user.id, tag_id).await {
        Ok((following, followers)) => {
            Json(serde_json::json!({ "ok": true, "following": following, "followers": followers })).into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_my_tag_follows(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    let ids = store.user_followed_tag_ids(actor.forum_user.id).await.unwrap_or_default();
    Json(serde_json::json!({ "ok": true, "tag_ids": ids })).into_response()
}

pub(super) async fn handle_forum_me_likes(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let page = params.get("page").and_then(|v| v.parse::<i64>().ok()).unwrap_or(1);
    let limit = params.get("limit").and_then(|v| v.parse::<i64>().ok()).unwrap_or(50);
    let store = state.forum_store(&host_of(&headers));
    match store
        .list_liked_discussions(&actor.auth_id, page, limit)
        .await
    {
        Ok((items, total)) => Json(serde_json::json!({ "ok": true, "items": items, "total": total })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_recent_users(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let limit = params.get("limit").and_then(|v| v.parse::<i64>().ok()).unwrap_or(8);
    let store = state.forum_store(&host_of(&headers));
    match store.recent_users(limit).await {
        Ok(items) => Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() })).into_response(),
        Err(e) => write_error(e),
    }
}

#[derive(Debug, Clone, serde::Serialize)]
struct HotNewsItem {
    title: String,
    hot: i64,
    url: String,
    label: String,
}

type HotNewsCache = Option<(std::time::Instant, Vec<HotNewsItem>, String)>;
const HOT_NEWS_TTL: std::time::Duration = std::time::Duration::from_secs(600);
static HOT_NEWS_CACHE: std::sync::LazyLock<std::sync::Mutex<HotNewsCache>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(None));

async fn fetch_hot_news() -> Option<(Vec<HotNewsItem>, String)> {
    let client = super::media::outbound_client()
        .timeout(std::time::Duration::from_secs(8))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36")
        .build()
        .ok()?;
    let resp = client
        .get("https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc")
        .header(axum::http::header::ACCEPT, "application/json")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let root: serde_json::Value = resp.json().await.ok()?;
    let arr = root.get("data")?.as_array()?;
    let mut items = Vec::new();
    for x in arr {
        let title = x
            .get("Title")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if title.is_empty() {
            continue;
        }
        let raw_url = x.get("Url").and_then(|v| v.as_str()).unwrap_or("").trim();
        // 只透出 http(s) 链接，避免外部数据带入 javascript:/data: 等危险协议
        let url = if raw_url.starts_with("https://") || raw_url.starts_with("http://") {
            raw_url.to_string()
        } else {
            String::new()
        };
        let hot = x
            .get("HotValue")
            .and_then(|v| {
                v.as_i64()
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
            })
            .unwrap_or(0);
        let label = x
            .get("Label")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        items.push(HotNewsItem {
            title: title.chars().take(80).collect(),
            hot,
            url,
            label: label.chars().take(12).collect(),
        });
        if items.len() >= 40 {
            break;
        }
    }
    if items.is_empty() {
        return None;
    }
    let updated = chrono::Local::now().format("%H:%M").to_string();
    Some((items, updated))
}

pub(super) async fn handle_forum_hot_news() -> axum::response::Response {
    let fresh = {
        let guard = HOT_NEWS_CACHE.lock().ok();
        guard.as_ref().and_then(|g| {
            g.as_ref().and_then(|(at, items, updated)| {
                if at.elapsed() < HOT_NEWS_TTL {
                    Some((items.clone(), updated.clone()))
                } else {
                    None
                }
            })
        })
    };
    if let Some((items, updated)) = fresh {
        return Json(serde_json::json!({
            "ok": true,
            "items": items,
            "updated": updated,
            "source": "今日头条热榜",
            "cached": true,
        }))
        .into_response();
    }
    if let Some((items, updated)) = fetch_hot_news().await {
        if let Ok(mut guard) = HOT_NEWS_CACHE.lock() {
            *guard = Some((std::time::Instant::now(), items.clone(), updated.clone()));
        }
        return Json(serde_json::json!({
            "ok": true,
            "items": items,
            "updated": updated,
            "source": "今日头条热榜",
            "cached": false,
        }))
        .into_response();
    }
    // 抓取失败时返回上一次缓存（如有），前端据此优雅降级
    let stale = HOT_NEWS_CACHE
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|(_, items, updated)| (items.clone(), updated.clone())));
    match stale {
        Some((items, updated)) => Json(serde_json::json!({
            "ok": true,
            "items": items,
            "updated": updated,
            "source": "今日头条热榜",
            "degraded": true,
        }))
        .into_response(),
        None => Json(serde_json::json!({
            "ok": true,
            "items": [],
            "updated": "",
            "source": "今日头条热榜",
            "degraded": true,
        }))
        .into_response(),
    }
}

pub(super) async fn handle_forum_learn_tutorials(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store
        .learn_tutorials(
            opt_viewer_id(&actor),
            params.get("cat").map(String::as_str),
            params.get("q").map(String::as_str),
        )
        .await
    {
        Ok(items) => Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_learn_tutorial(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let Ok(id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid tutorial id");
    };
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store.learn_tutorial(opt_viewer_id(&actor), id).await {
        Ok(t) => Json(serde_json::json!({ "ok": true, "tutorial": t })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_learn_progress(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid tutorial id");
    };
    let steps: Vec<i64> = body
        .get("steps_done")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| v.as_i64()).collect())
        .unwrap_or_default();
    let store = state.forum_store(&host_of(&headers));
    match store.save_learn_progress(actor.forum_user.id, id, &steps).await {
        Ok(p) => Json(serde_json::json!({ "ok": true, "progress": p })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_review_subjects(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let store = state.forum_store(&host_of(&headers));
    match store
        .review_subjects(
            params.get("type").map(String::as_str),
            params.get("q").map(String::as_str),
            params.get("sort").map(String::as_str),
        )
        .await
    {
        Ok(items) => Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_review_subject(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(key): Path<String>,
) -> axum::response::Response {
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store.review_subject_detail(opt_viewer_id(&actor), &key).await {
        Ok(detail) => Json(serde_json::json!({
            "ok": true,
            "subject": detail.subject,
            "ratings": detail.ratings,
            "my_rating": detail.my_rating,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_review_rate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(key): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Some(overall) = body_i64(&body, "overall") else {
        return json_error(StatusCode::BAD_REQUEST, "请选择总评分数（1-10）");
    };
    let mut scores: HashMap<String, i64> = HashMap::new();
    if let Some(obj) = body.get("scores").and_then(|v| v.as_object()) {
        for (k, v) in obj {
            if let Some(n) = v.as_i64() {
                scores.insert(k.clone(), n);
            }
        }
    }
    let store = state.forum_store(&host_of(&headers));
    match store
        .save_review_rating(
            actor.forum_user.id,
            &key,
            overall,
            &scores,
            body_str(&body, "content"),
            body_str(&body, "region"),
            body_str(&body, "age_band"),
            body_str(&body, "gender"),
        )
        .await
    {
        Ok(detail) => Json(serde_json::json!({
            "ok": true,
            "subject": detail.subject,
            "ratings": detail.ratings,
            "my_rating": detail.my_rating,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_reviews(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let Some(product_id) = params.get("product_id").and_then(|v| v.parse::<i64>().ok()) else {
        return json_error(StatusCode::BAD_REQUEST, "缺少 product_id");
    };
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store.shop_reviews(product_id, opt_viewer_id(&actor)).await {
        Ok(summary) => Json(serde_json::json!({
            "ok": true,
            "items": summary.items,
            "total": summary.total,
            "avg": summary.avg,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_shop_review_create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Some(order_id) = body_i64(&body, "order_id") else {
        return json_error(StatusCode::BAD_REQUEST, "缺少 order_id");
    };
    let Some(product_id) = body_i64(&body, "product_id") else {
        return json_error(StatusCode::BAD_REQUEST, "缺少 product_id");
    };
    let Some(rating) = body_i64(&body, "rating") else {
        return json_error(StatusCode::BAD_REQUEST, "请选择 1-5 星评分");
    };
    let store = state.forum_store(&host_of(&headers));
    match store
        .save_shop_review(actor.forum_user.id, order_id, product_id, rating, body_str(&body, "content"))
        .await
    {
        Ok(review) => Json(serde_json::json!({ "ok": true, "review": review })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_polls_list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store.list_polls(opt_viewer_id(&actor), 30).await {
        Ok(items) => Json(serde_json::json!({
            "ok": true,
            "items": items,
            "total": items.len()
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_poll_create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let options: Vec<String> = body
        .get("options")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let store = state.forum_store(&host_of(&headers));
    match store.create_poll(actor.forum_user.id, body_str(&body, "question"), &options).await {
        Ok(poll) => Json(serde_json::json!({ "ok": true, "poll": poll })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_poll_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let Ok(poll_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid poll id");
    };
    let actor = resolve_actor(&state, &headers).await.ok().flatten();
    let store = state.forum_store(&host_of(&headers));
    match store.get_poll(opt_viewer_id(&actor), poll_id).await {
        Ok(poll) => Json(serde_json::json!({ "ok": true, "poll": poll })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_poll_vote(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(poll_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid poll id");
    };
    let Some(option) = body_i64(&body, "option").or_else(|| body_i64(&body, "option_idx")) else {
        return json_error(StatusCode::BAD_REQUEST, "缺少选项");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.vote_poll(actor.forum_user.id, poll_id, option).await {
        Ok(poll) => Json(serde_json::json!({ "ok": true, "poll": poll })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_emojis_list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, false).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let store = state.forum_store(&host_of(&headers));
    match store.list_chat_emojis(actor.forum_user.id).await {
        Ok(items) => Json(serde_json::json!({ "ok": true, "items": items, "total": items.len() })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_emoji_upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    mut multipart: axum::extract::Multipart,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let mut name = String::new();
    let mut bytes: Option<Vec<u8>> = None;
    loop {
        match multipart.next_field().await {
            Ok(Some(field)) => {
                let field_name = field.name().unwrap_or("").to_string();
                let file_name = field.file_name().map(|s| s.to_string());
                if field_name == "name" {
                    if let Ok(txt) = field.text().await {
                        name = txt.trim().to_string();
                    }
                    continue;
                }
                if file_name.is_none() && field_name != "file" {
                    continue;
                }
                match field.bytes().await {
                    Ok(data) => {
                        if data.len() > crate::forum::social::MAX_EMOJI_BYTES {
                            return json_error(StatusCode::PAYLOAD_TOO_LARGE, "表情图片不能超过 1MB");
                        }
                        if name.is_empty() && file_name.is_some() {
                            let fname = file_name.unwrap_or_default();
                            let stem = std::path::Path::new(&fname)
                                .file_stem()
                                .and_then(|s| s.to_str())
                                .unwrap_or("表情");
                            name = stem.chars().take(32).collect();
                        }
                        bytes = Some(data.to_vec());
                        break;
                    }
                    Err(_) => return json_error(StatusCode::BAD_REQUEST, "表情上传失败：文件过大或内容不完整"),
                }
            }
            Ok(None) => break,
            Err(_) => return json_error(StatusCode::BAD_REQUEST, "上传内容解析失败"),
        }
    }
    let Some(data) = bytes else {
        return json_error(StatusCode::BAD_REQUEST, "请选择要上传的表情图片");
    };
    let (ext, hash) = match crate::forum::social::validate_emoji_image(&data) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let dir = state.forum_emojis_dir(&host_of(&headers));
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("表情目录创建失败: {e}"));
    }
    let path = dir.join(format!("{hash}.{ext}"));
    if !path.exists() {
        if let Err(e) = std::fs::write(&path, &data) {
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("表情写入失败: {e}"));
        }
    }
    let store = state.forum_store(&host_of(&headers));
    let emoji_name = if name.trim().is_empty() { "表情".to_string() } else { name };
    match store.add_chat_emoji(actor.forum_user.id, &emoji_name, &hash, ext).await {
        Ok(emoji) => Json(serde_json::json!({ "ok": true, "emoji": emoji })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_emoji_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(emoji_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid emoji id");
    };
    let store = state.forum_store(&host_of(&headers));
    match store.delete_chat_emoji(actor.forum_user.id, emoji_id).await {
        Ok(file_to_remove) => {
            if let Some(file) = file_to_remove {
                let dir = state.forum_emojis_dir(&host_of(&headers));
                let _ = std::fs::remove_file(dir.join(file));
            }
            Json(serde_json::json!({ "ok": true })).into_response()
        }
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_emoji_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(path): Path<String>,
) -> axum::response::Response {
    if path.is_empty()
        || path.contains('/')
        || path.contains('\\')
        || path.contains("..")
        || !path
            .rsplit_once('.')
            .map(|(h, ext)| {
                h.len() == 64
                    && h.chars().all(|c| c.is_ascii_hexdigit())
                    && matches!(ext, "png" | "jpg" | "gif" | "webp")
            })
            .unwrap_or(false)
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let base = state.forum_emojis_dir(&host_of(&headers));
    let base_str = base.to_string_lossy().into_owned();
    let Some(file_path) = crate::fs_util::safe_join(&base_str, &path) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    if let Ok(content) = tokio::fs::read(&file_path).await {
        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
        return axum::response::Response::builder()
            .header(header::CONTENT_TYPE, mime.as_ref())
            .header(axum::http::header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .header(axum::http::header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(axum::body::Body::from(content))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }
    StatusCode::NOT_FOUND.into_response()
}

pub(super) async fn handle_forum_honors(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    let store = state.forum_store(&host_of(&headers));
    let badges = store.badge_catalog().await.unwrap_or_default();
    let levels = store.legacy_levels().await.unwrap_or_default();
    Json(serde_json::json!({ "ok": true, "badges": badges, "legacy_levels": levels })).into_response()
}
// ============================================================================
// 论坛公共聊天室（从旧站 Neon Chat“主群”适配）
// ============================================================================

fn chat_client_ip(headers: &HeaderMap) -> String {
    if let Some(ip) = headers
        .get("x-real-ip")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return ip.chars().take(64).collect();
    }
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(ip) = xff.split(',').map(str::trim).filter(|s| !s.is_empty()).last() {
            return ip.chars().take(64).collect();
        }
    }
    String::new()
}

pub(super) async fn handle_forum_chat_list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(params): Query<HashMap<String, String>>,
) -> axum::response::Response {
    let after_id = params
        .get("after_id")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0)
        .max(0);
    let limit = params
        .get("limit")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(crate::forum::chat::CHAT_LIST_LIMIT);
    let store = state.forum_store(&host_of(&headers));
    match store.list_chat_messages(after_id, limit).await {
        Ok(messages) => Json(serde_json::json!({
            "ok": true,
            "messages": messages,
        }))
        .into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_chat_create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let content = body_str(&body, "content");
    let store = state.forum_store(&host_of(&headers));
    let ip = chat_client_ip(&headers);
    match store.post_chat_message(actor.forum_user.id, content, &ip).await {
        Ok(message) => Json(serde_json::json!({ "ok": true, "message": message })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_chat_edit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(message_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid message id");
    };
    let content = body_str(&body, "content");
    let store = state.forum_store(&host_of(&headers));
    let can_moderate = actor.role.can_moderate();
    match store
        .edit_chat_message(message_id, actor.forum_user.id, can_moderate, content)
        .await
    {
        Ok(message) => Json(serde_json::json!({ "ok": true, "message": message })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_chat_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> axum::response::Response {
    let actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let Ok(message_id) = raw_id.parse::<i64>() else {
        return json_error(StatusCode::BAD_REQUEST, "invalid message id");
    };
    let store = state.forum_store(&host_of(&headers));
    let can_moderate = actor.role.can_moderate();
    match store
        .delete_chat_message(message_id, actor.forum_user.id, can_moderate)
        .await
    {
        Ok(()) => Json(serde_json::json!({ "ok": true, "id": message_id })).into_response(),
        Err(e) => write_error(e),
    }
}

pub(super) async fn handle_forum_chat_upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    mut multipart: axum::extract::Multipart,
) -> axum::response::Response {
    let _actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let mut bytes: Option<Vec<u8>> = None;
    loop {
        match multipart.next_field().await {
            Ok(Some(field)) => {
                let field_name = field.name().unwrap_or("").to_string();
                if field_name != "file" && field.file_name().is_none() {
                    continue;
                }
                match field.bytes().await {
                    Ok(data) => {
                        if data.len() > crate::forum::chat::MAX_CHAT_IMAGE_BYTES {
                            return json_error(StatusCode::PAYLOAD_TOO_LARGE, "聊天图片不能超过 5MB");
                        }
                        bytes = Some(data.to_vec());
                        break;
                    }
                    Err(_) => return json_error(StatusCode::BAD_REQUEST, "图片上传失败：文件过大或内容不完整"),
                }
            }
            Ok(None) => break,
            Err(_) => return json_error(StatusCode::BAD_REQUEST, "上传内容解析失败"),
        }
    }
    let Some(data) = bytes else {
        return json_error(StatusCode::BAD_REQUEST, "请选择要上传的图片");
    };
    let (ext, hash) = match crate::forum::chat::validate_chat_image(&data) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let host = host_of(&headers);
    let dir = state.forum_chat_images_dir(&host);
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("聊天图片目录创建失败: {e}"));
    }
    let path = dir.join(format!("{hash}.{ext}"));
    if !path.exists() {
        if let Err(e) = std::fs::write(&path, &data) {
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("聊天图片写入失败: {e}"));
        }
    }
    Json(serde_json::json!({
        "ok": true,
        "url": format!("/forum-chat-images/{hash}.{ext}"),
    }))
    .into_response()
}

pub(super) async fn handle_forum_chat_image_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(path): Path<String>,
) -> axum::response::Response {
    if path.is_empty()
        || path.contains('/')
        || path.contains('\\')
        || path.contains("..")
        || !path
            .rsplit_once('.')
            .map(|(h, ext)| {
                h.len() == 64
                    && h.chars().all(|c| c.is_ascii_hexdigit())
                    && matches!(ext, "png" | "jpg" | "gif" | "webp")
            })
            .unwrap_or(false)
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let base = state.forum_chat_images_dir(&host_of(&headers));
    let base_str = base.to_string_lossy().into_owned();
    let Some(file_path) = crate::fs_util::safe_join(&base_str, &path) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    if let Ok(content) = tokio::fs::read(&file_path).await {
        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
        return axum::response::Response::builder()
            .header(header::CONTENT_TYPE, mime.as_ref())
            .header(axum::http::header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .header(axum::http::header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(axum::body::Body::from(content))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }
    StatusCode::NOT_FOUND.into_response()
}

/// 帖子图片上传（图集 / 长文封面 / 连载章节配图）。
pub(super) async fn handle_forum_image_upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    mut multipart: axum::extract::Multipart,
) -> axum::response::Response {
    let _actor = match require_actor(&state, &headers, true).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let mut bytes: Option<Vec<u8>> = None;
    loop {
        match multipart.next_field().await {
            Ok(Some(field)) => {
                let field_name = field.name().unwrap_or("").to_string();
                if field_name != "file" && field.file_name().is_none() {
                    continue;
                }
                match field.bytes().await {
                    Ok(data) => {
                        if data.len() > crate::forum::chat::MAX_CHAT_IMAGE_BYTES {
                            return json_error(StatusCode::PAYLOAD_TOO_LARGE, "图片不能超过 5MB");
                        }
                        bytes = Some(data.to_vec());
                        break;
                    }
                    Err(_) => return json_error(StatusCode::BAD_REQUEST, "图片上传失败：文件过大或内容不完整"),
                }
            }
            Ok(None) => break,
            Err(_) => return json_error(StatusCode::BAD_REQUEST, "上传内容解析失败"),
        }
    }
    let Some(data) = bytes else {
        return json_error(StatusCode::BAD_REQUEST, "请选择要上传的图片");
    };
    let (ext, hash) = match crate::forum::chat::validate_chat_image(&data) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let host = host_of(&headers);
    let dir = state.forum_post_images_dir(&host);
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("帖子图片目录创建失败: {e}"));
    }
    let path = dir.join(format!("{hash}.{ext}"));
    if !path.exists() {
        if let Err(e) = std::fs::write(&path, &data) {
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("帖子图片写入失败: {e}"));
        }
    }
    Json(serde_json::json!({
        "ok": true,
        "url": format!("/forum-images/{hash}.{ext}"),
    }))
    .into_response()
}

pub(super) async fn handle_forum_image_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(path): Path<String>,
) -> axum::response::Response {
    if path.is_empty()
        || path.contains('/')
        || path.contains('\\')
        || path.contains("..")
        || !path
            .rsplit_once('.')
            .map(|(h, ext)| {
                h.len() == 64
                    && h.chars().all(|c| c.is_ascii_hexdigit())
                    && matches!(ext, "png" | "jpg" | "gif" | "webp")
            })
            .unwrap_or(false)
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let base = state.forum_post_images_dir(&host_of(&headers));
    let base_str = base.to_string_lossy().into_owned();
    let Some(file_path) = crate::fs_util::safe_join(&base_str, &path) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    if let Ok(content) = tokio::fs::read(&file_path).await {
        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
        return axum::response::Response::builder()
            .header(header::CONTENT_TYPE, mime.as_ref())
            .header(axum::http::header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .header(axum::http::header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(axum::body::Body::from(content))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }
    StatusCode::NOT_FOUND.into_response()
}

