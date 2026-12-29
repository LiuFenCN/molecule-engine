// 由 src/server/mod.rs 拆分而来：interactions 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;


pub(super) async fn handle_diary_list(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let items = state.diary_store(&host_of(&headers)).get_all_entries().await;
    Json(serde_json::json!({"entries": items, "ok": true}))
}



// ===================== 日记/收藏 写接口（按站点隔离落盘） =====================

#[derive(Debug, Deserialize)]
pub(super) struct DiarySaveBody {
    #[serde(default)]
    id: Option<String>,
    title: String,
    content: String,
    #[serde(default)]
    mood: String,
    date: String,
    #[serde(default)]
    is_public: bool,
}



#[derive(Debug, Deserialize)]
pub(super) struct CollectionSaveBody {
    #[serde(default)]
    id: Option<String>,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    cover: String,
    #[serde(default)]
    category: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    rating: Option<f64>,
    #[serde(default)]
    extra: HashMap<String, String>,
    #[serde(default)]
    is_public: bool,
    #[serde(default)]
    order: i32,
}



#[derive(Debug, Deserialize)]
pub(super) struct IdBody {
    id: String,
}



pub(super) async fn diary_persist(store: &Arc<crate::diary::DiaryStore>, body: DiarySaveBody) -> serde_json::Value {
    match body.id.as_deref() {
        Some(id) => match store.update_entry(id, &body.title, &body.content, &body.mood, &body.date, body.is_public).await {
            Ok(true) => {
                let entries = store.get_all_entries().await;
                let entry = entries.into_iter().find(|e| e.id == id);
                serde_json::json!({ "ok": true, "entry": entry })
            }
            Ok(false) => serde_json::json!({ "ok": false, "error": "not_found" }),
            Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }),
        },
        None => match store.add_entry(&body.title, &body.content, &body.mood, &body.date, body.is_public).await {
            Ok(entry) => serde_json::json!({ "ok": true, "entry": entry }),
            Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }),
        },
    }
}



pub(super) async fn collection_persist(store: &Arc<crate::collection::CollectionStore>, body: CollectionSaveBody) -> serde_json::Value {
    let (tags, extra) = (body.tags, body.extra);
    match body.id.as_deref() {
        Some(id) => match store.update_item(id, &body.title, &body.description, &body.url, &body.cover, &body.category, tags, body.rating, extra, body.is_public, body.order).await {
            Ok(true) => {
                let items = store.get_all_items().await;
                let item = items.into_iter().find(|i| i.id == id);
                serde_json::json!({ "ok": true, "item": item })
            }
            Ok(false) => serde_json::json!({ "ok": false, "error": "not_found" }),
            Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }),
        },
        None => match store.add_item(&body.title, &body.description, &body.url, &body.cover, &body.category, tags, body.rating, extra, body.is_public, body.order).await {
            Ok(item) => serde_json::json!({ "ok": true, "item": item }),
            Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }),
        },
    }
}



// ---- Diary 写接口（按 Host 解析站点） ----
pub(super) async fn handle_diary_save(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<DiarySaveBody>) -> impl IntoResponse {
    let host = host_of(&headers);
    let store = state.diary_store(&host);
    let resp = Json(diary_persist(&store, body).await);
    state.invalidate_diary(&host).await;
    resp
}


pub(super) async fn handle_diary_add(State(state): State<AppState>, headers: HeaderMap, Json(mut body): Json<DiarySaveBody>) -> impl IntoResponse {
    body.id = None; // 强制新建
    let host = host_of(&headers);
    let store = state.diary_store(&host);
    let resp = Json(diary_persist(&store, body).await);
    state.invalidate_diary(&host).await;
    resp
}


pub(super) async fn handle_diary_update(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<DiarySaveBody>) -> impl IntoResponse {
    if body.id.is_none() {
        return Json(serde_json::json!({ "ok": false, "error": "id_required" }));
    }
    let host = host_of(&headers);
    let store = state.diary_store(&host);
    let resp = Json(diary_persist(&store, body).await);
    state.invalidate_diary(&host).await;
    resp
}


pub(super) async fn handle_diary_delete(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<IdBody>) -> impl IntoResponse {
    let host = host_of(&headers);
    let store = state.diary_store(&host);
    let resp = Json(match store.delete_entry(&body.id).await {
        Ok(true) => serde_json::json!({ "ok": true }),
        Ok(false) => serde_json::json!({ "ok": false, "error": "not_found" }),
        Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }),
    });
    state.invalidate_diary(&host).await;
    resp
}


pub(super) async fn handle_diary_toggle_public(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<IdBody>) -> impl IntoResponse {
    let host = host_of(&headers);
    let store = state.diary_store(&host);
    let resp = Json(match store.toggle_public(&body.id).await {
        Ok(true) => serde_json::json!({ "ok": true }),
        Ok(false) => serde_json::json!({ "ok": false, "error": "not_found" }),
        Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }),
    });
    state.invalidate_diary(&host).await;
    resp
}



// ---- Collections 写接口（movies/games/projects/links/product，按 Host 解析站点） ----
pub(super) async fn handle_collection_save(Path(kind): Path<String>, State(state): State<AppState>, headers: HeaderMap, Json(body): Json<CollectionSaveBody>) -> impl IntoResponse {
    let Some(kind) = normalize_collection_kind(&kind) else { return invalid_collection_kind(&kind) };
    let host = host_of(&headers);
    let store = state.collection_store(&host, kind);
    let resp = Json(collection_persist(&store, body).await);
    state.invalidate_collection(&host, kind).await;
    resp.into_response()
}


pub(super) async fn handle_collection_add(Path(kind): Path<String>, State(state): State<AppState>, headers: HeaderMap, Json(mut body): Json<CollectionSaveBody>) -> impl IntoResponse {
    let Some(kind) = normalize_collection_kind(&kind) else { return invalid_collection_kind(&kind) };
    body.id = None;
    let host = host_of(&headers);
    let store = state.collection_store(&host, kind);
    let resp = Json(collection_persist(&store, body).await);
    state.invalidate_collection(&host, kind).await;
    resp.into_response()
}


pub(super) async fn handle_collection_update(Path(kind): Path<String>, State(state): State<AppState>, headers: HeaderMap, Json(body): Json<CollectionSaveBody>) -> impl IntoResponse {
    let Some(kind) = normalize_collection_kind(&kind) else { return invalid_collection_kind(&kind) };
    if body.id.is_none() {
        return Json(serde_json::json!({ "ok": false, "error": "id_required" })).into_response();
    }
    let host = host_of(&headers);
    let store = state.collection_store(&host, kind);
    let resp = Json(collection_persist(&store, body).await);
    state.invalidate_collection(&host, kind).await;
    resp.into_response()
}


pub(super) async fn handle_collection_delete(Path(kind): Path<String>, State(state): State<AppState>, headers: HeaderMap, Json(body): Json<IdBody>) -> impl IntoResponse {
    let Some(kind) = normalize_collection_kind(&kind) else { return invalid_collection_kind(&kind) };
    let host = host_of(&headers);
    let store = state.collection_store(&host, kind);
    let resp = Json(match store.delete_item(&body.id).await {
        Ok(true) => serde_json::json!({ "ok": true }),
        Ok(false) => serde_json::json!({ "ok": false, "error": "not_found" }),
        Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }),
    });
    state.invalidate_collection(&host, kind).await;
    resp.into_response()
}


pub(super) async fn handle_collection_toggle(Path(kind): Path<String>, State(state): State<AppState>, headers: HeaderMap, Json(body): Json<IdBody>) -> impl IntoResponse {
    let Some(kind) = normalize_collection_kind(&kind) else { return invalid_collection_kind(&kind) };
    let host = host_of(&headers);
    let store = state.collection_store(&host, kind);
    let resp = Json(match store.toggle_public(&body.id).await {
        Ok(true) => serde_json::json!({ "ok": true }),
        Ok(false) => serde_json::json!({ "ok": false, "error": "not_found" }),
        Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }),
    });
    state.invalidate_collection(&host, kind).await;
    resp.into_response()
}



pub(super) fn invalid_collection_kind(kind: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({
            "ok": false,
            "error": format!("未知的收藏类型: {}", kind)
        })),
    )
        .into_response()
}



pub(super) async fn handle_movies_list(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    let payload = state.cached_collection(&host, "movies").await;
    Json(serde_json::json!({ "items": payload["items"] }))
}



// movies/games/projects/links/product 写接口已由 /{type}/* 动态路由 + handle_collection_* 接管

pub(super) async fn handle_movies_fetch_douban() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



pub(super) async fn handle_games_list(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    let payload = state.cached_collection(&host, "games").await;
    Json(serde_json::json!({ "items": payload["items"] }))
}



// games 写接口已由 /{type}/* 动态路由 + handle_collection_* 接管

pub(super) async fn handle_games_import_obsidian() -> impl IntoResponse {
    Json(serde_json::json!({"ok": true}))
}



// games 写接口已由 /{type}/* 动态路由 + handle_collection_* 接管

pub(super) async fn handle_projects_list(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    let payload = state.cached_collection(&host, "projects").await;
    Json(serde_json::json!({ "items": payload["items"] }))
}



// projects 写接口已由 /{type}/* 动态路由 + handle_collection_* 接管

pub(super) async fn handle_links_list(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    let payload = state.cached_collection(&host, "links").await;
    Json(serde_json::json!({ "items": payload["items"] }))
}



// links 写接口已由 /{type}/* 动态路由 + handle_collection_* 接管

pub(super) async fn handle_products_list(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let host = host_of(&headers);
    let payload = state.cached_collection(&host, "product").await;
    Json(serde_json::json!({ "items": payload["items"] }))
}



// products 写接口已由 /{type}/* 动态路由 + handle_collection_* 接管

/// 公开评论视图：绝不返回 email / ip / user_agent / is_approved 等内部字段。
fn public_comment_json(c: &crate::comment::Comment) -> serde_json::Value {
    serde_json::json!({
        "id": c.id,
        "post_slug": c.post_id,
        "post_title": c.post_title,
        "author": c.author,
        "website": c.website,
        "content": c.content,
        "created_at": c.created_at,
    })
}

pub(super) async fn handle_comments_list(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let comments_enabled = crate::site_policy::load(state.resolve_site(&host)).comments_enabled
        && state.config.comments.enabled;
    if !comments_enabled {
        return Json(serde_json::json!({
            "items": [],
            "success": true,
            "comments_enabled": false,
        }))
        .into_response();
    }
    let post_id = params.get("post_slug")
        .or_else(|| params.get("post_id"))
        .cloned()
        .unwrap_or_default();

    let store = state.comment_store(&host);
    let comments = if post_id.is_empty() {
        // 公开列表只返回已审核通过的评论，未审核的不能通过接口探测。
        store.get_comments_by_status("approved").await
    } else {
        store.get_approved_comments_for_post(&post_id).await
    };
    let items: Vec<serde_json::Value> = comments.iter().map(public_comment_json).collect();

    Json(serde_json::json!({
        "items": items,
        "success": true,
        "comments_enabled": true,
    }))
    .into_response()
}



pub(super) async fn handle_admin_comments_list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let comments = state.comment_store(&host_of(&headers)).get_all_comments().await;
    Json(serde_json::json!({"comments": comments, "ok": true}))
}



pub(super) async fn handle_comments_approve(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(body): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if id.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "id required"})).into_response();
    }
    match state.comment_store(&host_of(&headers)).approve_comment(&id).await {
        Ok(true) => Json(serde_json::json!({"ok": true})).into_response(),
        Ok(false) => Json(serde_json::json!({"ok": false, "error": "not_found"})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_comments_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(body): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if id.is_empty() {
        return Json(serde_json::json!({"ok": false, "error": "id required"})).into_response();
    }
    match state.comment_store(&host_of(&headers)).delete_comment(&id).await {
        Ok(true) => Json(serde_json::json!({"ok": true})).into_response(),
        Ok(false) => Json(serde_json::json!({"ok": false, "error": "not_found"})).into_response(),
        Err(e) => Json(serde_json::json!({"ok": false, "error": e.to_string()})).into_response(),
    }
}



pub(super) async fn handle_comments_add(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Json(body): axum::extract::Json<serde_json::Value>,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let comments_enabled = crate::site_policy::load(state.resolve_site(&host)).comments_enabled
        && state.config.comments.enabled;
    if !comments_enabled {
        return Json(serde_json::json!({ "success": false, "error": "本站已关闭留言" })).into_response();
    }

    let post_id = body.get("post_slug")
        .or_else(|| body.get("post_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(160)
        .collect::<String>();
    let post_title = body.get("post_title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(200)
        .collect::<String>();
    let author = body.get("author")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(40)
        .collect::<String>();
    let email = body.get("email")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(120)
        .collect::<String>();
    let website = body.get("website")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(200)
        .collect::<String>();
    let content = body.get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(2000)
        .collect::<String>();

    if post_id.is_empty() || author.is_empty() || content.is_empty() {
        return Json(serde_json::json!({ "success": false, "error": "缺少必要字段" })).into_response();
    }
    if !email.is_empty() && (!email.contains('@') || email.chars().any(|c| c.is_whitespace() || c.is_control())) {
        return Json(serde_json::json!({ "success": false, "error": "邮箱格式不正确" })).into_response();
    }
    if !website.is_empty() && !(website.starts_with("http://") || website.starts_with("https://")) {
        return Json(serde_json::json!({ "success": false, "error": "网站地址需以 http:// 或 https:// 开头" })).into_response();
    }

    // 记录真实来源 IP / UA（原来硬编码 127.0.0.1 和空串，评论风控与审计完全失真）。
    let ip = headers
        .get("x-real-ip")
        .or_else(|| headers.get("x-forwarded-for"))
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    let user_agent = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .chars()
        .take(256)
        .collect::<String>();
    
    let require_approval = state.config.comments.require_approval;

    match state.comment_store(&host).add_comment(
        &post_id, &post_title, &author, &email, &website, &content, &ip, &user_agent, require_approval
    ).await {
        Ok(comment) => Json(serde_json::json!({
            "success": true,
            "comment": public_comment_json(&comment),
            "message": if require_approval { "评论已提交，等待审核" } else { "评论发表成功" }
        })).into_response(),
        Err(e) => Json(serde_json::json!({ "success": false, "error": e.to_string() })).into_response(),
    }
}



pub(super) async fn handle_stats_data() -> impl IntoResponse {
    Json(serde_json::json!({"data": []}))
}



pub(super) async fn handle_stats_realtime() -> impl IntoResponse {
    Json(serde_json::json!({"online": 0}))
}



pub(super) async fn handle_stats_export() -> impl IntoResponse {
    StatusCode::NOT_FOUND.into_response()
}

