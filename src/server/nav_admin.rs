//! 导航模板后台管理：直接读写 `public/navcathi/index/all.json`。
//!
//! 设计原则：
//! - 只修改 `data.site` 以及 `data.link` 里的 pageGroup / iconGroup / icon 三类条目，
//!   保留 `config`、`tabbar`、`removed_ids`、`component` 和未知字段，避免破坏导航模板前端；
//! - 每次写入前备份 `all.json.bak`，Linux 下用临时文件 rename 原子替换；
//! - 所有写操作串行加锁，防止并发保存互相覆盖；
//! - 仅 template == nav 的站点允许调用。

use super::*;
use once_cell::sync::Lazy;
use std::sync::atomic::{AtomicU64, Ordering};

static NAV_ADMIN_LOCK: Lazy<std::sync::Mutex<()>> = Lazy::new(|| std::sync::Mutex::new(()));
static NAV_ID_SEQ: AtomicU64 = AtomicU64::new(0);

fn nav_data_path() -> std::path::PathBuf {
    std::path::PathBuf::from("public/navcathi/index/all.json")
}

fn nav_example_path() -> std::path::PathBuf {
    std::path::PathBuf::from("public/navcathi/all.example.json")
}

fn nav_err(msg: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({"success": false, "error": msg})),
    )
        .into_response()
}

fn nav_require_nav_site(state: &AppState, headers: &HeaderMap) -> Result<(), Response> {
    let host = host_of(headers);
    let site = state.resolve_site(&host);
    if site.template.to_ascii_lowercase() != "nav" {
        return Err(nav_err("当前站点不是导航站点"));
    }
    Ok(())
}

fn nav_load_doc() -> Result<serde_json::Value, String> {
    let path = nav_data_path();
    let content = if path.is_file() {
        std::fs::read_to_string(&path).map_err(|e| format!("读取导航数据失败：{e}"))?
    } else {
        let example = nav_example_path();
        if example.is_file() {
            std::fs::read_to_string(&example).map_err(|e| format!("读取导航示例数据失败：{e}"))?
        } else {
            r#"{"code":1,"data":{"config":{},"site":{},"link":[],"tabbar":[],"removed_ids":[]}}"#.to_string()
        }
    };
    let mut value: serde_json::Value =
        serde_json::from_str(&content).map_err(|e| format!("导航数据不是合法 JSON：{e}"))?;
    if !value.is_object() {
        return Err("导航数据根节点不是对象".to_string());
    }
    if !value.get("data").map(|v| v.is_object()).unwrap_or(false) {
        value = serde_json::json!({"code": 1, "data": value});
    }
    {
        let data = value.get_mut("data").and_then(|v| v.as_object_mut()).unwrap();
        data.entry("site").or_insert_with(|| serde_json::json!({}));
        data.entry("link").or_insert_with(|| serde_json::json!([]));
        data.entry("config").or_insert_with(|| serde_json::json!({}));
        data.entry("tabbar").or_insert_with(|| serde_json::json!([]));
        if !data.get("site").map(|v| v.is_object()).unwrap_or(false) {
            data.insert("site".into(), serde_json::json!({}));
        }
        if !data.get("link").map(|v| v.is_array()).unwrap_or(false) {
            data.insert("link".into(), serde_json::json!([]));
        }
    }
    Ok(value)
}

fn nav_save_doc(value: &serde_json::Value) -> Result<(), String> {
    let path = nav_data_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建导航数据目录失败：{e}"))?;
    }
    let bytes = serde_json::to_vec(value).map_err(|e| format!("序列化导航数据失败：{e}"))?;
    if path.is_file() {
        let backup = path.with_extension("json.bak");
        let _ = std::fs::copy(&path, &backup);
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, &bytes).map_err(|e| format!("写入导航临时文件失败：{e}"))?;
    #[cfg(windows)]
    {
        std::fs::copy(&tmp, &path).map_err(|e| format!("替换导航数据失败：{e}"))?;
        let _ = std::fs::remove_file(&tmp);
    }
    #[cfg(not(windows))]
    {
        std::fs::rename(&tmp, &path).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            format!("替换导航数据失败：{e}")
        })?;
    }
    Ok(())
}

fn nav_str(v: &serde_json::Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn nav_i64(v: &serde_json::Value, key: &str) -> Option<i64> {
    v.get(key).and_then(|x| {
        x.as_i64()
            .or_else(|| x.as_f64().map(|f| f as i64))
            .or_else(|| x.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
    })
}

fn nav_chars(s: &str) -> usize {
    s.chars().count()
}

fn nav_reject_unsafe_url(url: &str, label: &str) -> Result<(), String> {
    let lower = url.trim().to_ascii_lowercase();
    if lower.starts_with("javascript:")
        || lower.starts_with("data:")
        || lower.starts_with("vbscript:")
    {
        return Err(format!("{label} 使用了不支持的协议"));
    }
    Ok(())
}

fn nav_unique_id(links: &[serde_json::Value]) -> String {
    for _ in 0..16 {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let seq = NAV_ID_SEQ.fetch_add(1, Ordering::Relaxed) as u128;
        let id = format!("NAV-{:X}-{:X}", nanos ^ (seq << 48), seq + 1);
        if !links
            .iter()
            .any(|x| x.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
        {
            return id;
        }
    }
    format!("NAV-{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0))
}

fn nav_collect_descendants(folders: &[serde_json::Value], root_id: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut frontier: Vec<String> = vec![root_id.to_string()];
    while let Some(cur) = frontier.pop() {
        for f in folders {
            if f.get("type").and_then(|v| v.as_str()) != Some("iconGroup") {
                continue;
            }
            if f.get("pid").and_then(|v| v.as_str()) == Some(cur.as_str()) {
                if let Some(id) = f.get("id").and_then(|v| v.as_str()) {
                    if !out.iter().any(|x| x == id) && id != root_id {
                        out.push(id.to_string());
                        frontier.push(id.to_string());
                    }
                }
            }
        }
    }
    out
}

fn nav_folder_chain_has(folders: &[serde_json::Value], start_pid: &str, needle: &str) -> bool {
    let mut cur = start_pid.to_string();
    let mut guard = 0;
    while !cur.is_empty() && guard < 64 {
        if cur == needle {
            return true;
        }
        let Some(f) = folders.iter().find(|x| {
            x.get("type").and_then(|v| v.as_str()) == Some("iconGroup")
                && x.get("id").and_then(|v| v.as_str()) == Some(cur.as_str())
        }) else {
            break;
        };
        cur = f.get("pid").and_then(|v| v.as_str()).unwrap_or("").to_string();
        guard += 1;
    }
    false
}

fn nav_overview_payload(doc: &serde_json::Value) -> serde_json::Value {
    let data = doc.get("data").cloned().unwrap_or_else(|| serde_json::json!({}));
    let site = data.get("site").cloned().unwrap_or_else(|| serde_json::json!({}));
    let links = data.get("link").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut pages: Vec<serde_json::Value> = Vec::new();
    let mut folders: Vec<serde_json::Value> = Vec::new();
    let mut icons: Vec<serde_json::Value> = Vec::new();
    let mut component_count = 0usize;
    for item in &links {
        let kind = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match kind {
            "pageGroup" => pages.push(serde_json::json!({
                "id": nav_str(item, "id"),
                "name": nav_str(item, "name"),
                "src": nav_str(item, "src"),
                "sort": nav_i64(item, "sort").unwrap_or(0),
            })),
            "iconGroup" => folders.push(serde_json::json!({
                "id": nav_str(item, "id"),
                "name": nav_str(item, "name"),
                "src": nav_str(item, "src"),
                "sort": nav_i64(item, "sort").unwrap_or(0),
                "pageGroup": nav_str(item, "pageGroup"),
                "pid": nav_str(item, "pid"),
            })),
            "icon" => icons.push(serde_json::json!({
                "id": nav_str(item, "id"),
                "name": nav_str(item, "name"),
                "url": nav_str(item, "url"),
                "desc": nav_str(item, "desc"),
                "src": nav_str(item, "src"),
                "sort": nav_i64(item, "sort").unwrap_or(0),
                "pageGroup": nav_str(item, "pageGroup"),
                "pid": nav_str(item, "pid"),
            })),
            "component" => component_count += 1,
            _ => {}
        }
    }
    pages.sort_by(|a, b| {
        nav_i64(a, "sort")
            .cmp(&nav_i64(b, "sort"))
            .then_with(|| nav_str(a, "name").cmp(&nav_str(b, "name")))
    });
    folders.sort_by(|a, b| {
        nav_str(a, "pageGroup")
            .cmp(&nav_str(b, "pageGroup"))
            .then_with(|| nav_i64(a, "sort").cmp(&nav_i64(b, "sort")))
            .then_with(|| nav_str(a, "name").cmp(&nav_str(b, "name")))
    });
    icons.sort_by(|a, b| {
        nav_str(a, "pageGroup")
            .cmp(&nav_str(b, "pageGroup"))
            .then_with(|| nav_str(a, "pid").cmp(&nav_str(b, "pid")))
            .then_with(|| nav_i64(a, "sort").cmp(&nav_i64(b, "sort")))
            .then_with(|| nav_str(a, "name").cmp(&nav_str(b, "name")))
    });
    let meta = std::fs::metadata(nav_data_path()).ok();
    let modified_at = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .map(|t| -> chrono::DateTime<chrono::Utc> { t.into() })
        .map(|t| t.to_rfc3339());
    serde_json::json!({
        "site": {
            "title": nav_str(&site, "title"),
            "description": nav_str(&site, "description"),
        },
        "pages": pages,
        "folders": folders,
        "links": icons,
        "stats": {
            "pages": pages.len(),
            "folders": folders.len(),
            "links": icons.len(),
            "components": component_count,
        },
        "modified_at": modified_at,
    })
}

pub(super) async fn handle_admin_nav_overview(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    if let Err(resp) = nav_require_nav_site(&state, &headers) {
        return resp;
    }
    let _guard = NAV_ADMIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    match nav_load_doc() {
        Ok(doc) => Json(serde_json::json!({
            "success": true,
            "data": nav_overview_payload(&doc),
        }))
        .into_response(),
        Err(msg) => nav_err(&msg),
    }
}

pub(super) async fn handle_admin_nav_site_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    if let Err(resp) = nav_require_nav_site(&state, &headers) {
        return resp;
    }
    let title = body.get("title").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let description = body.get("description").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if title.is_empty() {
        return nav_err("导航站标题不能为空");
    }
    if nav_chars(&title) > 60 {
        return nav_err("导航站标题不能超过 60 个字");
    }
    if nav_chars(&description) > 300 {
        return nav_err("导航站描述不能超过 300 个字");
    }
    let _guard = NAV_ADMIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut doc = match nav_load_doc() {
        Ok(d) => d,
        Err(msg) => return nav_err(&msg),
    };
    let Some(site) = doc
        .get_mut("data")
        .and_then(|d| d.get_mut("site"))
        .and_then(|s| s.as_object_mut())
    else {
        return nav_err("导航数据缺少 site 字段");
    };
    site.insert("title".into(), serde_json::Value::String(title));
    site.insert("description".into(), serde_json::Value::String(description));
    match nav_save_doc(&doc) {
        Ok(()) => {
            let payload = nav_overview_payload(&doc);
            Json(serde_json::json!({"success": true, "data": {"site": payload["site"]}})).into_response()
        }
        Err(msg) => nav_err(&msg),
    }
}

pub(super) async fn handle_admin_nav_page_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    if let Err(resp) = nav_require_nav_site(&state, &headers) {
        return resp;
    }
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let src = body.get("src").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if name.is_empty() {
        return nav_err("页面名称不能为空");
    }
    if nav_chars(&name) > 40 {
        return nav_err("页面名称不能超过 40 个字");
    }
    if nav_chars(&src) > 600 {
        return nav_err("页面图标地址过长");
    }
    if let Err(msg) = nav_reject_unsafe_url(&src, "页面图标") {
        return nav_err(&msg);
    }
    let _guard = NAV_ADMIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut doc = match nav_load_doc() {
        Ok(d) => d,
        Err(msg) => return nav_err(&msg),
    };
    let Some(links) = doc
        .get_mut("data")
        .and_then(|d| d.get_mut("link"))
        .and_then(|l| l.as_array_mut())
    else {
        return nav_err("导航数据缺少 link 列表");
    };
    let saved_id;
    if id.is_empty() {
        let sort = nav_i64(&body, "sort").unwrap_or_else(|| {
            links
                .iter()
                .filter(|x| x.get("type").and_then(|v| v.as_str()) == Some("pageGroup"))
                .filter_map(|x| nav_i64(x, "sort"))
                .max()
                .unwrap_or(-1)
                + 1
        });
        let new_id = nav_unique_id(links);
        let icon = if src.is_empty() { "/navcathi/static/home.svg".to_string() } else { src };
        links.push(serde_json::json!({
            "id": new_id,
            "name": name,
            "type": "pageGroup",
            "src": icon,
            "sort": sort,
        }));
        saved_id = new_id;
    } else {
        let Some(item) = links.iter_mut().find(|x| {
            x.get("type").and_then(|v| v.as_str()) == Some("pageGroup")
                && x.get("id").and_then(|v| v.as_str()) == Some(id.as_str())
        }) else {
            return nav_err("要编辑的导航页面不存在");
        };
        let Some(obj) = item.as_object_mut() else {
            return nav_err("导航页面数据异常");
        };
        obj.insert("name".into(), serde_json::Value::String(name));
        if !src.is_empty() {
            obj.insert("src".into(), serde_json::Value::String(src));
        }
        if let Some(sort) = nav_i64(&body, "sort") {
            obj.insert("sort".into(), serde_json::json!(sort));
        }
        saved_id = id;
    }
    match nav_save_doc(&doc) {
        Ok(()) => Json(serde_json::json!({"success": true, "data": {"id": saved_id}})).into_response(),
        Err(msg) => nav_err(&msg),
    }
}

pub(super) async fn handle_admin_nav_page_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    if let Err(resp) = nav_require_nav_site(&state, &headers) {
        return resp;
    }
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if id.is_empty() {
        return nav_err("缺少页面 ID");
    }
    let _guard = NAV_ADMIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut doc = match nav_load_doc() {
        Ok(d) => d,
        Err(msg) => return nav_err(&msg),
    };
    let Some(links) = doc
        .get_mut("data")
        .and_then(|d| d.get_mut("link"))
        .and_then(|l| l.as_array_mut())
    else {
        return nav_err("导航数据缺少 link 列表");
    };
    let page_exists = links.iter().any(|x| {
        x.get("type").and_then(|v| v.as_str()) == Some("pageGroup")
            && x.get("id").and_then(|v| v.as_str()) == Some(id.as_str())
    });
    if !page_exists {
        return nav_err("要删除的导航页面不存在");
    }
    let before = links.len();
    links.retain(|x| {
        let same_id = x.get("id").and_then(|v| v.as_str()) == Some(id.as_str());
        let in_page = x.get("pageGroup").and_then(|v| v.as_str()) == Some(id.as_str());
        !(same_id || in_page)
    });
    let removed = before.saturating_sub(links.len());
    match nav_save_doc(&doc) {
        Ok(()) => Json(serde_json::json!({"success": true, "data": {"removed": removed}})).into_response(),
        Err(msg) => nav_err(&msg),
    }
}

pub(super) async fn handle_admin_nav_folder_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    if let Err(resp) = nav_require_nav_site(&state, &headers) {
        return resp;
    }
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let page_group = body.get("pageGroup").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let pid = body.get("pid").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let src = body.get("src").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if name.is_empty() {
        return nav_err("文件夹名称不能为空");
    }
    if nav_chars(&name) > 60 {
        return nav_err("文件夹名称不能超过 60 个字");
    }
    if nav_chars(&src) > 600 {
        return nav_err("文件夹图标地址过长");
    }
    if let Err(msg) = nav_reject_unsafe_url(&src, "文件夹图标") {
        return nav_err(&msg);
    }
    if page_group.is_empty() {
        return nav_err("请选择所属页面");
    }
    let _guard = NAV_ADMIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut doc = match nav_load_doc() {
        Ok(d) => d,
        Err(msg) => return nav_err(&msg),
    };
    let Some(links) = doc
        .get_mut("data")
        .and_then(|d| d.get_mut("link"))
        .and_then(|l| l.as_array_mut())
    else {
        return nav_err("导航数据缺少 link 列表");
    };
    if !links.iter().any(|x| {
        x.get("type").and_then(|v| v.as_str()) == Some("pageGroup")
            && x.get("id").and_then(|v| v.as_str()) == Some(page_group.as_str())
    }) {
        return nav_err("所属页面不存在");
    }
    let folders: Vec<serde_json::Value> = links
        .iter()
        .filter(|x| x.get("type").and_then(|v| v.as_str()) == Some("iconGroup"))
        .cloned()
        .collect();
    if !pid.is_empty() {
        let valid_parent = folders.iter().any(|f| {
            f.get("id").and_then(|v| v.as_str()) == Some(pid.as_str())
                && f.get("pageGroup").and_then(|v| v.as_str()) == Some(page_group.as_str())
        });
        if !valid_parent {
            return nav_err("上级文件夹不存在或不在同一页面");
        }
        if !id.is_empty() && (pid == id || nav_folder_chain_has(&folders, &pid, &id)) {
            return nav_err("文件夹不能移动到自己的子文件夹中");
        }
    }
    let saved_id;
    if id.is_empty() {
        let sort = nav_i64(&body, "sort").unwrap_or_else(|| {
            links
                .iter()
                .filter(|x| {
                    x.get("type").and_then(|v| v.as_str()) == Some("iconGroup")
                        && x.get("pageGroup").and_then(|v| v.as_str()) == Some(page_group.as_str())
                })
                .filter_map(|x| nav_i64(x, "sort"))
                .max()
                .unwrap_or(-1)
                + 1
        });
        let new_id = nav_unique_id(links);
        links.push(serde_json::json!({
            "id": new_id,
            "name": name,
            "type": "iconGroup",
            "sort": sort,
            "pageGroup": page_group,
            "pid": pid,
            "src": src,
        }));
        saved_id = new_id;
    } else {
        let Some(idx) = links.iter().position(|x| {
            x.get("type").and_then(|v| v.as_str()) == Some("iconGroup")
                && x.get("id").and_then(|v| v.as_str()) == Some(id.as_str())
        }) else {
            return nav_err("要编辑的文件夹不存在");
        };
        let old_page = links[idx].get("pageGroup").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let moved_page = old_page != page_group;
        {
            let Some(obj) = links[idx].as_object_mut() else {
                return nav_err("文件夹数据异常");
            };
            obj.insert("name".into(), serde_json::Value::String(name));
            obj.insert("pageGroup".into(), serde_json::Value::String(page_group.clone()));
            obj.insert("pid".into(), serde_json::Value::String(pid.clone()));
            obj.insert("src".into(), serde_json::Value::String(src));
            if let Some(sort) = nav_i64(&body, "sort") {
                obj.insert("sort".into(), serde_json::json!(sort));
            }
        }
        if moved_page {
            // 移动页面时，子文件夹与文件夹内书签一起迁移，避免出现跨页面孤儿数据
            let mut moved_ids: Vec<String> = nav_collect_descendants(&folders, &id);
            moved_ids.push(id.clone());
            for item in links.iter_mut() {
                let is_moved = item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| moved_ids.iter().any(|x| x == s))
                    .unwrap_or(false);
                let is_direct_child = item
                    .get("type")
                    .and_then(|v| v.as_str())
                    == Some("icon")
                    && item.get("pid").and_then(|v| v.as_str()) == Some(id.as_str());
                if is_moved || is_direct_child {
                    if let Some(obj) = item.as_object_mut() {
                        obj.insert("pageGroup".into(), serde_json::Value::String(page_group.clone()));
                    }
                }
            }
        }
        saved_id = id;
    }
    match nav_save_doc(&doc) {
        Ok(()) => Json(serde_json::json!({"success": true, "data": {"id": saved_id}})).into_response(),
        Err(msg) => nav_err(&msg),
    }
}

pub(super) async fn handle_admin_nav_folder_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    if let Err(resp) = nav_require_nav_site(&state, &headers) {
        return resp;
    }
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if id.is_empty() {
        return nav_err("缺少文件夹 ID");
    }
    let _guard = NAV_ADMIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut doc = match nav_load_doc() {
        Ok(d) => d,
        Err(msg) => return nav_err(&msg),
    };
    let Some(links) = doc
        .get_mut("data")
        .and_then(|d| d.get_mut("link"))
        .and_then(|l| l.as_array_mut())
    else {
        return nav_err("导航数据缺少 link 列表");
    };
    let Some(idx) = links.iter().position(|x| {
        x.get("type").and_then(|v| v.as_str()) == Some("iconGroup")
            && x.get("id").and_then(|v| v.as_str()) == Some(id.as_str())
    }) else {
        return nav_err("要删除的文件夹不存在");
    };
    let parent_pid = links[idx].get("pid").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut moved = 0usize;
    for (i, item) in links.iter_mut().enumerate() {
        if i == idx {
            continue;
        }
        if item.get("pid").and_then(|v| v.as_str()) == Some(id.as_str()) {
            if let Some(obj) = item.as_object_mut() {
                obj.insert("pid".into(), serde_json::Value::String(parent_pid.clone()));
                moved += 1;
            }
        }
    }
    links.remove(idx);
    match nav_save_doc(&doc) {
        Ok(()) => Json(serde_json::json!({"success": true, "data": {"moved": moved}})).into_response(),
        Err(msg) => nav_err(&msg),
    }
}

pub(super) async fn handle_admin_nav_link_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    if let Err(resp) = nav_require_nav_site(&state, &headers) {
        return resp;
    }
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let url = body.get("url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let desc = body.get("desc").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let src = body.get("src").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let page_group = body.get("pageGroup").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let pid = body.get("pid").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if name.is_empty() {
        return nav_err("书签名称不能为空");
    }
    if nav_chars(&name) > 80 {
        return nav_err("书签名称不能超过 80 个字");
    }
    if url.is_empty() {
        return nav_err("链接地址不能为空");
    }
    if nav_chars(&url) > 1200 {
        return nav_err("链接地址过长");
    }
    if let Err(msg) = nav_reject_unsafe_url(&url, "链接地址") {
        return nav_err(&msg);
    }
    if nav_chars(&desc) > 300 {
        return nav_err("书签描述不能超过 300 个字");
    }
    if nav_chars(&src) > 600 {
        return nav_err("书签图标地址过长");
    }
    if let Err(msg) = nav_reject_unsafe_url(&src, "书签图标") {
        return nav_err(&msg);
    }
    if page_group.is_empty() {
        return nav_err("请选择所属页面");
    }
    let _guard = NAV_ADMIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut doc = match nav_load_doc() {
        Ok(d) => d,
        Err(msg) => return nav_err(&msg),
    };
    let Some(links) = doc
        .get_mut("data")
        .and_then(|d| d.get_mut("link"))
        .and_then(|l| l.as_array_mut())
    else {
        return nav_err("导航数据缺少 link 列表");
    };
    if !links.iter().any(|x| {
        x.get("type").and_then(|v| v.as_str()) == Some("pageGroup")
            && x.get("id").and_then(|v| v.as_str()) == Some(page_group.as_str())
    }) {
        return nav_err("所属页面不存在");
    }
    if !pid.is_empty() {
        let valid_folder = links.iter().any(|x| {
            x.get("type").and_then(|v| v.as_str()) == Some("iconGroup")
                && x.get("id").and_then(|v| v.as_str()) == Some(pid.as_str())
                && x.get("pageGroup").and_then(|v| v.as_str()) == Some(page_group.as_str())
        });
        if !valid_folder {
            return nav_err("所属文件夹不存在或不在所选页面");
        }
    }
    let saved_id;
    if id.is_empty() {
        let sort = nav_i64(&body, "sort").unwrap_or_else(|| {
            links
                .iter()
                .filter(|x| {
                    x.get("type").and_then(|v| v.as_str()) == Some("icon")
                        && x.get("pageGroup").and_then(|v| v.as_str()) == Some(page_group.as_str())
                        && x.get("pid").and_then(|v| v.as_str()).unwrap_or("") == pid.as_str()
                })
                .filter_map(|x| nav_i64(x, "sort"))
                .max()
                .unwrap_or(-1)
                + 1
        });
        let new_id = nav_unique_id(links);
        let mut item = serde_json::json!({
            "id": new_id,
            "name": name,
            "type": "icon",
            "src": src,
            "url": url,
            "sort": sort,
            "pageGroup": page_group,
            "pid": pid,
        });
        if !desc.is_empty() {
            item.as_object_mut().unwrap().insert("desc".into(), serde_json::Value::String(desc));
        }
        links.push(item);
        saved_id = new_id;
    } else {
        let Some(item) = links.iter_mut().find(|x| {
            x.get("type").and_then(|v| v.as_str()) == Some("icon")
                && x.get("id").and_then(|v| v.as_str()) == Some(id.as_str())
        }) else {
            return nav_err("要编辑的书签不存在");
        };
        let Some(obj) = item.as_object_mut() else {
            return nav_err("书签数据异常");
        };
        obj.insert("name".into(), serde_json::Value::String(name));
        obj.insert("url".into(), serde_json::Value::String(url));
        obj.insert("src".into(), serde_json::Value::String(src));
        obj.insert("pageGroup".into(), serde_json::Value::String(page_group));
        obj.insert("pid".into(), serde_json::Value::String(pid));
        if desc.is_empty() {
            obj.remove("desc");
        } else {
            obj.insert("desc".into(), serde_json::Value::String(desc));
        }
        if let Some(sort) = nav_i64(&body, "sort") {
            obj.insert("sort".into(), serde_json::json!(sort));
        }
        saved_id = id;
    }
    match nav_save_doc(&doc) {
        Ok(()) => Json(serde_json::json!({"success": true, "data": {"id": saved_id}})).into_response(),
        Err(msg) => nav_err(&msg),
    }
}

pub(super) async fn handle_admin_nav_link_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Response {
    if let Err(resp) = nav_require_nav_site(&state, &headers) {
        return resp;
    }
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if id.is_empty() {
        return nav_err("缺少书签 ID");
    }
    let _guard = NAV_ADMIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut doc = match nav_load_doc() {
        Ok(d) => d,
        Err(msg) => return nav_err(&msg),
    };
    let Some(links) = doc
        .get_mut("data")
        .and_then(|d| d.get_mut("link"))
        .and_then(|l| l.as_array_mut())
    else {
        return nav_err("导航数据缺少 link 列表");
    };
    let Some(idx) = links.iter().position(|x| {
        x.get("type").and_then(|v| v.as_str()) == Some("icon")
            && x.get("id").and_then(|v| v.as_str()) == Some(id.as_str())
    }) else {
        return nav_err("要删除的书签不存在");
    };
    links.remove(idx);
    match nav_save_doc(&doc) {
        Ok(()) => Json(serde_json::json!({"success": true})).into_response(),
        Err(msg) => nav_err(&msg),
    }
}