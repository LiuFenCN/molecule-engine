// 由 src/server/mod.rs 拆分而来：content 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;

// ★ 2026-11-08 已删除 `proxy_navcathi_api`。
//   它把 /index/* /Api/* /user/* /apps.* /weather.* /topSearch.* /Wallpaper/* 全部
//   反向代理到 https://free.中国 —— 一个与本站无关的外部中国域名，既造成链接跳转到
//   它的安全警告页，也让导航页在对方挂掉时整体不可用。导航数据现在完全由本地
//   public/navcathi/ 提供（见 handle_index_all / handle_navcathi_static）。

// ============================================================================
// API handlers
// ============================================================================

pub(super) async fn handle_api_posts(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let host = headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let site = state.resolve_site(&host);
    let content_dir = site.content_dir.join("posts");
    let mut posts = Vec::new();
    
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
                    
                    let excerpt = content.lines()
                        .skip_while(|l| !l.starts_with("---"))
                        .skip(1)
                        .skip_while(|l| !l.starts_with("---"))
                        .skip(1)
                        .take_while(|l| !l.is_empty())
                        .collect::<Vec<_>>()
                        .join(" ")
                        .chars().take(200).collect::<String>();
                    
                    let slug = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
                    
                    let tags: Vec<String> = content.lines()
                        .find(|l| l.starts_with("tags:"))
                        .and_then(|l| l.splitn(2, ':').nth(1))
                        .map(|s| s.trim().trim_matches('[').trim_matches(']').split(',').map(|t| t.trim().trim_matches('"').trim_matches('\'').to_string()).filter(|t| !t.is_empty()).collect())
                        .unwrap_or_default();
                    
                    let cover = content.lines()
                        .find(|l| l.starts_with("cover:"))
                        .and_then(|l| l.splitn(2, ':').nth(1))
                        .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
                        .unwrap_or_default();
                    
                    posts.push(serde_json::json!({
                        "slug": slug,
                        "title": title,
                        "date": date,
                        "excerpt": excerpt,
                        "tags": tags,
                        "cover": cover,
                        "url": format!("/blog/article/{}", slug),
                    }));
                }
            }
        }
    }
    
    posts.sort_by(|a, b| b["date"].as_str().unwrap_or("").cmp(a["date"].as_str().unwrap_or("")));
    
    let total = posts.len();
    let page: usize = params.get("page").and_then(|s| s.parse().ok()).unwrap_or(1).max(1);
    let page_size: usize = params.get("page_size").and_then(|s| s.parse().ok()).unwrap_or(10).max(1).min(100);
    let start = (page - 1) * page_size;
    let paginated_posts: Vec<_> = posts.into_iter().skip(start).take(page_size).collect();
    
    Json(serde_json::json!({
        "posts": paginated_posts,
        "total": total,
        "page": page,
        "page_size": page_size,
        "success": true
    }))
}



pub(super) async fn handle_api_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    let host = headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let site = state.resolve_site(&host);
    // slug 来自 URL 路径（axum 会做百分号解码，`%2e%2e%2f` 可解出 `../`），
    // 必须走 safe_child 校验，不能直接拼进文件路径。
    let posts_dir = site.content_dir.join("posts");
    let Some(file_path) = crate::fs_util::safe_child(&posts_dir, &format!("{}.md", slug)) else {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"error": "invalid slug", "success": false}))).into_response();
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
        
        let cover = content.lines()
            .find(|l| l.starts_with("cover:"))
            .and_then(|l| l.splitn(2, ':').nth(1))
            .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
            .unwrap_or_default();

        let body = content.lines()
            .skip_while(|l| !l.starts_with("---"))
            .skip(1)
            .skip_while(|l| !l.starts_with("---"))
            .skip(1)
            .collect::<Vec<_>>()
            .join("\n");

        // Convert markdown body to basic HTML
        let html_body = markdown_to_html(&body);

        Json(serde_json::json!({
            "slug": slug,
            "title": title,
            "date": date,
            "tags": tags,
            "cover": cover,
            "content": html_body,
            "url": format!("/blog/article/{}", slug),
        })).into_response()
    } else {
        Json(serde_json::json!({"error": "Post not found", "success": false})).into_response()
    }
}



pub(super) async fn handle_post_stats(
    Path(slug): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let path = format!("/blog/article/{}", slug);
    let views = state.stats_store(&host_of(&headers)).get_page_views(&path).await;
    Json(serde_json::json!({
        "views": views,
        "likes": 0,
        "success": true
    })).into_response()
}



pub(super) async fn handle_related_posts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    let content_dir = state.posts_dir(&host_of(&headers));
    let mut posts: Vec<(String, String, Vec<String>, String, String)> = Vec::new();
    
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
                    
                    let tags: Vec<String> = content.lines()
                        .find(|l| l.starts_with("tags:"))
                        .and_then(|l| l.splitn(2, ':').nth(1))
                        .map(|s| s.trim().trim_matches('[').trim_matches(']').split(',').map(|t| t.trim().trim_matches('"').trim_matches('\'').to_string()).filter(|t| !t.is_empty()).collect())
                        .unwrap_or_default();
                    
                    let excerpt = content.lines()
                        .skip_while(|l| !l.starts_with("---"))
                        .skip(1)
                        .skip_while(|l| !l.starts_with("---"))
                        .skip(1)
                        .take_while(|l| !l.is_empty())
                        .collect::<Vec<_>>()
                        .join(" ")
                        .chars().take(100).collect::<String>();
                    
                    let post_slug = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
                    posts.push((post_slug, title, tags, date, excerpt));
                }
            }
        }
    }
    
    let current_tags: Vec<String> = posts.iter()
        .find(|(s, _, _, _, _)| s == &slug)
        .map(|(_, _, tags, _, _)| tags.clone())
        .unwrap_or_default();
    
    let mut related: Vec<(usize, serde_json::Value)> = posts.into_iter()
        .filter(|(s, _, _, _, _)| s != &slug)
        .map(|(s, title, tags, date, excerpt)| {
            let score = tags.iter().filter(|t| current_tags.contains(t)).count();
            (score, serde_json::json!({
                "slug": s,
                "title": title,
                "date": date,
                "tags": tags,
                "excerpt": excerpt,
                "url": format!("/blog/article/{}", s),
            }))
        })
        .filter(|(score, _)| *score > 0)
        .collect();
    
    related.sort_by(|a, b| b.0.cmp(&a.0));
    
    let related_posts: Vec<_> = related.into_iter().take(5).map(|(_, p)| p).collect();
    
    if related_posts.is_empty() {
        Json(serde_json::json!({ "posts": [], "success": true })).into_response()
    } else {
        Json(serde_json::json!({ "posts": related_posts, "success": true })).into_response()
    }
}



pub(super) async fn handle_heatmap_site(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let content_dir = state.posts_dir(&host_of(&headers));
    let mut date_counts = std::collections::HashMap::new();
    
    if let Ok(entries) = std::fs::read_dir(content_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().map_or(false, |e| e == "md") {
                if let Ok(content) = std::fs::read_to_string(&path) {
                    if let Some(date) = content.lines()
                        .find(|l| l.starts_with("date:"))
                        .and_then(|l| l.splitn(2, ':').nth(1))
                        .map(|s| s.trim().to_string())
                    {
                        if !date.is_empty() {
                            *date_counts.entry(date).or_insert(0) += 1;
                        }
                    }
                }
            }
        }
    }
    
    let data: Vec<serde_json::Value> = date_counts
        .into_iter()
        .map(|(date, count)| serde_json::json!({
            "date": date,
            "count": count
        }))
        .collect();
    
    Json(serde_json::json!({
        "data": data,
        "success": true
    })).into_response()
}



pub(super) async fn handle_heatmap_github(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let username = params.get("username").map(|s| s.as_str()).unwrap_or("");
    
    if username.is_empty() {
        return Json(serde_json::json!({
            "error": "用户名不能为空",
            "success": false
        })).into_response();
    }
    
    let url = format!("https://github.com/users/{}/contributions", username);
    
    let client = outbound_client()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .unwrap();
    
    match client.get(&url).send().await {
        Ok(resp) => {
            if resp.status().is_success() {
                match resp.text().await {
                    Ok(html) => {
                        let mut data = Vec::new();
                        for line in html.lines() {
                            if line.contains("data-date=") && line.contains("data-level=") {
                                let date = line.split("data-date=\"").nth(1)
                                    .and_then(|s| s.split('"').next())
                                    .unwrap_or("");
                                let level = line.split("data-level=\"").nth(1)
                                    .and_then(|s| s.split('"').next())
                                    .and_then(|s| s.parse::<i32>().ok())
                                    .unwrap_or(0);
                                if !date.is_empty() {
                                    data.push(serde_json::json!({
                                        "date": date,
                                        "count": level
                                    }));
                                }
                            }
                        }
                        Json(serde_json::json!({
                            "data": data,
                            "username": username,
                            "success": true
                        })).into_response()
                    }
                    Err(_) => Json(serde_json::json!({
                        "error": "解析失败",
                        "success": false
                    })).into_response()
                }
            } else {
                Json(serde_json::json!({
                    "error": format!("请求失败: {}", resp.status()),
                    "success": false
                })).into_response()
            }
        }
        Err(e) => Json(serde_json::json!({
            "error": format!("网络错误: {}", e),
            "success": false
        })).into_response()
    }
}



pub(super) async fn handle_heatmap_github_user() -> impl IntoResponse {
    let mut username = String::new();
    if let Ok(content) = std::fs::read_to_string("config.toml") {
        let mut in_site_social = false;
        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with('[') && trimmed.ends_with(']') {
                in_site_social = trimmed == "[site.social]";
                continue;
            }
            if in_site_social && trimmed.starts_with("github") {
                if let Some(val) = trimmed.splitn(2, '=').nth(1) {
                    username = val.trim().trim_matches('"').trim_matches('\'').to_string();
                    break;
                }
            }
        }
    }
    Json(serde_json::json!({
        "username": username,
        "success": true
    })).into_response()
}



pub(super) async fn handle_heatmap_github_user_save(
    axum::extract::Json(params): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let username = params.get("username").and_then(|v| v.as_str()).unwrap_or("").to_string();
    // 严格校验 GitHub 用户名，防止 TOML 注入 / 配置投毒：
    // 仅允许字母数字与连字符，长度 1-39，且不以/不以连字符开头结尾；
    // 任何非法字符（换行/引号/方括号/= 等）直接拒绝，绝不静默剥离。
    let trimmed = username.trim();
    let valid = !trimmed.is_empty()
        && trimmed.len() <= 39
        && !trimmed.starts_with('-')
        && !trimmed.ends_with('-')
        && trimmed.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !valid {
        return Json(serde_json::json!({
            "ok": false,
            "error": "非法的 GitHub 用户名"
        }))
        .into_response();
    }
    let sanitized = trimmed.to_string();
    let file_path = std::path::Path::new("config.toml");
    
    let mut content = match std::fs::read_to_string(file_path) {
        Ok(c) => c,
        Err(_) => {
            return Json(serde_json::json!({
                "error": "读取配置失败",
                "success": false
            })).into_response();
        }
    };
    
    let has_site_social = content.contains("[site.social]");
    
    if !has_site_social {
        if !content.ends_with('\n') {
            content.push('\n');
        }
        content.push_str("[site.social]\n");
        content.push_str(&format!("github = \"{}\"\n", sanitized));
    } else {
        let re = regex::Regex::new(r"(?m)^github\s*=\s*.*$").unwrap();
        if re.is_match(&content) {
            content = re.replace(&content, &format!("github = \"{}\"", sanitized)).to_string();
        } else {
            let lines: Vec<&str> = content.lines().collect();
            let mut new_lines: Vec<String> = Vec::new();
            let mut in_site_social = false;
            let mut inserted = false;
            for line in lines {
                let trimmed = line.trim();
                if trimmed.starts_with('[') && trimmed.ends_with(']') {
                    if in_site_social && !inserted {
                        new_lines.push(format!("github = \"{}\"", sanitized));
                        inserted = true;
                    }
                    in_site_social = trimmed == "[site.social]";
                }
                new_lines.push(line.to_string());
            }
            if in_site_social && !inserted {
                new_lines.push(format!("github = \"{}\"", sanitized));
            }
            content = new_lines.join("\n");
            if !content.ends_with('\n') {
                content.push('\n');
            }
        }
    }
    
    match std::fs::write(file_path, content) {
        Ok(_) => Json(serde_json::json!({
            "success": true,
            "message": "保存成功"
        })).into_response(),
        Err(_) => Json(serde_json::json!({
            "error": "写入失败",
            "success": false
        })).into_response()
    }
}



pub(super) async fn handle_api_movies(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    Json(state.cached_collection(&host, "movies").await)
}



pub(super) async fn handle_api_games(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    Json(state.cached_collection(&host, "games").await)
}



pub(super) async fn handle_api_projects(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    Json(state.cached_collection(&host, "projects").await)
}



pub(super) async fn handle_api_links(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    Json(state.cached_collection(&host, "links").await)
}



pub(super) async fn handle_api_products(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    Json(state.cached_collection(&host, "product").await)
}



pub(super) async fn handle_api_diary(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    Json(state.cached_diary(&host).await)
}



pub(super) async fn handle_api_about(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.cached_about().await)
}



pub(super) async fn handle_api_config(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let host = headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let site = state.resolve_site(&host);
    let cfg = &state.config;
    Json(serde_json::json!({
        "success": true,
        "site": {
            "id": site.id,
            "title": site.title,
            "description": site.description,
            "author": site.author,
            "language": site.language,
            "url": site.url,
            "theme": site.theme,
        },
        "comments": {
            "enabled": cfg.comments.enabled,
            "require_approval": cfg.comments.require_approval,
            "per_page": cfg.comments.per_page,
            "max_length": cfg.comments.max_length,
        },
        "register": {
            "enabled": cfg.register.enabled,
        },
        "gallery": {
            "enabled": cfg.gallery.enabled,
        },
        "cdn": {
            "enabled": cfg.cdn.enabled,
            "base_url": cfg.cdn.base_url,
        },
        "cache": {
            "enabled": cfg.cache.driver != "none",
            "driver": cfg.cache.driver,
        },
    }))
}



pub(super) async fn handle_search_api() -> impl IntoResponse {
    Json(serde_json::json!({"results": [], "success": true}))
}



pub(super) async fn handle_gallery_api_albums(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let albums = state.gallery_store(&host_of(&headers)).get_albums().await;
    Json(serde_json::json!({"albums": albums, "success": true}))
}



pub(super) async fn handle_gallery_api_images(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let album = params.get("album").cloned().unwrap_or_default();
    let offset: usize = params.get("offset").and_then(|s| s.parse().ok()).unwrap_or(0);
    let limit: usize = params.get("limit").and_then(|s| s.parse().ok()).unwrap_or(30);
    let sort = params.get("sort").cloned().unwrap_or_default();
    
    let gstore = state.gallery_store(&host_of(&headers));
    let mut images = if album.is_empty() {
        gstore.get_all_images().await
    } else {
        gstore.get_album_images(&album).await
    };
    
    // Sort if requested
    if sort == "asc" {
        images.sort_by_key(|img| img.modified);
    } else if sort == "desc" {
        images.sort_by(|a, b| b.modified.cmp(&a.modified));
    }
    // else: random (already shuffled by get_all_images/get_album_images)
    
    let total = images.len();
    let paginated: Vec<_> = images.into_iter().skip(offset).take(limit).collect();
    Json(serde_json::json!({"images": paginated, "total": total, "success": true}))
}



pub(super) async fn handle_gallery_game(State(_state): State<AppState>, Path(_slug): Path<String>) -> impl IntoResponse {
    StatusCode::NOT_FOUND.into_response()
}



pub(super) async fn handle_gallery_image(State(state): State<AppState>, Path(path): Path<String>, headers: HeaderMap) -> impl IntoResponse {
    let base = state.gallery_uploads_dir(&host_of(&headers));
    let base_str = base.to_string_lossy().into_owned();
    let file_path = match crate::fs_util::safe_join(&base_str, &path) {
        Some(p) => p,
        None => return StatusCode::FORBIDDEN.into_response(),
    };
    if let Ok(content) = tokio::fs::read(&file_path).await {
        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
        Response::builder()
            .header(header::CONTENT_TYPE, mime.as_ref())
            .header(header::CACHE_CONTROL, "public, max-age=86400")
            .body(Body::from(content))
            .unwrap()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}



pub(super) async fn handle_gallery_upload_image(State(state): State<AppState>, Path(path): Path<String>, headers: HeaderMap) -> impl IntoResponse {
    let base = state.gallery_uploads_dir(&host_of(&headers));
    let base_str = base.to_string_lossy().into_owned();
    let file_path = match crate::fs_util::safe_join(&base_str, &path) {
        Some(p) => p,
        None => return StatusCode::FORBIDDEN.into_response(),
    };
    if let Ok(content) = tokio::fs::read(&file_path).await {
        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
        Response::builder()
            .header(header::CONTENT_TYPE, mime.as_ref())
            .header(header::CACHE_CONTROL, "public, max-age=86400")
            .body(Body::from(content))
            .unwrap()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}



pub(super) async fn handle_collection_image(State(state): State<AppState>, Path((_id, _filename)): Path<(String, String)>, headers: HeaderMap) -> impl IntoResponse {
    let path_str = format!("{}/{}", _id, _filename);
    let base = state.collection_images_dir(&host_of(&headers));
    let base_str = base.to_string_lossy().into_owned();
    let file_path = match crate::fs_util::safe_join(&base_str, &path_str) {
        Some(p) => p,
        None => return StatusCode::FORBIDDEN.into_response(),
    };
    if let Ok(content) = tokio::fs::read(&file_path).await {
        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
        Response::builder()
            .header(header::CONTENT_TYPE, mime.as_ref())
            .header(header::CACHE_CONTROL, "public, max-age=86400")
            .body(Body::from(content))
            .unwrap()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}



pub(super) async fn handle_rss(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let content_dir = state.posts_dir(&host_of(&headers));
    let site = state.resolve_site(&host_of(&headers));
    let mut posts = Vec::new();
    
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
                    
                    let excerpt = content.lines()
                        .skip_while(|l| !l.starts_with("---"))
                        .skip(1)
                        .skip_while(|l| !l.starts_with("---"))
                        .skip(1)
                        .take_while(|l| !l.is_empty())
                        .collect::<Vec<_>>()
                        .join(" ")
                        .chars().take(200).collect::<String>();
                    
                    let slug = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
                    let url = format!("{}/blog/article/{}", site.url.trim_end_matches('/'), slug);
                    
                    posts.push((title, url, date, excerpt, slug));
                }
            }
        }
    }
    
    posts.sort_by(|a, b| b.2.cmp(&a.2));
    
    let mut items_xml = String::new();
    for (title, url, date, description, _slug) in posts.iter().take(20) {
        items_xml.push_str(&format!(
            "<item><title>{}</title><link>{}</link><pubDate>{}</pubDate><description>{}</description></item>\n",
            escape_xml(title),
            url,
            date_to_rfc2822(date),
            escape_xml(description)
        ));
    }
    
    let site_title = &site.title;
    let site_desc = &site.description;
    let site_url = &site.url;
    
    let rss = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
<title>{}</title>
<description>{}</description>
<link>{}</link>
{}
</channel>
</rss>"#,
        escape_xml(site_title),
        escape_xml(site_desc),
        site_url,
        items_xml
    );
    
    Response::builder()
        .header(header::CONTENT_TYPE, "application/rss+xml; charset=utf-8")
        .body(Body::from(rss))
        .unwrap()
}



pub(super) fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
     .replace('<', "&lt;")
     .replace('>', "&gt;")
     .replace('"', "&quot;")
     .replace('\'', "&apos;")
}



pub(super) fn date_to_rfc2822(date: &str) -> String {
    if date.is_empty() {
        return String::new();
    }
    date.to_string()
}



pub(super) async fn handle_sitemap() -> impl IntoResponse {
    let sitemap = r#"<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>/</loc></url>
</urlset>"#;
    Response::builder()
        .header(header::CONTENT_TYPE, "application/xml")
        .body(Body::from(sitemap))
        .unwrap()
}



// ============================================================================
// 改进5（a）：/api/modules —— 暴露现有 ModuleStore，driver=none 也能直接用
// ============================================================================
pub(super) async fn handle_api_modules(State(state): State<AppState>) -> impl IntoResponse {
    let modules = state.module_store.get_modules().await;
    Json(serde_json::json!({
        "success": true,
        "modules": modules,
    }))
}



// ============================================================================
// 改进5（b）：/api/stats —— 公开的站点统计，shape 对齐前端 SiteStats
// ============================================================================
pub(super) async fn handle_api_stats(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    // 文章数：扫一下当前站点 content_dir/posts
    let content_dir = state.posts_dir(&host_of(&headers));
    let total_posts = if let Ok(entries) = std::fs::read_dir(content_dir) {
        entries
            .flatten()
            .filter(|e| e.path().extension().map_or(false, |ext| ext == "md"))
            .count()
    } else {
        0
    };
    // 评论数：从当前站点的 CommentStore 内存中数（offline-only）
    let total_comments = state.comment_store(&host_of(&headers)).get_all_comments().await.len() as u64;
    // 用户数：data/users.json
    let total_users: u64 = std::fs::read_to_string("data/users.json")
        .ok()
        .and_then(|c| serde_json::from_str::<serde_json::Value>(&c).ok())
        .and_then(|v| v.get("users").and_then(|u| u.as_array()).cloned())
        .map(|a| a.len() as u64)
        .unwrap_or(0);
    // 阅读总量：取 data/stats.json 里的 total_page_views，没有就 0
    let total_views: u64 = std::fs::read_to_string("data/stats.json")
        .ok()
        .and_then(|c| serde_json::from_str::<serde_json::Value>(&c).ok())
        .and_then(|v| v.get("total_page_views").and_then(|n| n.as_u64()))
        .unwrap_or(0);

    Json(serde_json::json!({
        "success": true,
        "stats": {
            "total_posts": total_posts,
            "total_views": total_views,
            "total_comments": total_comments,
            "total_users": total_users,
        }
    }))
}



pub(super) async fn handle_tags_list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let content_dir = state.posts_dir(&host_of(&headers));
    let mut tag_counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    
    if let Ok(entries) = std::fs::read_dir(content_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().map_or(false, |e| e == "md") {
                if let Ok(content) = std::fs::read_to_string(&path) {
                    let tags: Vec<String> = content.lines()
                        .find(|l| l.starts_with("tags:"))
                        .and_then(|l| l.splitn(2, ':').nth(1))
                        .map(|s| s.trim().trim_matches('[').trim_matches(']').split(',').map(|t| t.trim().trim_matches('"').trim_matches('\'').to_string()).filter(|t| !t.is_empty()).collect())
                        .unwrap_or_default();
                    for tag in tags {
                        *tag_counts.entry(tag).or_insert(0) += 1;
                    }
                }
            }
        }
    }
    
    let mut tags: Vec<serde_json::Value> = tag_counts.into_iter()
        .map(|(name, count)| serde_json::json!({ "name": name, "count": count }))
        .collect();
    tags.sort_by(|a, b| b["count"].as_i64().unwrap_or(0).cmp(&a["count"].as_i64().unwrap_or(0)));
    
    Json(serde_json::json!({ "tags": tags, "success": true }))
}



pub(super) fn replace_tag_in_files(content_dir: &std::path::Path, old_names: &[String], new_name: &str) -> crate::Result<usize> {
    let mut updated = 0;

    if !content_dir.exists() {
        return Ok(0);
    }

    let entries: Vec<_> = std::fs::read_dir(content_dir)?
        .flatten()
        .filter(|e| e.path().extension().map_or(false, |ext| ext == "md"))
        .collect();

    for entry in entries {
        let path = entry.path();
        let content = std::fs::read_to_string(&path)?;
        let mut new_content = String::new();
        let mut changed = false;

        for line in content.lines() {
            if line.starts_with("tags:") {
                let tags_part = line.splitn(2, ':').nth(1).unwrap_or("").trim();
                let has_brackets = tags_part.starts_with('[') && tags_part.ends_with(']');
                let inner = if has_brackets {
                    &tags_part[1..tags_part.len()-1]
                } else {
                    tags_part
                };

                let tags: Vec<String> = inner
                    .split(',')
                    .map(|t| t.trim().trim_matches('"').trim_matches('\'').to_string())
                    .filter(|t| !t.is_empty())
                    .collect();

                let mut new_tags: Vec<String> = Vec::new();
                let mut found_new = false;
                for tag in &tags {
                    if old_names.iter().any(|o| o == tag) {
                        if !found_new && !new_tags.iter().any(|t| t == new_name) {
                            new_tags.push(new_name.to_string());
                            found_new = true;
                        }
                    } else if !new_tags.iter().any(|t| t == tag) {
                        new_tags.push(tag.clone());
                    }
                }

                if tags != new_tags {
                    let tag_str = new_tags.join(", ");
                    new_content.push_str(&format!("tags: [{}]\n", tag_str));
                    changed = true;
                    continue;
                }
            }
            new_content.push_str(line);
            new_content.push('\n');
        }

        if changed {
            std::fs::write(&path, &new_content)?;
            updated += 1;
        }
    }

    Ok(updated)
}



pub(super) async fn handle_tags_rename(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let posts_dir = state.posts_dir(&host_of(&headers));
    let old_name = body.get("old_name").and_then(|v| v.as_str()).unwrap_or("");
    let new_name = body.get("new_name").and_then(|v| v.as_str()).unwrap_or("");

    if old_name.is_empty() || new_name.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "旧标签名和新标签名不能为空"})).into_response();
    }
    if old_name == new_name {
        return Json(serde_json::json!({"ok": false, "error": "新旧标签名不能相同"})).into_response();
    }

    match replace_tag_in_files(&posts_dir, &[old_name.to_string()], new_name) {
        Ok(count) => Json(serde_json::json!({"ok": true, "updated_posts": count})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_tags_merge(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let posts_dir = state.posts_dir(&host_of(&headers));
    let source_tags = body.get("source_tags")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect::<Vec<_>>())
        .unwrap_or_default();
    let target_tag = body.get("target_tag").and_then(|v| v.as_str()).unwrap_or("");

    if source_tags.is_empty() || target_tag.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "源标签和目标标签不能为空"})).into_response();
    }

    match replace_tag_in_files(&posts_dir, &source_tags, target_tag) {
        Ok(count) => Json(serde_json::json!({"ok": true, "updated_posts": count})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}

