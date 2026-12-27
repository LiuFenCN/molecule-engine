// 首次部署初始化向导：站点标题/描述/域名/模板 + 首个管理员账号。
// 只在 config.setup_completed = false 时开放；提交后写入 config.toml 并提示重启生效。
use super::*;
use axum::extract::Path as AxumPath;
use std::sync::atomic::Ordering;
use tokio::io::AsyncWriteExt;

#[derive(Deserialize)]
pub struct SetupCompleteRequest {
    #[serde(default)]
    pub site_title: String,
    #[serde(default)]
    pub site_description: String,
    #[serde(default)]
    pub site_domain: String,
    #[serde(default)]
    pub template: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub password: String,
}

fn setup_dir(state: &AppState) -> std::path::PathBuf {
    project_root(state).join(&state.config.build.public_dir).join("setup")
}

pub(super) fn validate_setup_template_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name != "."
        && name != ".."
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// 扫描 `templates/<name>/template.toml` 供初始化向导选择模板。
pub(super) fn discover_setup_templates(state: &AppState) -> Vec<serde_json::Value> {
    #[derive(Deserialize, Default)]
    struct TemplateMeta {
        #[serde(default)]
        display_name: String,
        #[serde(default)]
        description: String,
    }
    let templates_dir = project_root(state).join("templates");
    let mut names: Vec<String> = std::fs::read_dir(&templates_dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| {
                    let name = e.file_name().into_string().ok()?;
                    if !validate_setup_template_name(&name) {
                        return None;
                    }
                    if e.path().join("template.toml").is_file() {
                        Some(name)
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
        .into_iter()
        .map(|name| {
            let raw = std::fs::read_to_string(templates_dir.join(&name).join("template.toml"))
                .unwrap_or_default();
            let meta: TemplateMeta = toml::from_str(&raw).unwrap_or_default();
            let display_name = if meta.display_name.trim().is_empty() {
                name.clone()
            } else {
                meta.display_name.trim().to_string()
            };
            serde_json::json!({
                "id": name,
                "name": display_name,
                "description": meta.description.trim(),
            })
        })
        .collect()
}

pub(super) async fn handle_setup_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    let pending_restart = state.setup_pending_restart.load(Ordering::Relaxed);
    let mut resp = Json(serde_json::json!({
        "success": true,
        "needs_setup": !state.config.setup_completed,
        "pending_restart": pending_restart,
        "boot_id": boot_id(),
        "templates": discover_setup_templates(&state),
    }))
    .into_response();
    // 为初始化提交下发双提交 CSRF Cookie（已有则沿用），防止跨站伪造首次初始化。
    let existing = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|c| cookie_value(c, "csrf_token"))
        .unwrap_or_default();
    if existing.is_empty() {
        let token = crate::middleware::auth::generate_session_token();
        let cookie = format!("csrf_token={}; Path=/; SameSite=Lax", token);
        if let Ok(v) = HeaderValue::from_str(&cookie) {
            resp.headers_mut().append(header::SET_COOKIE, v);
        }
    }
    resp
}

/// 校验初始化提交的双提交 CSRF：请求头 X-CSRF-Token 必须等于 csrf_token Cookie。
fn verify_setup_csrf(headers: &HeaderMap) -> bool {
    let cookie = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|c| cookie_value(c, "csrf_token"))
        .unwrap_or_default();
    let header_token = headers
        .get("X-CSRF-Token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    !cookie.is_empty() && cookie == header_token
}

fn setup_error(status: StatusCode, message: &str) -> Response {
    (status, Json(serde_json::json!({
        "success": false,
        "error": message,
    })))
        .into_response()
}

fn copy_missing_files(src: &std::path::Path, dst: &std::path::Path) -> crate::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_missing_files(&from, &to)?;
        } else if !to.exists() {
            std::fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

/// 把初始化结果写回 config.toml：setup_completed = true，并追加 [[sites]]。
fn write_setup_config(
    config_path: &std::path::Path,
    state: &AppState,
    req: &SetupCompleteRequest,
    site_id: &str,
    domain: &str,
    url: &str,
    template: &str,
) -> crate::Result<()> {
    use toml_edit::{value, ArrayOfTables, DocumentMut, Item, Table};

    let raw = std::fs::read_to_string(config_path)?;
    let mut doc: DocumentMut = raw
        .parse()
        .map_err(|e| crate::Error::Config(format!("{} 解析失败: {}", config_path.display(), e)))?;

    doc["setup_completed"] = value(true);

    let mut table = Table::new();
    table["id"] = value(site_id);
    table["domain"] = value(domain);
    table["default"] = value(true);
    table["title"] = value(req.site_title.trim());
    table["description"] = value(req.site_description.trim());
    table["url"] = value(url);
    table["author"] = value(req.username.trim());
    table["language"] = value(state.config.site.language.clone());
    table["content_dir"] = value("content");
    table["theme"] = value(state.config.theme.active.clone());
    table["themes_dir"] = value(state.config.theme.themes_dir.to_string_lossy().to_string());
    table["template"] = value(template);
    table["admin_enabled"] = value(true);

    if let Some(existing) = doc.as_table_mut().get_mut("sites") {
        match existing {
            Item::ArrayOfTables(aot) => aot.push(table),
            _ => {
                return Err(crate::Error::Config(
                    "config.toml 里的 sites 不是 [[sites]] 数组表，请先手工修正".to_string(),
                ));
            }
        }
    } else {
        let mut aot = ArrayOfTables::new();
        aot.push(table);
        doc.as_table_mut().insert("sites", Item::ArrayOfTables(aot));
    }

    std::fs::write(config_path, doc.to_string())?;
    Ok(())
}

pub(super) async fn handle_setup_complete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<SetupCompleteRequest>,
) -> Response {
    if state.config.setup_completed {
        return setup_error(StatusCode::CONFLICT, "站点已经初始化完成，无需重复配置");
    }
    if !verify_setup_csrf(&headers) {
        return setup_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新初始化页面后重试");
    }
    if state.setup_pending_restart.load(Ordering::Relaxed) {
        return setup_error(StatusCode::CONFLICT, "初始化配置已保存，请重启引擎使配置生效");
    }

    let site_title = req.site_title.trim().to_string();
    // 模板不强制选择：留空即创建空白站点（blank 模板只提供一个静态页面）。
    let template = if req.template.trim().is_empty() {
        "blank".to_string()
    } else {
        req.template.trim().to_string()
    };
    let username = req.username.trim().to_string();
    let email = req.email.trim().to_string();
    let password = req.password.clone();
    let mut domain = req.site_domain.trim().to_lowercase();
    domain = domain
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_string();

    if site_title.is_empty() || site_title.chars().count() > 80 {
        return setup_error(StatusCode::BAD_REQUEST, "站点标题不能为空，且不超过 80 个字符");
    }
    if !validate_setup_template_name(&template) {
        return setup_error(StatusCode::BAD_REQUEST, "模板名不合法");
    }
    let templates = discover_setup_templates(&state);
    if !templates.iter().any(|t| t["id"] == template) {
        return setup_error(StatusCode::BAD_REQUEST, "所选模板不存在");
    }
    if !domain.is_empty()
        && !domain
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '*' | '_'))
    {
        return setup_error(StatusCode::BAD_REQUEST, "站点域名格式不正确（只填主机名，如 blog.example.com）");
    }
    let uname_ok = (3..=32).contains(&username.len())
        && username
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !uname_ok {
        return setup_error(StatusCode::BAD_REQUEST, "管理员用户名需为 3–32 位字母、数字、_ 或 -");
    }
    if !email.contains('@') || email.len() > 120 || email.contains(char::is_whitespace) {
        return setup_error(StatusCode::BAD_REQUEST, "管理员邮箱格式不正确");
    }
    if password.len() < 8 || password.len() > 128 {
        return setup_error(StatusCode::BAD_REQUEST, "管理员密码至少 8 位（不超过 128 位）");
    }

    let Some(config_path) = state.config.config_path.clone() else {
        return setup_error(StatusCode::INTERNAL_SERVER_ERROR, "无法定位配置文件，初始化失败");
    };
    let is_toml = config_path
        .extension()
        .map(|e| e.to_string_lossy().eq_ignore_ascii_case("toml"))
        .unwrap_or(false);
    if !is_toml {
        return setup_error(StatusCode::BAD_REQUEST, "初始化向导只支持 TOML 配置文件");
    }

    // 模板存在性再按文件系统校验一次，防止目录穿越
    let root = project_root(&state);
    let tpl_content = root.join("templates").join(&template).join("content");
    if !root.join("templates").join(&template).join("template.toml").is_file() {
        return setup_error(StatusCode::BAD_REQUEST, "所选模板文件缺失");
    }

    let site_id = "main";
    let content_dir = root.join("content");
    if tpl_content.is_dir() {
        if let Err(e) = copy_missing_files(&tpl_content, &content_dir) {
            return setup_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("复制模板内容失败: {}", e));
        }
    } else {
        let _ = std::fs::create_dir_all(&content_dir);
    }
    // 导航模板首屏数据：首次部署时从示例数据生成 all.json，避免简单导航首屏为空/加载失败。
    if template == "nav" {
        let nav_dir = root.join("public").join("navcathi");
        let example = nav_dir.join("all.example.json");
        let target = nav_dir.join("index").join("all.json");
        if !target.exists() && example.is_file() {
            if let Some(parent) = target.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Err(e) = std::fs::copy(&example, &target) {
                tracing::warn!("复制导航示例数据失败: {}", e);
            }
        }
    }

    if let Err(e) = state
        .user_store
        .add_user(&username, &username, &password, &email, crate::user::UserRole::Admin)
        .await
    {
        return setup_error(StatusCode::BAD_REQUEST, &format!("创建管理员失败: {}", e));
    }

    let url = if domain.is_empty() {
        String::new()
    } else {
        format!("https://{}", domain.trim_start_matches("*.").trim_start_matches('.'))
    };
    if let Err(e) = write_setup_config(&config_path, &state, &req, site_id, &domain, &url, &template) {
        return setup_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("保存配置失败: {}", e));
    }

    state.setup_pending_restart.store(true, Ordering::Relaxed);
    tracing::info!(
        "初始站点已创建: id={}, title={}, template={}; 重启引擎后生效",
        site_id,
        site_title,
        template
    );

    Json(serde_json::json!({
        "success": true,
        "pending_restart": true,
        "site": {
            "id": site_id,
            "title": site_title,
            "domain": domain,
            "template": template,
        },
        "admin": { "username": username },
        "message": "配置已保存，请重启引擎后访问站点",
    }))
    .into_response()
}

fn local_users_summary(root: &std::path::Path) -> (usize, Vec<String>) {
    let path = root.join("data").join("users.json");
    let Ok(raw) = std::fs::read_to_string(path) else {
        return (0, Vec::new());
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return (0, Vec::new());
    };
    let users = val
        .get("users")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let admins = users
        .iter()
        .filter(|u| {
            u.get("role")
                .and_then(|r| r.as_str())
                .map(|r| r.eq_ignore_ascii_case("admin"))
                .unwrap_or(false)
        })
        .filter_map(|u| u.get("username").and_then(|n| n.as_str()).map(|s| s.to_string()))
        .collect();
    (users.len(), admins)
}

fn validate_import_admin_fields(
    username: &str,
    email: &str,
    password: &str,
) -> std::result::Result<(), String> {
    let uname_ok = (3..=32).contains(&username.len())
        && username
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !uname_ok {
        return Err("管理员用户名需为 3–32 位字母、数字、_ 或 -".to_string());
    }
    if !email.contains('@') || email.len() > 120 || email.contains(char::is_whitespace) {
        return Err("管理员邮箱格式不正确".to_string());
    }
    if password.len() < 8 || password.len() > 128 {
        return Err("管理员密码至少 8 位（不超过 128 位）".to_string());
    }
    Ok(())
}

/// 首次部署页面上传站点导出包，自动恢复站点配置、内容目录和运行数据。
pub(super) async fn handle_setup_import(
    State(state): State<AppState>,
    headers: HeaderMap,
    mut multipart: axum::extract::Multipart,
) -> Response {
    if state.config.setup_completed {
        return setup_error(StatusCode::CONFLICT, "站点已经初始化完成，不能通过首次部署入口覆盖当前站点");
    }
    if !verify_setup_csrf(&headers) {
        return setup_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新初始化页面后重试");
    }
    if state.setup_pending_restart.load(Ordering::Relaxed) {
        return setup_error(StatusCode::CONFLICT, "初始化配置已保存，请重启引擎使配置生效");
    }
    let Some(config_path) = state.config.config_path.clone() else {
        return setup_error(StatusCode::INTERNAL_SERVER_ERROR, "无法定位配置文件，导入失败");
    };
    let root = project_root(&state);
    let upload_dir = root.join("data").join("backups");
    if let Err(e) = std::fs::create_dir_all(&upload_dir) {
        return setup_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            &format!("无法创建导入临时目录: {e}"),
        );
    }
    let stamp = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let upload_path = upload_dir.join(format!(".setup-import-{stamp}.zip"));

    let mut admin_username = String::new();
    let mut admin_email = String::new();
    let mut admin_password = String::new();
    let mut target_id: Option<String> = None;
    let mut target_domain: Option<String> = None;
    let mut got_file = false;
    let mut total_bytes: u64 = 0;
    const MAX_UPLOAD: u64 = 4 * 1024 * 1024 * 1024;

    loop {
        let field = match multipart.next_field().await {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(e) => {
                let _ = tokio::fs::remove_file(&upload_path).await;
                return setup_error(StatusCode::BAD_REQUEST, &format!("读取上传内容失败: {e}"));
            }
        };
        let name = field.name().unwrap_or_default().to_string();
        if name == "file" {
            got_file = true;
            let mut out = match tokio::fs::File::create(&upload_path).await {
                Ok(f) => f,
                Err(e) => {
                    return setup_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        &format!("创建临时文件失败: {e}"),
                    );
                }
            };
            let mut field = field;
            loop {
                match field.chunk().await {
                    Ok(Some(chunk)) => {
                        total_bytes = total_bytes.saturating_add(chunk.len() as u64);
                        if total_bytes > MAX_UPLOAD {
                            let _ = out.shutdown().await;
                            let _ = tokio::fs::remove_file(&upload_path).await;
                            return setup_error(
                                StatusCode::PAYLOAD_TOO_LARGE,
                                "站点包超过 4GB 上限，请拆分站点后再导入",
                            );
                        }
                        if let Err(e) = out.write_all(&chunk).await {
                            let _ = tokio::fs::remove_file(&upload_path).await;
                            return setup_error(
                                StatusCode::INTERNAL_SERVER_ERROR,
                                &format!("写入上传文件失败: {e}"),
                            );
                        }
                    }
                    Ok(None) => break,
                    Err(e) => {
                        let _ = out.shutdown().await;
                        let _ = tokio::fs::remove_file(&upload_path).await;
                        return setup_error(StatusCode::BAD_REQUEST, &format!("上传中断: {e}"));
                    }
                }
            }
            let _ = out.flush().await;
        } else {
            let value = match field.text().await {
                Ok(v) => v,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&upload_path).await;
                    return setup_error(StatusCode::BAD_REQUEST, &format!("读取表单字段失败: {e}"));
                }
            };
            match name.as_str() {
                "admin_username" => admin_username = value.trim().to_string(),
                "admin_email" => admin_email = value.trim().to_string(),
                "admin_password" => admin_password = value,
                "target_id" => {
                    let v = value.trim().to_ascii_lowercase();
                    if !v.is_empty() {
                        target_id = Some(v);
                    }
                }
                "target_domain" => {
                    let v = value.trim().to_ascii_lowercase();
                    if !v.is_empty() {
                        target_domain = Some(v);
                    }
                }
                _ => {}
            }
        }
    }

    if !got_file || total_bytes == 0 {
        let _ = tokio::fs::remove_file(&upload_path).await;
        return setup_error(StatusCode::BAD_REQUEST, "请选择要导入的站点数据包 zip");
    }

    // 整实例快照：与单站点包分流处理。
    let kind_path = upload_path.clone();
    let kind = match tokio::task::spawn_blocking(move || crate::site_archive::archive_kind(&kind_path)).await {
        Ok(Ok(k)) => k,
        Ok(Err(e)) => {
            let _ = tokio::fs::remove_file(&upload_path).await;
            return setup_error(StatusCode::BAD_REQUEST, &e.to_string());
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&upload_path).await;
            return setup_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("校验压缩包失败: {e}"));
        }
    };
    if kind == "instance" {
        let inspect_path = upload_path.clone();
        let inspection = match tokio::task::spawn_blocking(move || {
            crate::site_archive::inspect_instance_archive(&inspect_path)
        })
        .await
        {
            Ok(Ok(info)) => info,
            Ok(Err(e)) => {
                let _ = tokio::fs::remove_file(&upload_path).await;
                return setup_error(StatusCode::BAD_REQUEST, &e.to_string());
            }
            Err(e) => {
                let _ = tokio::fs::remove_file(&upload_path).await;
                return setup_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("校验整实例快照失败: {e}"));
            }
        };
        let (local_users_before, _) = local_users_summary(&root);
        let will_restore_users = local_users_before == 0 && inspection.users_count > 0;
        let needs_admin = local_users_before == 0 && !will_restore_users;
        if needs_admin {
            if let Err(msg) = validate_import_admin_fields(&admin_username, &admin_email, &admin_password) {
                let _ = tokio::fs::remove_file(&upload_path).await;
                return setup_error(
                    StatusCode::BAD_REQUEST,
                    &format!("这个整实例快照不包含管理员账号，还需要填写管理员信息：{msg}"),
                );
            }
        }
        let apply_root = root.clone();
        let apply_cfg = config_path.clone();
        let apply_zip = upload_path.clone();
        let options = crate::site_archive::InstanceImportOptions { allow_replace: true };
        state.forum_stores.close_all().await;
        let apply_res = tokio::task::spawn_blocking(move || {
            crate::site_archive::apply_instance_archive(&apply_root, &apply_cfg, &apply_zip, &options)
        })
        .await;
        let _ = tokio::fs::remove_file(&upload_path).await;
        let mut applied = match apply_res {
            Ok(Ok(a)) => a,
            Ok(Err(e)) => return setup_error(StatusCode::BAD_REQUEST, &e.to_string()),
            Err(e) => {
                return setup_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    &format!("恢复整实例快照失败: {e}"),
                );
            }
        };
        let mut admin_created = false;
        if needs_admin {
            if let Err(e) = state
                .user_store
                .add_user(
                    &admin_username,
                    &admin_username,
                    &admin_password,
                    &admin_email,
                    crate::user::UserRole::Admin,
                )
                .await
            {
                return setup_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    &format!("整实例快照已恢复，但创建管理员失败: {e}"),
                );
            }
            admin_created = true;
            let (count, admins) = local_users_summary(&root);
            applied.local_users_count = count;
            applied.admin_usernames = admins;
        }
        state.setup_pending_restart.store(true, Ordering::Relaxed);
        tracing::info!(
            "整实例快照导入完成: sites={}, content_files={}, data_files={}, users={}, admin_created={}",
            applied.site_count,
            applied.content_files,
            applied.data_files,
            applied.local_users_count,
            admin_created
        );
        return Json(serde_json::json!({
            "success": true,
            "pending_restart": true,
            "kind": "instance",
            "instance": {
                "site_count": applied.site_count,
                "sites": applied.sites,
            },
            "restored": {
                "content_files": applied.content_files,
                "data_files": applied.data_files,
                "nav_files": applied.nav_files,
                "local_users": applied.local_users_count,
                "admin_usernames": applied.admin_usernames,
                "admin_created": admin_created,
                "shared_users": will_restore_users || (!admin_created && applied.local_users_count > 0),
            },
            "message": "整实例快照已恢复，请重启引擎后访问站点",
        }))
        .into_response();
    }

    let inspect_path = upload_path.clone();
    let inspection = match tokio::task::spawn_blocking(move || {
        crate::site_archive::inspect_site_archive(&inspect_path)
    })
    .await
    {
        Ok(Ok(info)) => info,
        Ok(Err(e)) => {
            let _ = tokio::fs::remove_file(&upload_path).await;
            return setup_error(StatusCode::BAD_REQUEST, &e.to_string());
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&upload_path).await;
            return setup_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("校验站点包失败: {e}"));
        }
    };

    let (local_users_before, _) = local_users_summary(&root);
    let will_restore_users =
        local_users_before == 0 && inspection.shared_users_count > 0;
    let needs_admin = local_users_before == 0 && !will_restore_users;
    if needs_admin {
        if let Err(msg) =
            validate_import_admin_fields(&admin_username, &admin_email, &admin_password)
        {
            let _ = tokio::fs::remove_file(&upload_path).await;
            return setup_error(
                StatusCode::BAD_REQUEST,
                &format!("这个站点包不包含管理员账号，还需要填写管理员信息：{msg}"),
            );
        }
    }
    if !admin_username.is_empty()
        && !needs_admin
        && validate_import_admin_fields(&admin_username, &admin_email, &admin_password).is_err()
    {
        // 包里已有账号时表单管理员字段是可选的；填了但不完整就忽略，不阻塞导入。
    }

    let apply_root = root.clone();
    let apply_cfg = config_path.clone();
    let apply_zip = upload_path.clone();
    let options = crate::site_archive::SiteImportOptions {
        target_id,
        target_domain,
    };
    let apply_res = tokio::task::spawn_blocking(move || {
        crate::site_archive::apply_site_archive(&apply_root, &apply_cfg, &apply_zip, &options)
    })
    .await;
    let _ = tokio::fs::remove_file(&upload_path).await;
    let mut applied = match apply_res {
        Ok(Ok(a)) => a,
        Ok(Err(e)) => return setup_error(StatusCode::BAD_REQUEST, &e.to_string()),
        Err(e) => {
            return setup_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                &format!("恢复站点数据失败: {e}"),
            );
        }
    };

    let mut admin_created = false;
    if needs_admin {
        if let Err(e) = state
            .user_store
            .add_user(
                &admin_username,
                &admin_username,
                &admin_password,
                &admin_email,
                crate::user::UserRole::Admin,
            )
            .await
        {
            return setup_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                &format!("站点数据已恢复，但创建管理员失败: {e}"),
            );
        }
        admin_created = true;
        let (count, admins) = local_users_summary(&root);
        applied.local_users_count = count;
        applied.admin_usernames = admins;
    }

    state.setup_pending_restart.store(true, Ordering::Relaxed);
    tracing::info!(
        "站点数据导入完成: id={}, title={}, template={}, content_files={}, data_files={}, users_restored={}, admin_created={}",
        applied.site_id,
        applied.title,
        applied.template,
        applied.content_files,
        applied.data_files,
        applied.shared_users_restored,
        admin_created
    );

    Json(serde_json::json!({
        "success": true,
        "pending_restart": true,
        "site": {
            "id": applied.site_id,
            "title": applied.title,
            "description": applied.description,
            "domain": applied.domain,
            "template": applied.template,
            "default": applied.is_default,
        },
        "restored": {
            "content_files": applied.content_files,
            "data_files": applied.data_files,
            "nav_data": applied.nav_data_restored,
            "shared_users": applied.shared_users_restored,
            "local_users": applied.local_users_count,
            "admin_usernames": applied.admin_usernames,
            "admin_created": admin_created,
        },
        "message": "站点配置与数据已恢复，请重启引擎后访问站点",
    }))
    .into_response()
}

/// 首次部署页上传归档后先预览（支持单站点包与整实例快照），列出站点与冲突提示。
pub(super) async fn handle_setup_preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    multipart: axum::extract::Multipart,
) -> Response {
    if state.config.setup_completed {
        return setup_error(
            StatusCode::CONFLICT,
            "站点已经初始化完成，请登录管理后台在「备份」页预览与导入",
        );
    }
    if !verify_setup_csrf(&headers) {
        return setup_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新初始化页面后重试");
    }
    if state.setup_pending_restart.load(Ordering::Relaxed) {
        return setup_error(StatusCode::CONFLICT, "初始化配置已保存，请重启引擎使配置生效");
    }
    let Some(config_path) = state.config.config_path.clone() else {
        return setup_error(StatusCode::INTERNAL_SERVER_ERROR, "无法定位配置文件，预览失败");
    };
    let root = project_root(&state);
    let upload_dir = root.join("data").join("backups").join("import-previews");
    let upload = match super::admin::read_archive_multipart(
        multipart,
        &upload_dir,
        "setup-preview",
        4 * 1024 * 1024 * 1024,
    )
    .await
    {
        Ok(u) => u,
        Err((status, msg)) => return setup_error(status, &msg),
    };
    let zip_path = upload.path.clone();
    let options = crate::site_archive::SiteImportOptions {
        target_id: upload.target_id.clone(),
        target_domain: upload.target_domain.clone(),
    };
    let preview_root = root.clone();
    let preview_cfg = config_path.clone();
    let res = tokio::task::spawn_blocking(move || {
        crate::site_archive::preview_archive(&preview_root, &preview_cfg, &zip_path, &options, false)
    })
    .await;
    drop(upload);
    match res {
        Ok(Ok(p)) => Json(serde_json::json!({ "success": true, "data": p })).into_response(),
        Ok(Err(e)) => setup_error(StatusCode::BAD_REQUEST, &e.to_string()),
        Err(e) => setup_error(StatusCode::INTERNAL_SERVER_ERROR, &format!("预览失败: {e}")),
    }
}

/// 初始化/首次导入完成后，通过页面按钮直接重启引擎（不要求已登录管理员）。
pub(super) async fn handle_setup_restart(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    let pending = state.setup_pending_restart.load(Ordering::Relaxed);
    if state.config.setup_completed && !pending {
        return setup_error(
            StatusCode::CONFLICT,
            "站点已经初始化完成，请登录管理后台使用「重启引擎」",
        );
    }
    if !verify_setup_csrf(&headers) {
        return setup_error(StatusCode::FORBIDDEN, "CSRF 校验失败，请刷新初始化页面后重试");
    }
    match schedule_restart() {
        Ok(()) => Json(serde_json::json!({
            "success": true,
            "message": "引擎正在重启",
        }))
        .into_response(),
        Err(e) => setup_error(StatusCode::INTERNAL_SERVER_ERROR, &e),
    }
}

pub(super) async fn handle_setup_page(State(state): State<AppState>) -> Response {
    let index = setup_dir(&state).join("index.html");
    match tokio::fs::read_to_string(&index).await {
        Ok(html) => {
            let mut resp = Html(html).into_response();
            resp.headers_mut().insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-cache"),
            );
            resp
        }
        Err(e) => {
            tracing::error!("读取初始化页面失败 ({}): {}", index.display(), e);
            (StatusCode::INTERNAL_SERVER_ERROR, "初始化页面文件缺失").into_response()
        }
    }
}

pub(super) async fn handle_setup_asset(
    State(state): State<AppState>,
    AxumPath(path): AxumPath<String>,
) -> Response {
    let dir = setup_dir(&state);
    let Some(file) = crate::fs_util::safe_join(&dir, &path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !file.is_file() {
        return StatusCode::NOT_FOUND.into_response();
    }
    match tokio::fs::read(&file).await {
        Ok(bytes) => {
            let mut resp = Response::new(Body::from(bytes));
            resp.headers_mut().insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static(guess_asset_mime(&path)),
            );
            resp.headers_mut().insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-cache"),
            );
            resp
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}