// 由 src/server/mod.rs 拆分而来：admin 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;
use axum::extract::Multipart;
use tokio::io::AsyncWriteExt;
use tokio_util::io::ReaderStream;

/// 以流式响应发送文件（导出包 / 快照），避免把 GB 级 zip 整个读入内存。
/// delete_after=true 时在响应流结束或被丢弃后清理临时文件。
struct DownloadFileStream {
    file: tokio::fs::File,
    cleanup_path: Option<std::path::PathBuf>,
}

impl tokio::io::AsyncRead for DownloadFileStream {
    fn poll_read(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buf: &mut tokio::io::ReadBuf<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        std::pin::Pin::new(&mut self.file).poll_read(cx, buf)
    }
}

impl Drop for DownloadFileStream {
    fn drop(&mut self) {
        if let Some(path) = self.cleanup_path.take() {
            let _ = std::fs::remove_file(path);
        }
    }
}

async fn file_download_response(
    path: std::path::PathBuf,
    filename: &str,
    delete_after: bool,
    extra_headers: Vec<(String, String)>,
) -> Response {
    let file = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(e) => {
            if delete_after {
                let _ = tokio::fs::remove_file(&path).await;
            }
            return (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({"success": false, "error": format!("文件不存在: {e}")})),
            )
                .into_response();
        }
    };
    let len = match file.metadata().await {
        Ok(m) => m.len(),
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"success": false, "error": format!("读取文件信息失败: {e}")})),
            )
                .into_response();
        }
    };
    let stream = ReaderStream::with_capacity(
        DownloadFileStream {
            file,
            cleanup_path: if delete_after { Some(path) } else { None },
        },
        64 * 1024,
    );
    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/zip")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{}\"", filename),
        )
        .header(header::CONTENT_LENGTH, len.to_string());
    for (k, v) in extra_headers {
        builder = builder.header(k, v);
    }
    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

// ============================================================================
// Admin handlers (placeholder implementations)
// ============================================================================

pub(super) async fn handle_admin_posts(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let content_dir = state.posts_dir(&host_of(&headers));
    let mut items = Vec::new();

    if let Ok(entries) = std::fs::read_dir(content_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().map_or(false, |e| e == "md") {
                if let Ok(content) = std::fs::read_to_string(&path) {
                    let title = content.lines()
                        .find(|l| l.starts_with("title:"))
                        .and_then(|l| l.splitn(2, ':').nth(1))
                        .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
                        .unwrap_or_else(|| path.file_stem().unwrap_or_default().to_string_lossy().to_string());

                    let date = content.lines()
                        .find(|l| l.starts_with("date:"))
                        .and_then(|l| l.splitn(2, ':').nth(1))
                        .map(|s| s.trim().to_string())
                        .unwrap_or_default();

                    let slug = path.file_stem().unwrap_or_default().to_string_lossy().to_string();

                    items.push(serde_json::json!({
                        "slug": slug,
                        "title": title,
                        "date": date,
                        "status": "published",
                    }));
                }
            }
        }
    }

    items.sort_by(|a, b| b["date"].as_str().unwrap_or("").cmp(a["date"].as_str().unwrap_or("")));
    let item_count = items.len();
    Json(serde_json::json!({"items": items, "categories": [], "item_count": item_count}))
}



pub(super) async fn handle_post_load(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let posts_dir = state.posts_dir(&host_of(&headers));
    let slug = params.get("slug").map(|s| s.as_str()).unwrap_or("");
    if slug.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "slug required"})).into_response();
    }
    let file_path = match crate::fs_util::safe_child(&posts_dir, &format!("{}.md", slug)) {
        Some(p) => p,
        None => return Json(serde_json::json!({"ok": false, "error": "非法的 slug"})).into_response(),
    };
    if let Ok(content) = std::fs::read_to_string(&file_path) {
        let title = content.lines()
            .find(|l| l.starts_with("title:"))
            .and_then(|l| l.splitn(2, ':').nth(1))
            .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
            .unwrap_or_else(|| slug.to_string());

        let date = content.lines()
            .find(|l| l.starts_with("date:"))
            .and_then(|l| l.splitn(2, ':').nth(1))
            .map(|s| s.trim().to_string())
            .unwrap_or_default();

        let tags: Vec<String> = content.lines()
            .find(|l| l.starts_with("tags:"))
            .and_then(|l| l.splitn(2, ':').nth(1))
            .map(|s| s.trim().trim_matches('[').trim_matches(']').split(',').map(|t| t.trim().trim_matches('"').trim_matches('\'').to_string()).filter(|t| !t.is_empty()).collect())
            .unwrap_or_default();

        let excerpt = content.lines()
            .find(|l| l.starts_with("excerpt:"))
            .and_then(|l| l.splitn(2, ':').nth(1))
            .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
            .unwrap_or_default();

        let cover = content.lines()
            .find(|l| l.starts_with("cover:"))
            .and_then(|l| l.splitn(2, ':').nth(1))
            .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
            .unwrap_or_default();

        Json(serde_json::json!({
            "ok": true,
            "slug": slug,
            "title": title,
            "date": date,
            "tags": tags,
            "excerpt": excerpt,
            "cover": cover,
            "content": content,
        })).into_response()
    } else {
        Json(serde_json::json!({"ok": false, "error": "Post not found"})).into_response()
    }
}



pub(super) async fn handle_admin_backup(
    State(state): State<AppState>,
) -> impl IntoResponse {
    match state.backup_service.list_backups() {
        Ok(backups) => Json(serde_json::json!({"backups": backups})),
        Err(e) => Json(serde_json::json!({"backups": [], "error": e.to_string()})),
    }
}



pub(super) async fn handle_admin_stats(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let content_dir = state.posts_dir(&host_of(&headers));
    let post_count = if let Ok(entries) = std::fs::read_dir(content_dir) {
        entries.flatten().filter(|e| e.path().extension().map_or(false, |ext| ext == "md")).count()
    } else {
        0
    };

    let gallery_images = state.gallery_store(&host_of(&headers)).get_all_images().await;
    let gallery_count = gallery_images.len();

    let games = state.collection_store(&host_of(&headers), "games").get_all_items().await;
    let games_count = games.len();

    let users_count = state.user_store.list_users().await.len();

    let comments = state.comment_store(&host_of(&headers)).get_all_comments().await;
    let comments_count = comments.len();

    let site_stats = state.stats_store(&host_of(&headers)).get_stats().await;
    let today_stats = state.stats_store(&host_of(&headers)).get_today_stats().await;

    Json(serde_json::json!({
        "total_posts": post_count,
        "total_gallery_images": gallery_count,
        "total_games": games_count,
        "total_users": users_count,
        "total_views": site_stats.total_page_views,
        "total_visitors": site_stats.total_unique_visitors,
        "total_comments": comments_count,
        "today_views": today_stats.page_views,
        "today_visitors": today_stats.unique_visitors,
        "daily_stats": site_stats.daily_stats,
        "top_pages": site_stats.top_pages,
        "device_stats": site_stats.device_stats,
        "browser_stats": site_stats.browser_stats,
        "os_stats": site_stats.os_stats,
        "referrer_stats": site_stats.referrer_stats,
    }))
}



pub(super) async fn handle_admin_settings_json(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let file_path = std::path::PathBuf::from("config.toml");
    match std::fs::read_to_string(&file_path) {
        Ok(content) => {
            let parsed: Result<toml::Value, _> = toml::from_str(&content);
            match parsed {
                Ok(value) => {
                    let mut settings = flatten_settings(&value);
                    // 多站点模式下，`site.*` 展示并编辑「当前管理站点」的元信息（而非全局 [site]）。
                    if !state.config.sites.is_empty() {
                        let host = host_of(&headers);
                        let site = state.resolve_site(&host);
                        apply_site_settings_overlay(&mut settings, site);
                    }
                    // 老配置文件可能缺少后加的调度字段，按生效默认值补全，保证后台设置页能直接看到并修改。
                    settings
                        .entry("scheduler.backup_retention_count".to_string())
                        .or_insert_with(|| serde_json::json!(state.config.scheduler.backup_retention_count));
                    settings
                        .entry("scheduler.backup_retention_days".to_string())
                        .or_insert_with(|| serde_json::json!(state.config.scheduler.backup_retention_days));
                    // 脱敏：SMTP 密码由环境变量注入，绝不下发到前端
                    settings.insert(
                        "smtp.password".to_string(),
                        serde_json::Value::String(String::new()),
                    );
                    Json(serde_json::json!({"ok": true, "settings": settings})).into_response()
                }
                Err(e) => {
                    Json(serde_json::json!({"ok": false, "error": format!("解析失败: {}", e)})).into_response()
                }
            }
        }
        Err(_) => {
            Json(serde_json::json!({"ok": false, "error": "config.toml not found"})).into_response()
        }
    }
}

/// 把解析后的 config.toml 摊平成 `a.b.c -> 值` 的一层设置表（前端设置页按前缀分区展示）。
pub(super) fn flatten_settings(value: &toml::Value) -> serde_json::Map<String, serde_json::Value> {
    fn flatten(prefix: &str, value: &toml::Value, out: &mut serde_json::Map<String, serde_json::Value>) {
        if let toml::Value::Table(table) = value {
            for (k, v) in table {
                let key = if prefix.is_empty() { k.clone() } else { format!("{}.{}", prefix, k) };
                match v {
                    toml::Value::Table(_) => flatten(&key, v, out),
                    toml::Value::Array(arr) => {
                        let json_arr: Vec<serde_json::Value> = arr.iter().map(|x| match x {
                            toml::Value::String(s) => serde_json::Value::String(s.clone()),
                            toml::Value::Integer(i) => serde_json::Value::Number((*i).into()),
                            toml::Value::Float(f) => serde_json::Value::Number(serde_json::Number::from_f64(*f).unwrap_or(0.into())),
                            toml::Value::Boolean(b) => serde_json::Value::Bool(*b),
                            _ => serde_json::Value::Null,
                        }).collect();
                        out.insert(key, serde_json::Value::Array(json_arr));
                    }
                    toml::Value::String(s) => { out.insert(key, serde_json::Value::String(s.clone())); }
                    toml::Value::Integer(i) => { out.insert(key, serde_json::Value::Number((*i).into())); }
                    toml::Value::Float(f) => {
                        if let Some(n) = serde_json::Number::from_f64(*f) {
                            out.insert(key, serde_json::Value::Number(n));
                        }
                    }
                    toml::Value::Boolean(b) => { out.insert(key, serde_json::Value::Bool(*b)); }
                    _ => {}
                }
            }
        }
    }
    let mut out = serde_json::Map::new();
    flatten("", value, &mut out);
    out
}

/// 用某个站点（`[[sites]]` 条目）的元信息覆盖设置表里的全部 `site.*` 键。
/// 先移除全局 `[site]` 摊平出来的旧键，避免一个站点的设置串到另一个站点。
pub(super) fn apply_site_settings_overlay(
    settings: &mut serde_json::Map<String, serde_json::Value>,
    site: &SiteEntry,
) {
    settings.retain(|k, _| !k.starts_with("site."));
    let mut put = |k: &str, v: serde_json::Value| {
        settings.insert(format!("site.{k}"), v);
    };
    put("title", serde_json::Value::String(site.title.clone()));
    put("description", serde_json::Value::String(site.description.clone()));
    put("url", serde_json::Value::String(site.url.clone()));
    put("author", serde_json::Value::String(site.author.clone()));
    put("language", serde_json::Value::String(site.language.clone()));
    put("domain", serde_json::Value::String(site.domain.clone()));
    put("template", serde_json::Value::String(site.template.clone()));
    put("theme", serde_json::Value::String(site.theme.clone()));
    put("content_dir", serde_json::Value::String(site.content_dir.to_string_lossy().into_owned()));
    if let Some(spa) = &site.spa_dir {
        put("spa_dir", serde_json::Value::String(spa.to_string_lossy().into_owned()));
    }
    put("admin_enabled", serde_json::Value::Bool(site_admin_allowed(site)));
    for (k, v) in &site.social {
        put(&format!("social.{k}"), serde_json::Value::String(v.clone()));
    }
}

/// 把 `parts` 路径写入配置文件中匹配 `site_id` 的 `[[sites]]` 条目。
/// 返回 `true` 表示已处理；`false` 表示配置里没有 `[[sites]]` 条目（遗留单站点模式，调用方回退写全局 `[site]`）。
pub(super) fn set_site_entry_value(
    doc: &mut toml_edit::DocumentMut,
    site_id: &str,
    parts: &[&str],
    value: &serde_json::Value,
) -> bool {
    if parts.is_empty() {
        return false;
    }
    if let Some(toml_edit::Item::ArrayOfTables(aot)) = doc.get_mut("sites") {
        for t in aot.iter_mut() {
            if t.get("id").and_then(|i| i.as_str()) == Some(site_id) {
                set_toml_dotted(t, parts, value);
                return true;
            }
        }
    }
    false
}



pub(super) async fn handle_admin_settings_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let file_path = std::path::PathBuf::from("config.toml");
    let content = match std::fs::read_to_string(&file_path) {
        Ok(c) => c,
        Err(_) => {
            return Json(serde_json::json!({"ok": false, "error": "读取配置失败"})).into_response();
        }
    };

    // 用 toml_edit 做保留格式的编辑：原实现解析成 toml::Value 再 to_string_pretty，
    // 会把 config.toml 里全部注释、空行、多站点说明一次性冲掉。
    let mut doc: toml_edit::DocumentMut = match content.parse() {
        Ok(d) => d,
        Err(e) => {
            return Json(serde_json::json!({"ok": false, "error": format!("解析失败: {}", e)})).into_response();
        }
    };

    if let Some(settings) = params.get("settings").and_then(|s| s.as_object()) {
        let has_sites = !state.config.sites.is_empty();
        let target_site_id = state.resolve_site(&host_of(&headers)).id.clone();
        for (key, value) in settings {
            // 留空的 SMTP 密码不写回文件，避免误清空（凭据由环境变量注入）
            if key == "smtp.password"
                && (value.is_null()
                    || matches!(value, serde_json::Value::String(s) if s.is_empty()))
            {
                continue;
            }
            let parts: Vec<&str> = key.split('.').collect();
            // 多站点模式：站点元信息写回当前管理站点的 `[[sites]]` 条目（保留该条目内注释）；
            // 其余设置（smtp/server/comments…）是引擎级全局项，照旧写回对应全局表。
            if parts.first() == Some(&"site") && parts.len() >= 2 {
                if set_site_entry_value(&mut doc, &target_site_id, &parts[1..], value) {
                    continue;
                }
                if has_sites {
                    return Json(serde_json::json!({
                        "ok": false,
                        "error": format!("配置中未找到站点 `{}` 的 [[sites]] 条目", target_site_id)
                    })).into_response();
                }
            }
            set_toml_dotted(doc.as_table_mut(), &parts, value);
        }
    }

    match crate::fs_util::atomic_write(&file_path, &doc.to_string()) {
        Ok(()) => Json(serde_json::json!({"ok": true, "message": "保存成功"})).into_response(),
        Err(_) => Json(serde_json::json!({"ok": false, "error": "写入失败"})).into_response(),
    }
}



/// 将 JSON 值转成 toml_edit 的 Value（语义与原 toml::Value 版本一致）。
pub(super) fn json_to_toml_edit_value(value: &serde_json::Value) -> toml_edit::Value {
    use toml_edit::Value;
    match value {
        serde_json::Value::String(s) => Value::from(s.clone()),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                Value::from(i)
            } else if let Some(f) = n.as_f64() {
                Value::from(f)
            } else {
                Value::from(0i64)
            }
        }
        serde_json::Value::Bool(b) => Value::from(*b),
        serde_json::Value::Array(arr) => {
            let mut out = toml_edit::Array::new();
            for x in arr {
                match x {
                    serde_json::Value::String(s) => out.push(s.clone()),
                    serde_json::Value::Number(n) => {
                        if let Some(i) = n.as_i64() {
                            out.push(i);
                        } else if let Some(f) = n.as_f64() {
                            out.push(f);
                        } else {
                            out.push(0i64);
                        }
                    }
                    serde_json::Value::Bool(b) => out.push(*b),
                    _ => out.push(String::new()),
                }
            }
            Value::Array(out)
        }
        _ => Value::from(String::new()),
    }
}



/// 在已有行内表 `social = { qq = "..." }` 中按路径写入值（保留行内表写法）。
pub(super) fn set_inline_dotted(
    tbl: &mut toml_edit::InlineTable,
    parts: &[&str],
    value: &serde_json::Value,
) {
    if parts.is_empty() {
        return;
    }
    if parts.len() == 1 {
        tbl.insert(parts[0], json_to_toml_edit_value(value));
        return;
    }
    let key = parts[0];
    if !matches!(tbl.get(key), Some(toml_edit::Value::InlineTable(_))) {
        tbl.insert(key, toml_edit::Value::InlineTable(toml_edit::InlineTable::new()));
    }
    if let Some(toml_edit::Value::InlineTable(child)) = tbl.get_mut(key) {
        set_inline_dotted(child, &parts[1..], value);
    }
}

/// 按 `a.b.c` 路径写入 toml_edit 表（中间表不存在时创建；
/// 支持普通表与行内表作为中间节点，遇到已有标量节点则跳过该键）。
pub(super) fn set_toml_dotted(table: &mut toml_edit::Table, parts: &[&str], value: &serde_json::Value) {
    if parts.is_empty() {
        return;
    }
    if parts.len() == 1 {
        let mut new_val = json_to_toml_edit_value(value);
        // 覆盖已有值时继承旧值的 decor（行内注释如 `title = "x" # 说明` 挂在 value 的 suffix 上，
        // 直接 insert 会把行内注释丢掉）。
        if let Some(old) = table.get(parts[0]).and_then(|it| it.as_value()) {
            *new_val.decor_mut() = old.decor().clone();
        }
        table.insert(parts[0], toml_edit::Item::Value(new_val));
        return;
    }
    if !table.contains_key(parts[0]) {
        table.insert(parts[0], toml_edit::Item::Table(toml_edit::Table::new()));
    }
    match table.get_mut(parts[0]) {
        Some(toml_edit::Item::Table(child)) => set_toml_dotted(child, &parts[1..], value),
        Some(toml_edit::Item::Value(toml_edit::Value::InlineTable(inline))) => {
            set_inline_dotted(inline, &parts[1..], value);
        }
        _ => {}
    }
}




pub(super) async fn handle_admin_modules_json() -> impl IntoResponse {
    let file_path = std::path::PathBuf::from("data/modules.json");
    if let Ok(content) = std::fs::read_to_string(&file_path) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&content) {
            return Json(value).into_response();
        }
    }
    Json(serde_json::json!({"modules": []})).into_response()
}



pub(super) async fn handle_admin_changelog_list() -> impl IntoResponse {
    let file_path = std::path::PathBuf::from("data/changelog.json");
    if let Ok(content) = std::fs::read_to_string(&file_path) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&content) {
            return Json(value).into_response();
        }
    }
    Json(serde_json::json!({"logs": []})).into_response()
}



pub(super) async fn handle_admin_changelog_add(
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let file_path = std::path::PathBuf::from("data/changelog.json");
    let mut logs: Vec<serde_json::Value> = Vec::new();
    
    if let Ok(content) = std::fs::read_to_string(&file_path) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&content) {
            if let Some(arr) = value.get("logs").and_then(|v| v.as_array()) {
                logs = arr.clone();
            }
        }
    }
    
    let version = params.get("version").and_then(|v| v.as_str()).unwrap_or("");
    let title = params.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let content_text = params.get("content").and_then(|v| v.as_str()).unwrap_or("");
    let date = params.get("date").and_then(|v| v.as_str()).unwrap_or("");
    
    let new_log = serde_json::json!({
        "id": chrono::Local::now().timestamp_millis().to_string(),
        "version": version,
        "title": title,
        "content": content_text,
        "date": if date.is_empty() { chrono::Local::now().format("%Y-%m-%d").to_string() } else { date.to_string() },
        "created_at": chrono::Local::now().timestamp_millis()
    });
    
    logs.insert(0, new_log);
    
    let result = serde_json::json!({"logs": logs});
    if let Ok(json_str) = serde_json::to_string_pretty(&result) {
        let _ = std::fs::write(&file_path, json_str);
    }
    
    Json(serde_json::json!({"success": true, "message": "添加成功"})).into_response()
}



pub(super) async fn handle_admin_changelog_delete(
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let file_path = std::path::PathBuf::from("data/changelog.json");
    let id = params.get("id").and_then(|v| v.as_str()).unwrap_or("");
    
    if let Ok(content) = std::fs::read_to_string(&file_path) {
        if let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&content) {
            if let Some(logs) = value.get_mut("logs").and_then(|v| v.as_array_mut()) {
                logs.retain(|log| log.get("id").and_then(|v| v.as_str()) != Some(id));
                if let Ok(json_str) = serde_json::to_string_pretty(&value) {
                    let _ = std::fs::write(&file_path, json_str);
                }
            }
        }
    }
    
    Json(serde_json::json!({"success": true, "message": "删除成功"})).into_response()
}



pub(super) async fn handle_post_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let slug = params.get("slug").and_then(|v| v.as_str()).unwrap_or("");
    let title = params.get("title").and_then(|v| v.as_str()).unwrap_or("Untitled");
    let content = params.get("content").and_then(|v| v.as_str()).unwrap_or("");
    let date = params.get("date").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| chrono::Local::now().format("%Y-%m-%d").to_string());
    let tags = params.get("tags").and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect::<Vec<_>>())
        .unwrap_or_default();
    let excerpt = params.get("excerpt").and_then(|v| v.as_str()).unwrap_or("");
    let cover = params.get("cover").and_then(|v| v.as_str()).unwrap_or("");

    let posts_dir = state.posts_dir(&host_of(&headers));
    let fm_lines: Vec<String> = vec![
        format!("title: \"{}\"", title.replace('"', "\\\"")),
        format!("date: {}", date),
    ];
    let mut fm = fm_lines.join("\n");
    if !tags.is_empty() {
        fm.push_str(&format!("\ntags: [{}]", tags.join(", ")));
    }
    if !excerpt.is_empty() {
        fm.push_str(&format!("\nexcerpt: \"{}\"", excerpt.replace('"', "\\\"")));
    }
    if !cover.is_empty() {
        fm.push_str(&format!("\ncover: \"{}\"", cover.replace('"', "\\\"")));
    }
    let md_content = format!("---\n{}\n---\n\n{}", fm, content);

    if slug.is_empty() {
        let auto_slug = title.chars().filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
            .collect::<String>()
            .to_lowercase()
            .replace(' ', "-");
        if auto_slug.is_empty() {
            return Json(serde_json::json!({"ok": false, "error": "slug required"})).into_response();
        }
        let content_dir = posts_dir.clone();
        let _ = std::fs::create_dir_all(&content_dir);
        let file_path = content_dir.join(format!("{}.md", auto_slug));
        match std::fs::write(&file_path, &md_content) {
            Ok(()) => Json(serde_json::json!({"ok": true, "slug": auto_slug})).into_response(),
            Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
        }
    } else {
        let content_dir = posts_dir.clone();
        let _ = std::fs::create_dir_all(&content_dir);
        let file_path = match crate::fs_util::safe_child(&posts_dir, &format!("{}.md", slug)) {
            Some(p) => p,
            None => return Json(serde_json::json!({"ok": false, "error": "非法的 slug"})).into_response(),
        };
        match std::fs::write(&file_path, &md_content) {
            Ok(()) => Json(serde_json::json!({"ok": true})).into_response(),
            Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
        }
    }
}



pub(super) async fn handle_post_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let posts_dir = state.posts_dir(&host_of(&headers));
    let slug = params.get("slug").and_then(|v| v.as_str()).unwrap_or("");
    if slug.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "slug required"})).into_response();
    }
    let file_path = match crate::fs_util::safe_child(&posts_dir, &format!("{}.md", slug)) {
        Some(p) => p,
        None => return Json(serde_json::json!({"ok": false, "error": "非法的 slug"})).into_response(),
    };
    match std::fs::remove_file(&file_path) {
        Ok(()) => Json(serde_json::json!({"ok": true})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_post_import_doc() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_media_album_images(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let slug = params.get("slug").map(|s| s.as_str()).unwrap_or("");
    if slug.is_empty() {
        return Json(serde_json::json!({"images": [], "error": "slug required"})).into_response();
    }
    let images = state.gallery_store(&host_of(&headers)).get_album_images(slug).await;
    Json(serde_json::json!({"images": images})).into_response()
}



pub(super) async fn handle_media_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let url = params.get("url").and_then(|v| v.as_str()).unwrap_or("");
    if url.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "url required"})).into_response();
    }
    // gallery.json 里存的 url 是公开访问路径（形如 `/gallery-uploads/GTA-5/IMG-x.png`），
    // 不是文件系统路径。原实现 `PathBuf::from(format!(".{}", url))` 有两个问题：
    // 一是拼出的 ./gallery-uploads/... 根本不是文件真实位置（实际在 data/[sites/<id>/]gallery-uploads/），
    // 二是 url 完全来自请求体，`../../` 可以删到仓库之外的任意文件。
    let Some(rel) = url
        .strip_prefix("/gallery-uploads/")
        .or_else(|| url.strip_prefix("gallery-uploads/"))
    else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"ok": false, "error": "url 必须以 /gallery-uploads/ 开头"})),
        )
            .into_response();
    };
    let base = state.gallery_uploads_dir(&host_of(&headers));
    let Some(file_path) = crate::fs_util::safe_join_optional(&base, rel) else {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"ok": false, "error": "非法路径"})),
        )
            .into_response();
    };
    match std::fs::remove_file(&file_path) {
        Ok(()) => {}
        // 文件本来就不在：视为已删除，仍需清掉 gallery.json 里的记录
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return Json(serde_json::json!({"ok": false, "error": format!("删除文件失败: {e}")})).into_response()
        }
    }
    // Remove from gallery.json
    match state.gallery_store(&host_of(&headers)).delete_image(url).await {
        Ok(true) => Json(serde_json::json!({"ok": true})).into_response(),
        Ok(false) => Json(serde_json::json!({"ok": false, "error": "image not found in gallery"})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_media_rename() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_media_replace() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_media_album_rename(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let slug = params.get("slug").and_then(|v| v.as_str()).unwrap_or("");
    let new_name = params.get("new_name").and_then(|v| v.as_str()).unwrap_or("");
    if slug.is_empty() || new_name.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "slug and new_name required"})).into_response();
    }
    match state.gallery_store(&host_of(&headers)).rename_album(slug, new_name).await {
        Ok(true) => Json(serde_json::json!({"ok": true})).into_response(),
        Ok(false) => Json(serde_json::json!({"ok": false, "error": "album not found"})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_media_album_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let slug = params.get("slug").and_then(|v| v.as_str()).unwrap_or("");
    if slug.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "slug required"})).into_response();
    }
    match state.gallery_store(&host_of(&headers)).delete_album(slug).await {
        Ok(true) => Json(serde_json::json!({"ok": true})).into_response(),
        Ok(false) => Json(serde_json::json!({"ok": false, "error": "album not found"})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_media_album_create(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
    if name.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "name required"})).into_response();
    }
    match state.gallery_store(&host_of(&headers)).create_album(name).await {
        Ok(true) => Json(serde_json::json!({"ok": true})).into_response(),
        Ok(false) => Json(serde_json::json!({"ok": false, "error": "album already exists"})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_media_size_refresh() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_media_album_upload() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_media_all_images(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let images = state.gallery_store(&host_of(&headers)).get_all_images().await;
    Json(serde_json::json!({"images": images}))
}



pub(super) async fn handle_cover_upload() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_backup_create(
    State(state): State<AppState>,
) -> impl IntoResponse {
    {
        let progress = state.backup_progress.read().unwrap();
        if progress.status == crate::backup::BackupStatusKind::Running {
            return Json(serde_json::json!({"ok": false, "error": "已有备份任务在运行"}));
        }
    }

    let backup_service = state.backup_service.clone();
    let backup_progress = state.backup_progress.clone();

    tokio::task::spawn_blocking(move || {
        let result = backup_service.create_backup_with_progress(None, |progress| {
            let progress_clone = progress.clone();
            if let Ok(mut w) = backup_progress.write() {
                *w = progress_clone;
            }
        });

        let final_progress = match result {
            Ok(filename) => crate::backup::BackupProgress {
                status: crate::backup::BackupStatusKind::Done,
                message: "备份完成".to_string(),
                filename: Some(filename),
                ..crate::backup::BackupProgress::default()
            },
            Err(e) => crate::backup::BackupProgress {
                status: crate::backup::BackupStatusKind::Error,
                error: Some(e.to_string()),
                message: "备份失败".to_string(),
                ..crate::backup::BackupProgress::default()
            },
        };

        if let Ok(mut w) = backup_progress.write() {
            *w = final_progress;
        }
    });

    Json(serde_json::json!({"ok": true, "message": "备份任务已启动"}))
}



pub(super) async fn handle_backup_status(
    State(state): State<AppState>,
) -> impl IntoResponse {
    let progress = state.backup_progress.read().unwrap();
    Json(serde_json::to_value(progress.clone()).unwrap_or(serde_json::json!({"status": "idle"})))
}



pub(super) async fn handle_backup_download(
    State(state): State<AppState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    if let Some(filename) = params.get("file") {
        let path = match state.backup_service.get_backup_path(filename) {
            Some(p) => p,
            None => return StatusCode::BAD_REQUEST.into_response(),
        };
        if path.exists() {
            match tokio::fs::read(&path).await {
                Ok(bytes) => {
                    let filename = format!("attachment; filename=\"{}\"", filename);
                    Response::builder()
                        .header(header::CONTENT_TYPE, "application/zip")
                        .header(header::CONTENT_DISPOSITION, filename)
                        .body(Body::from(bytes))
                        .unwrap()
                }
                Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
            }
        } else {
            StatusCode::NOT_FOUND.into_response()
        }
    } else {
        StatusCode::BAD_REQUEST.into_response()
    }
}



pub(super) async fn handle_backup_restore_upload(
    State(state): State<AppState>,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Some(filename) = params.get("filename").and_then(|v| v.as_str()).map(|s| s.to_string()) {
        // 恢复备份是重磁盘 IO（解压整包覆盖文件），必须放到阻塞线程池，不能卡住 tokio worker。
        let svc = state.backup_service.clone();
        match tokio::task::spawn_blocking(move || svc.restore_from_backup(&filename)).await {
            Ok(Ok(())) => Json(serde_json::json!({"ok": true})).into_response(),
            Ok(Err(e)) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
            Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
        }
    } else {
        Json(serde_json::json!({"ok": false, "error": "filename required"})).into_response()
    }
}



pub(super) async fn handle_backup_restore_file() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true, "error": "Upload restore not yet implemented"}))
}



/// 管理后台导出站点数据包：SQLite 用 VACUUM INTO 生成一致快照，异步生成 zip 后直接下载。
pub(super) async fn handle_admin_site_export(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> Response {
    let site = match params
        .get("id")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        Some(id) => state.sites.iter().find(|s| s.id == id).cloned(),
        None => Some(state.resolve_site(&host_of(&headers)).clone()),
    };
    let Some(site) = site else {
        return (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"ok": false, "error": "站点不存在"})),
        )
            .into_response();
    };

    let root = project_root(&state);
    let exports_dir = root.join("data").join("backups").join("site-exports");
    if let Err(e) = tokio::fs::create_dir_all(&exports_dir).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"ok": false, "error": format!("无法创建导出目录: {e}")})),
        )
            .into_response();
    }
    let download_name = crate::site_archive::default_export_filename(&site.id);
    let tmp_path = exports_dir.join(format!(".task-{}", download_name));

    match crate::site_archive::export_site(&root, &site, &tmp_path, true).await {
        Ok(result) => {
            let bytes = match tokio::fs::read(&tmp_path).await {
                Ok(b) => b,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&tmp_path).await;
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(serde_json::json!({"ok": false, "error": format!("读取导出包失败: {e}")})),
                    )
                        .into_response();
                }
            };
            let _ = tokio::fs::remove_file(&tmp_path).await;
            tracing::info!(
                "后台导出站点 {}: {} 字节，内容 {} 个，数据 {} 个",
                site.id,
                result.size,
                result.content_files,
                result.data_files
            );
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/zip")
                .header(
                    header::CONTENT_DISPOSITION,
                    format!("attachment; filename=\"{}\"", download_name),
                )
                .header("X-Site-Export-Size", result.size.to_string())
                .body(Body::from(bytes))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"ok": false, "error": e.to_string()})),
            )
                .into_response()
        }
    }
}

/// 管理后台上传站点数据包：在已初始化的实例上追加一个站点，重启后生效。
pub(super) async fn handle_admin_site_import(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Response {
    let Some(config_path) = state.config.config_path.clone() else {
        return Json(serde_json::json!({"ok": false, "error": "无法定位配置文件，导入失败"}))
            .into_response();
    };
    if !state.config.setup_completed {
        return Json(serde_json::json!({"ok": false, "error": "当前实例尚未初始化，请直接在 /setup 页面导入站点数据包"}))
            .into_response();
    }
    let root = project_root(&state);
    let upload_dir = root.join("data").join("backups");
    if let Err(e) = std::fs::create_dir_all(&upload_dir) {
        return Json(serde_json::json!({"ok": false, "error": format!("无法创建导入临时目录: {e}")}))
            .into_response();
    }
    let stamp = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let upload_path = upload_dir.join(format!(".admin-import-{stamp}.zip"));

    let mut target_id: Option<String> = None;
    let mut target_domain: Option<String> = None;
    let mut got_file = false;
    let mut total_bytes: u64 = 0;
    const MAX_UPLOAD: u64 = 1024 * 1024 * 1024;

    loop {
        let field = match multipart.next_field().await {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(e) => {
                let _ = tokio::fs::remove_file(&upload_path).await;
                return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"ok": false, "error": format!("读取上传内容失败: {e}")}))).into_response();
            }
        };
        let name = field.name().unwrap_or_default().to_string();
        if name == "file" {
            got_file = true;
            let mut out = match tokio::fs::File::create(&upload_path).await {
                Ok(f) => f,
                Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"ok": false, "error": format!("创建临时文件失败: {e}")}))).into_response(),
            };
            let mut field = field;
            loop {
                match field.chunk().await {
                    Ok(Some(chunk)) => {
                        total_bytes = total_bytes.saturating_add(chunk.len() as u64);
                        if total_bytes > MAX_UPLOAD {
                            let _ = out.shutdown().await;
                            let _ = tokio::fs::remove_file(&upload_path).await;
                            return (StatusCode::PAYLOAD_TOO_LARGE, Json(serde_json::json!({"ok": false, "error": "站点包超过 1GB 上限，请拆分站点后再导入"}))).into_response();
                        }
                        if let Err(e) = out.write_all(&chunk).await {
                            let _ = tokio::fs::remove_file(&upload_path).await;
                            return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"ok": false, "error": format!("写入上传文件失败: {e}")}))).into_response();
                        }
                    }
                    Ok(None) => break,
                    Err(e) => {
                        let _ = out.shutdown().await;
                        let _ = tokio::fs::remove_file(&upload_path).await;
                        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"ok": false, "error": format!("上传中断: {e}")}))).into_response();
                    }
                }
            }
            let _ = out.flush().await;
        } else {
            let value = match field.text().await {
                Ok(v) => v,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&upload_path).await;
                    return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"ok": false, "error": format!("读取表单字段失败: {e}")}))).into_response();
                }
            };
            match name.as_str() {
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
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"ok": false, "error": "请选择要导入的站点数据包 zip"}))).into_response();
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
    match apply_res {
        Ok(Ok(applied)) => {
            tracing::info!(
                "后台上传导入站点 {}（模板 {}），内容 {} 个，数据 {} 个",
                applied.site_id,
                applied.template,
                applied.content_files,
                applied.data_files
            );
            Json(serde_json::json!({
                "ok": true,
                "needs_restart": true,
                "site": {
                    "id": applied.site_id,
                    "domain": applied.domain,
                    "title": applied.title,
                    "description": applied.description,
                    "template": applied.template,
                    "content_dir": applied.content_dir,
                    "default": applied.is_default,
                },
                "restored": {
                    "content_files": applied.content_files,
                    "data_files": applied.data_files,
                    "nav_data": applied.nav_data_restored,
                    "shared_users": applied.shared_users_restored,
                },
                "message": "站点数据包已导入，重启引擎后生效",
            }))
            .into_response()
        }
        Ok(Err(e)) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({"ok": false, "error": e.to_string()}))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"ok": false, "error": format!("恢复站点数据失败: {e}")}))).into_response(),
    }
}

/// 管理后台一键重启引擎：由 systemd / PM2 / 容器守护拉起，本地非守护模式会拉起延迟辅助进程。
pub(super) async fn handle_admin_restart() -> Response {
    match schedule_restart() {
        Ok(()) => Json(serde_json::json!({
            "ok": true,
            "message": "引擎正在重启，请稍候",
        }))
        .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"ok": false, "error": e})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_backup_delete(
    State(state): State<AppState>,
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Some(filename) = params.get("filename").and_then(|v| v.as_str()) {
        match state.backup_service.delete_backup(filename) {
            Ok(()) => Json(serde_json::json!({"ok": true})),
            Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})),
        }
    } else {
        Json(serde_json::json!({"ok": false, "error": "filename required"}))
    }
}



pub(super) async fn handle_users_list(State(state): State<AppState>) -> impl IntoResponse {
    let users = state.user_store.list_users().await;
    let public: Vec<_> = users.iter().map(|u| u.to_public()).collect();
    Json(serde_json::json!({"users": public}))
}



pub(super) async fn handle_users_add(State(state): State<AppState>, Json(body): Json<serde_json::Value>) -> impl IntoResponse {
    let username = body.get("username").and_then(|v| v.as_str()).unwrap_or("");
    let display_name = body.get("display_name").and_then(|v| v.as_str()).unwrap_or("");
    let password = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let email = body.get("email").and_then(|v| v.as_str()).unwrap_or("");
    let role_str = body.get("role").and_then(|v| v.as_str()).unwrap_or("subscriber");
    let role = match role_str {
        "admin" => crate::user::UserRole::Admin,
        "editor" => crate::user::UserRole::Editor,
        "author" => crate::user::UserRole::Author,
        _ => crate::user::UserRole::Subscriber,
    };

    if username.is_empty() || password.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "用户名和密码不能为空"})).into_response();
    }

    match state.user_store.add_user(username, display_name, password, email, role).await {
        Ok(user) => Json(serde_json::json!({"ok": true, "user": user.to_public()})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_users_update(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::Extension(auth_user): axum::Extension<auth::AuthUser>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("");
    if id.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "用户ID不能为空"})).into_response();
    }
    let target_before = state.user_store.get_user(id).await;

    // 保护规则（防把后台锁死）：
    //   1. 不能修改自己的角色 —— 管理员误点「降级」会立刻失去后台权限；
    //   2. 不能把最后一个管理员降级 —— 之后没人能再进后台做任何管理操作。
    let requested_role = body.get("role").and_then(|v| v.as_str());
    if let Some(new_role) = requested_role {
        if let Some(target) = state.user_store.get_user(id).await {
            let changing_role = !matches!(
                (&new_role, &target.role),
                (&"admin", crate::user::UserRole::Admin)
                    | (&"editor", crate::user::UserRole::Editor)
                    | (&"author", crate::user::UserRole::Author)
                    | (&"subscriber", crate::user::UserRole::Subscriber)
            );
            if changing_role && target.username == auth_user.username {
                return Json(serde_json::json!({"ok": false, "error": "不能修改当前登录账号的角色"})).into_response();
            }
            if changing_role
                && matches!(target.role, crate::user::UserRole::Admin)
                && new_role != "admin"
            {
                let admins = state
                    .user_store
                    .list_users()
                    .await
                    .iter()
                    .filter(|u| matches!(u.role, crate::user::UserRole::Admin))
                    .count();
                if admins <= 1 {
                    return Json(serde_json::json!({"ok": false, "error": "至少需要保留一个管理员"})).into_response();
                }
            }
        }
    }

    let mut updates = crate::user::UserUpdate::default();
    if let Some(v) = body.get("username").and_then(|v| v.as_str()) { updates.username = Some(v.to_string()); }
    if let Some(v) = body.get("display_name").and_then(|v| v.as_str()) { updates.display_name = Some(v.to_string()); }
    if let Some(v) = body.get("email").and_then(|v| v.as_str()) { updates.email = Some(v.to_string()); }
    if let Some(v) = body.get("password").and_then(|v| v.as_str()) {
        if !v.is_empty() { updates.password = Some(v.to_string()); }
    }
    if let Some(v) = body.get("role").and_then(|v| v.as_str()) {
        updates.role = Some(match v {
            "admin" => crate::user::UserRole::Admin,
            "editor" => crate::user::UserRole::Editor,
            "author" => crate::user::UserRole::Author,
            _ => crate::user::UserRole::Subscriber,
        });
    }
    if let Some(v) = body.get("bio").and_then(|v| v.as_str()) { updates.bio = Some(v.to_string()); }

    let password_changed = body
        .get("password")
        .and_then(|v| v.as_str())
        .map(|v| !v.is_empty())
        .unwrap_or(false);
    let new_username = body.get("username").and_then(|v| v.as_str()).map(|v| v.to_string());

    match state.user_store.update_user(id, updates).await {
        Ok(user) => {
            // 安全：管理员改密 / 改名后，吊销目标账号的旧会话（改自己的密码时保留当前会话）。
            if let Some(target) = target_before {
                let username_changed = new_username
                    .as_deref()
                    .map(|n| n != target.username)
                    .unwrap_or(false);
                let is_self = target.username == auth_user.username;
                if username_changed {
                    auth::revoke_user_sessions(&state.sessions, &target.username).await;
                    if user.username != target.username {
                        auth::revoke_user_sessions(&state.sessions, &user.username).await;
                    }
                } else if password_changed {
                    if is_self {
                        let current_token = auth::session_token_from_headers(&headers);
                        auth::revoke_other_sessions(
                            &state.sessions,
                            &user.username,
                            current_token.as_deref(),
                        )
                        .await;
                    } else {
                        auth::revoke_user_sessions(&state.sessions, &user.username).await;
                    }
                }
            }
            Json(serde_json::json!({"ok": true, "user": user.to_public()})).into_response()
        }
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_users_delete(
    State(state): State<AppState>,
    axum::Extension(auth_user): axum::Extension<auth::AuthUser>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("");
    if id.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "用户ID不能为空"})).into_response();
    }
    // 不能删自己（会话会立刻悬空），也不能删掉最后一个管理员（后台永久锁死）。
    let target_before = state.user_store.get_user(id).await;
    if let Some(target) = &target_before {
        if target.username == auth_user.username {
            return Json(serde_json::json!({"ok": false, "error": "不能删除当前登录的账号"})).into_response();
        }
        if matches!(target.role, crate::user::UserRole::Admin) {
            let admins = state
                .user_store
                .list_users()
                .await
                .iter()
                .filter(|u| matches!(u.role, crate::user::UserRole::Admin))
                .count();
            if admins <= 1 {
                return Json(serde_json::json!({"ok": false, "error": "至少需要保留一个管理员"})).into_response();
            }
        }
    }
    match state.user_store.delete_user(id).await {
        Ok(_) => {
            if let Some(target) = target_before {
                auth::revoke_user_sessions(&state.sessions, &target.username).await;
                // 兼容历史上用邮箱登录写进会话的旧条目。
                if !target.email.is_empty() && target.email != target.username {
                    auth::revoke_user_sessions(&state.sessions, &target.email).await;
                }
            }
            Json(serde_json::json!({"ok": true})).into_response()
        }
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_asset_upload() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_asset_delete() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_gallery_import() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_gallery_import_upload() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_gallery_clear_cache() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_post_versions() -> impl IntoResponse {
    Json(serde_json::json!({"versions": []}))
}



pub(super) async fn handle_post_version_restore() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_scheduler_status() -> impl IntoResponse {
    Json(serde_json::json!({"status": "idle"}))
}



pub(super) async fn handle_scheduler_trigger() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_seo_push() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_sitemap_regenerate() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_upload_admin_bg() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_api_docs() -> impl IntoResponse {
    Json(serde_json::json!({
        "endpoints": [
            "GET /api/posts",
            "GET /api/post/{slug}",
            "GET /api/search?q={query}",
            "GET /api/gallery/albums",
            "GET /api/gallery/images?album={slug}",
            "GET /api/wallpaper-gallery",
            "GET /api/wallpaper-anime",
            "GET /api/hot-search",
            "GET /api/weather",
            "GET /api/favicon?domain={domain}",
            "GET /api/proxy-image?url={url}",
            "POST /api/auth/login",
            "POST /api/auth/logout",
            "GET /api/auth/check",
        ]
    }))
}

// ============================================================================
// 论坛运营管理（挂在 /admin 鉴权与站点切换中间件下）
// ============================================================================

fn admin_forum_error(err: crate::forum::WriteError) -> Response {
    let (status, msg) = match err {
        crate::forum::WriteError::NotFound(m) => (StatusCode::NOT_FOUND, m),
        crate::forum::WriteError::Forbidden(m) => (StatusCode::FORBIDDEN, m),
        crate::forum::WriteError::Locked => (StatusCode::LOCKED, err.to_string()),
        crate::forum::WriteError::BadRequest(m) => (StatusCode::BAD_REQUEST, m),
        crate::forum::WriteError::Conflict(m) => (StatusCode::CONFLICT, m),
        crate::forum::WriteError::Internal(m) => (StatusCode::INTERNAL_SERVER_ERROR, m),
    };
    (status, Json(serde_json::json!({"success": false, "error": msg}))).into_response()
}

fn admin_forum_site(
    state: &AppState,
    headers: &HeaderMap,
) -> (crate::config::SiteEntry, Arc<crate::forum::ForumStore>) {
    let host = host_of(headers);
    let site = state.resolve_site(&host).clone();
    let store = state.forum_store(&host);
    (site, store)
}

fn admin_parse_body<T: serde::de::DeserializeOwned>(
    body: serde_json::Value,
) -> Result<T, Response> {
    serde_json::from_value(body).map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"success": false, "error": format!("请求参数不合法：{e}")})),
        )
            .into_response()
    })
}

pub(super) async fn handle_admin_forum_overview(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    let is_forum = site.template == "forum";
    if !is_forum {
        return Json(serde_json::json!({
            "success": true,
            "data": {
                "is_forum": false,
                "template": site.template,
                "site_id": site.id,
                "site_title": site.title,
            }
        }))
        .into_response();
    }
    let quests = match store.admin_quests().await {
        Ok(v) => v,
        Err(e) => return admin_forum_error(e),
    };
    let decorations = match store.admin_decorations().await {
        Ok(v) => v,
        Err(e) => return admin_forum_error(e),
    };
    let products = match store.admin_shop_products().await {
        Ok(v) => v,
        Err(e) => return admin_forum_error(e),
    };
    let orders = match store.admin_shop_orders(None).await {
        Ok(v) => v,
        Err(e) => return admin_forum_error(e),
    };
    let shop_reviews = match store.admin_shop_reviews(300).await {
        Ok(v) => v,
        Err(e) => return admin_forum_error(e),
    };
    let ratings = match store.admin_review_ratings(300).await {
        Ok(v) => v,
        Err(e) => return admin_forum_error(e),
    };
    let settings = store.shop_settings().await.unwrap_or_default();
    let site_settings_raw = store.forum_settings().await.unwrap_or_default();
    let site_settings = crate::forum::site_settings::admin_json(&site_settings_raw);
    Json(serde_json::json!({
        "success": true,
        "data": {
            "is_forum": true,
            "template": site.template,
            "site_id": site.id,
            "site_title": site.title,
            "quests": quests,
            "decorations": decorations,
            "products": products,
            "orders": orders,
            "shop_reviews": shop_reviews,
            "ratings": ratings,
            "settings": {
                "notice": settings.get("cathi_shop_notice").cloned().unwrap_or_default(),
                "pay_name": settings.get("cathi_shop_pay_name").cloned().unwrap_or_default(),
            },
            "site_settings": site_settings,
        }
    }))
    .into_response()
}

pub(super) async fn handle_admin_forum_quest_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let input: crate::forum::economy::QuestInput = match admin_parse_body(body) {
        Ok(v) => v,
        Err(r) => return r,
    };
    match store.save_quest(input).await {
        Ok(item) => Json(serde_json::json!({"success": true, "data": item})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_quest_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let id = body.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    match store.delete_quest(id).await {
        Ok(()) => Json(serde_json::json!({"success": true})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_decoration_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let input: crate::forum::economy::DecorationInput = match admin_parse_body(body) {
        Ok(v) => v,
        Err(r) => return r,
    };
    match store.save_decoration(input).await {
        Ok(item) => Json(serde_json::json!({"success": true, "data": item})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_decoration_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let id = body.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    match store.delete_decoration(id).await {
        Ok(()) => Json(serde_json::json!({"success": true})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_product_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let input: crate::forum::economy::ShopProductInput = match admin_parse_body(body) {
        Ok(v) => v,
        Err(r) => return r,
    };
    match store.save_shop_product(input).await {
        Ok(item) => Json(serde_json::json!({"success": true, "data": item})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_product_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let id = body.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    match store.delete_shop_product(id).await {
        Ok(()) => Json(serde_json::json!({"success": true})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_order_ship(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let order_no = body.get("order_no").and_then(|v| v.as_str()).unwrap_or("").trim();
    let ship_note = body.get("ship_note").and_then(|v| v.as_str()).unwrap_or("");
    if order_no.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "缺少订单号"}))).into_response();
    }
    // 后台管理员已完成站点级身份校验，这里以 0 作为系统操作者写入通知。
    match store.ship_shop_order(0, order_no, ship_note).await {
        Ok(order) => Json(serde_json::json!({"success": true, "data": order})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_order_mark_paid(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let order_no = body.get("order_no").and_then(|v| v.as_str()).unwrap_or("").trim();
    if order_no.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "缺少订单号"}))).into_response();
    }
    match store.mark_shop_order_paid(order_no, None, true).await {
        Ok(order) => Json(serde_json::json!({"success": true, "data": order})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_shop_review_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let id = body.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    match store.delete_shop_review(id).await {
        Ok(()) => Json(serde_json::json!({"success": true})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_rating_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let id = body.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    match store.delete_review_rating(id).await {
        Ok(()) => Json(serde_json::json!({"success": true})).into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_settings_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let notice = body.get("notice").and_then(|v| v.as_str()).unwrap_or("");
    let pay_name = body.get("pay_name").and_then(|v| v.as_str()).unwrap_or("");
    match store.save_shop_settings(notice, pay_name).await {
        Ok(map) => Json(serde_json::json!({
            "success": true,
            "data": {
                "notice": map.get("cathi_shop_notice").cloned().unwrap_or_default(),
                "pay_name": map.get("cathi_shop_pay_name").cloned().unwrap_or_default(),
            }
        }))
        .into_response(),
        Err(e) => admin_forum_error(e),
    }
}

pub(super) async fn handle_admin_forum_site_settings_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let (site, store) = admin_forum_site(&state, &headers);
    if site.template != "forum" {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": "当前站点不是论坛站点"}))).into_response();
    }
    let existing = store.forum_settings().await.unwrap_or_default();
    let updates = match crate::forum::site_settings::sanitize_updates(&body, &existing) {
        Ok(v) => v,
        Err(msg) => {
            return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"success": false, "error": msg}))).into_response();
        }
    };
    match store.save_forum_settings(&updates).await {
        Ok(map) => Json(serde_json::json!({
            "success": true,
            "data": {
                "settings": crate::forum::site_settings::admin_json(&map),
            }
        }))
        .into_response(),
        Err(e) => admin_forum_error(e),
    }
}

// ============================================================================
// 整实例快照 / 导入预览
// ============================================================================

pub(super) struct ArchiveUpload {
    pub path: std::path::PathBuf,
    pub target_id: Option<String>,
    pub target_domain: Option<String>,
    pub allow_replace: bool,
}

impl Drop for ArchiveUpload {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

pub(super) async fn read_archive_multipart(
    mut multipart: Multipart,
    upload_dir: &std::path::Path,
    prefix: &str,
    max_bytes: u64,
) -> Result<ArchiveUpload, (StatusCode, String)> {
    if let Err(e) = std::fs::create_dir_all(upload_dir) {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("无法创建导入临时目录: {e}"),
        ));
    }
    let stamp = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let upload_path = upload_dir.join(format!(".{prefix}-{stamp}.zip"));
    let mut target_id: Option<String> = None;
    let mut target_domain: Option<String> = None;
    let mut allow_replace = false;
    let mut got_file = false;
    let mut total_bytes: u64 = 0;

    loop {
        let field = match multipart.next_field().await {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(e) => {
                let _ = tokio::fs::remove_file(&upload_path).await;
                return Err((StatusCode::BAD_REQUEST, format!("读取上传内容失败: {e}")));
            }
        };
        let name = field.name().unwrap_or_default().to_string();
        if name == "file" {
            got_file = true;
            let mut out = match tokio::fs::File::create(&upload_path).await {
                Ok(f) => f,
                Err(e) => {
                    return Err((
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("创建临时文件失败: {e}"),
                    ))
                }
            };
            let mut field = field;
            loop {
                match field.chunk().await {
                    Ok(Some(chunk)) => {
                        total_bytes = total_bytes.saturating_add(chunk.len() as u64);
                        if total_bytes > max_bytes {
                            let _ = out.shutdown().await;
                            let _ = tokio::fs::remove_file(&upload_path).await;
                            return Err((
                                StatusCode::PAYLOAD_TOO_LARGE,
                                "上传的归档超过大小上限".to_string(),
                            ));
                        }
                        if let Err(e) = out.write_all(&chunk).await {
                            let _ = tokio::fs::remove_file(&upload_path).await;
                            return Err((
                                StatusCode::INTERNAL_SERVER_ERROR,
                                format!("写入上传文件失败: {e}"),
                            ));
                        }
                    }
                    Ok(None) => break,
                    Err(e) => {
                        let _ = out.shutdown().await;
                        let _ = tokio::fs::remove_file(&upload_path).await;
                        return Err((StatusCode::BAD_REQUEST, format!("上传中断: {e}")));
                    }
                }
            }
            let _ = out.flush().await;
        } else {
            let value = match field.text().await {
                Ok(v) => v,
                Err(e) => {
                    let _ = tokio::fs::remove_file(&upload_path).await;
                    return Err((StatusCode::BAD_REQUEST, format!("读取表单字段失败: {e}")));
                }
            };
            match name.as_str() {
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
                "allow_replace" => {
                    allow_replace = matches!(value.trim(), "1" | "true" | "on" | "yes");
                }
                _ => {}
            }
        }
    }

    if !got_file || total_bytes == 0 {
        let _ = tokio::fs::remove_file(&upload_path).await;
        return Err((StatusCode::BAD_REQUEST, "请选择要上传的 zip 文件".to_string()));
    }
    Ok(ArchiveUpload {
        path: upload_path,
        target_id,
        target_domain,
        allow_replace,
    })
}

/// 导出整实例快照（多站点 + 全局用户 + 内容/数据/导航）为 zip 下载。
pub(super) async fn handle_admin_instance_export(
    State(state): State<AppState>,
) -> Response {
    let Some(config_path) = state.config.config_path.clone() else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"success": false, "error": "无法定位配置文件"})),
        )
            .into_response();
    };
    let root = project_root(&state);
    let exports_dir = root.join("data").join("backups").join("instance-exports");
    if let Err(e) = tokio::fs::create_dir_all(&exports_dir).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"success": false, "error": format!("无法创建导出目录: {e}")})),
        )
            .into_response();
    }
    let download_name = crate::site_archive::default_instance_export_filename();
    let stamp = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let tmp_path = exports_dir.join(format!(".task-{stamp}-{download_name}"));
    let result = match crate::site_archive::export_instance(&root, &config_path, &tmp_path).await {
        Ok(r) => r,
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"success": false, "error": e.to_string()})),
            )
                .into_response();
        }
    };
    tracing::info!(
        "后台导出整实例快照: {} 个站点（{}），内容 {} 个，数据 {} 个，{} 字节",
        result.site_count,
        result.site_ids.join(","),
        result.content_files,
        result.data_files,
        result.size
    );
    file_download_response(
        tmp_path,
        &download_name,
        true,
        vec![
            ("X-Instance-Export-Sites".to_string(), result.site_count.to_string()),
            ("X-Instance-Export-Size".to_string(), result.size.to_string()),
        ],
    )
    .await
}

/// 上传归档后先预览：识别单站点包 / 整实例快照，列出站点、用户数与冲突提示。
pub(super) async fn handle_admin_archive_preview(
    State(state): State<AppState>,
    multipart: Multipart,
) -> Response {
    let Some(config_path) = state.config.config_path.clone() else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"success": false, "error": "无法定位配置文件"})),
        )
            .into_response();
    };
    let root = project_root(&state);
    let upload_dir = root.join("data").join("backups").join("import-previews");
    let upload = match read_archive_multipart(multipart, &upload_dir, "preview", 4 * 1024 * 1024 * 1024).await {
        Ok(u) => u,
        Err((status, msg)) => {
            return (status, Json(serde_json::json!({"success": false, "error": msg}))).into_response()
        }
    };
    let zip_path = upload.path.clone();
    let opts = crate::site_archive::SiteImportOptions {
        target_id: upload.target_id.clone(),
        target_domain: upload.target_domain.clone(),
    };
    let allow_replace = upload.allow_replace;
    let preview_root = root.clone();
    let preview_cfg = config_path.clone();
    let preview = tokio::task::spawn_blocking(move || {
        crate::site_archive::preview_archive(&preview_root, &preview_cfg, &zip_path, &opts, allow_replace)
    })
    .await;
    drop(upload);
    match preview {
        Ok(Ok(p)) => Json(serde_json::json!({"success": true, "data": p})).into_response(),
        Ok(Err(e)) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"success": false, "error": e.to_string()})),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"success": false, "error": format!("预览失败: {e}")})),
        )
            .into_response(),
    }
}

/// 恢复整实例快照（已初始化实例需要 allow_replace=true）。
pub(super) async fn handle_admin_instance_import(
    State(state): State<AppState>,
    multipart: Multipart,
) -> Response {
    let Some(config_path) = state.config.config_path.clone() else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"success": false, "error": "无法定位配置文件"})),
        )
            .into_response();
    };
    let root = project_root(&state);
    let upload_dir = root.join("data").join("backups").join("import-previews");
    let upload = match read_archive_multipart(multipart, &upload_dir, "instance-import", 4 * 1024 * 1024 * 1024).await {
        Ok(u) => u,
        Err((status, msg)) => {
            return (status, Json(serde_json::json!({"success": false, "error": msg}))).into_response()
        }
    };
    let zip_path = upload.path.clone();
    let options = crate::site_archive::InstanceImportOptions {
        allow_replace: upload.allow_replace,
    };
    let apply_root = root.clone();
    let apply_cfg = config_path.clone();
    // 先关闭各站点论坛 SQLite 连接池，释放 forum.db 文件句柄；Windows 下否则无法覆盖数据目录。
    state.forum_stores.close_all().await;
    let res = tokio::task::spawn_blocking(move || {
        crate::site_archive::apply_instance_archive(&apply_root, &apply_cfg, &zip_path, &options)
    })
    .await;
    drop(upload);
    match res {
        Ok(Ok(applied)) => {
            tracing::info!(
                "后台恢复整实例快照: {} 个站点，内容 {} 个，数据 {} 个，用户 {} 个，覆盖={}",
                applied.site_count,
                applied.content_files,
                applied.data_files,
                applied.local_users_count,
                applied.replaced
            );
            Json(serde_json::json!({
                "success": true,
                "needs_restart": true,
                "data": applied,
                "message": "整实例快照已恢复，重启引擎后生效",
            }))
            .into_response()
        }
        Ok(Err(e)) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"success": false, "error": e.to_string()})),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"success": false, "error": format!("恢复整实例快照失败: {e}")})),
        )
            .into_response(),
    }
}

// ============================================================================
// 自动整实例快照：列表 / 立即创建 / 下载 / 删除（保留策略在创建后自动执行）
// ============================================================================

fn instance_snapshot_config_json(state: &AppState) -> serde_json::Value {
    let s = &state.config.scheduler;
    serde_json::json!({
        "enabled": s.enabled,
        "backup_interval_hours": s.backup_interval_hours,
        "backup_retention_count": s.backup_retention_count,
        "backup_retention_days": s.backup_retention_days,
    })
}

pub(super) async fn handle_admin_instance_snapshots_list(
    State(state): State<AppState>,
) -> Response {
    match state.backup_service.list_instance_snapshots() {
        Ok(items) => Json(serde_json::json!({
            "success": true,
            "snapshots": items,
            "config": instance_snapshot_config_json(&state),
        }))
        .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"success": false, "error": e.to_string()})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_admin_instance_snapshots_create(
    State(state): State<AppState>,
) -> Response {
    let Some(raw_cfg) = state.config.config_path.clone() else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"success": false, "error": "无法定位配置文件"})),
        )
            .into_response();
    };
    let root = project_root(&state);
    let cfg_path = if raw_cfg.is_absolute() {
        raw_cfg
    } else {
        root.join(raw_cfg)
    };
    match state
        .backup_service
        .create_instance_snapshot(&cfg_path, "instance-manual")
        .await
    {
        Ok((filename, size)) => {
            let s = &state.config.scheduler;
            let deleted = state
                .backup_service
                .prune_instance_snapshots(s.backup_retention_count, s.backup_retention_days)
                .unwrap_or_default();
            Json(serde_json::json!({
                "success": true,
                "data": {
                    "filename": filename,
                    "size": size,
                    "deleted": deleted,
                }
            }))
            .into_response()
        }
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"success": false, "error": format!("创建快照失败: {e}")})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_admin_instance_snapshots_delete(
    State(state): State<AppState>,
    Json(body): Json<serde_json::Value>,
) -> Response {
    let filename = body.get("filename").and_then(|v| v.as_str()).unwrap_or("").trim();
    if filename.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"success": false, "error": "缺少 filename"})),
        )
            .into_response();
    }
    match state.backup_service.delete_instance_snapshot(filename) {
        Ok(()) => Json(serde_json::json!({"success": true})).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"success": false, "error": e.to_string()})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_admin_instance_snapshots_download(
    State(state): State<AppState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> Response {
    let filename = params.get("name").map(|s| s.trim()).unwrap_or("");
    let Some(path) = state.backup_service.instance_snapshot_path(filename) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"success": false, "error": "非法的快照文件名"})),
        )
            .into_response();
    };
    if !path.is_file() {
        return (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"success": false, "error": "快照文件不存在"})),
        )
            .into_response();
    }
    file_download_response(path, filename, false, Vec::new()).await
}

