// 由 src/server/mod.rs 拆分而来：nav 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;

#[derive(Debug, Clone, Default)]
pub(super) struct NavLinkInfo {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Clone, Default)]
pub(super) struct NavGroupInfo {
    pub name: String,
    pub links: Vec<NavLinkInfo>,
}

/// 读取导航站书签数据并按分组整理（SEO 首屏 / RSS 共用）。
/// 兼容正式数据 `public/navcathi/index/all.json` 与开源示例 `all.example.json`。
pub(super) fn load_nav_groups() -> (Vec<NavGroupInfo>, Option<chrono::DateTime<chrono::Utc>>) {
    let mut file_path = std::path::PathBuf::from("public/navcathi/index/all.json");
    if !file_path.is_file() {
        let example = std::path::PathBuf::from("public/navcathi/all.example.json");
        if example.is_file() {
            file_path = example;
        } else {
            return (Vec::new(), None);
        }
    }
    let modified = std::fs::metadata(&file_path)
        .ok()
        .and_then(|m| m.modified().ok())
        .map(|t| -> chrono::DateTime<chrono::Utc> { t.into() });
    let Ok(content) = std::fs::read_to_string(&file_path) else {
        return (Vec::new(), modified);
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&content) else {
        return (Vec::new(), modified);
    };
    let data = value.get("data").unwrap_or(&value);
    let Some(items) = data.get("link").and_then(|v| v.as_array()) else {
        return (Vec::new(), modified);
    };
    let mut groups: Vec<NavGroupInfo> = Vec::new();
    let mut group_index: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for item in items {
        if item.get("type").and_then(|v| v.as_str()) == Some("pageGroup") {
            let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("未分组")
                .trim()
                .to_string();
            group_index.insert(id, groups.len());
            groups.push(NavGroupInfo {
                name: if name.is_empty() { "未分组".into() } else { name },
                links: Vec::new(),
            });
        }
    }
    for item in items {
        let kind = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if kind == "pageGroup" || kind == "component" {
            continue;
        }
        let url = item.get("url").and_then(|v| v.as_str()).unwrap_or("").trim();
        if url.is_empty() || url.starts_with("/plugins/") {
            continue;
        }
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let link = NavLinkInfo {
            name: if name.is_empty() { url.to_string() } else { name },
            url: url.to_string(),
        };
        let gid = item.get("pageGroup").and_then(|v| v.as_str()).unwrap_or("");
        let idx = group_index.get(gid).copied().or_else(|| {
            group_index.get("__ungrouped").copied().or_else(|| {
                group_index.insert("__ungrouped".into(), groups.len());
                groups.push(NavGroupInfo { name: "未分组".into(), links: Vec::new() });
                Some(groups.len() - 1)
            })
        });
        if let Some(i) = idx {
            groups[i].links.push(link);
        }
    }
    groups.retain(|g| !g.links.is_empty());
    (groups, modified)
}



// ============================================================================
// Static file handlers
// ============================================================================

pub(super) async fn handle_navcathi_static(
    State(state): State<AppState>,
    Path(path): Path<String>,
) -> impl IntoResponse {
    let default_dir = std::path::PathBuf::from(".");
    let public_dir = state.config.build.public_dir.parent()
        .unwrap_or(&default_dir);
    let base = public_dir.join("public").join("navcathi");
    let file_path = match crate::fs_util::safe_join(&base, &path) {
        Some(p) => p,
        None => return StatusCode::FORBIDDEN.into_response(),
    };

    if let Ok(content) = tokio::fs::read(&file_path).await {
        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
        Response::builder()
            .header(header::CONTENT_TYPE, mime.as_ref())
            // 防止导航页前端资源被浏览器长期缓存：每次都重新拉取最新文件，
            // 杜绝"改完 dist 后用户仍跑旧 JS / 旧 localStorage"导致的重置无效类问题。
            .header(header::CACHE_CONTROL, "no-store, must-revalidate")
            .body(Body::from(content))
            .unwrap()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}



pub(super) async fn handle_navcathi_favicon(State(state): State<AppState>) -> impl IntoResponse {
    let default_dir = std::path::PathBuf::from(".");
    let public_dir = state.config.build.public_dir.parent()
        .unwrap_or(&default_dir);
    let file_path = public_dir.join("public").join("navcathi").join("favicon.png");

    if let Ok(content) = tokio::fs::read(&file_path).await {
        Response::builder()
            .header(header::CONTENT_TYPE, "image/png")
            .body(Body::from(content))
            .unwrap()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}



// Navigation data endpoint - serves the nav page data
pub(super) async fn handle_index_all(State(_state): State<AppState>) -> impl IntoResponse {
    // Read navcathi/index/all.json
    let mut file_path = std::path::PathBuf::from("public/navcathi/index/all.json");
    // 开源仓库不带个人书签数据（index/ 已 gitignore）：全新克隆时回退到随仓库提供的最小示例数据。
    if !file_path.is_file() {
        let example = std::path::PathBuf::from("public/navcathi/all.example.json");
        if example.is_file() {
            file_path = example;
        }
    }
    const CACHE_HEADER: &str = "public, max-age=60, stale-while-revalidate=120";

    // 文件未变化时直接复用上次修补好的字节，省掉一次 271KB 的解析 + 序列化。
    let stamp = tokio::fs::metadata(&file_path)
        .await
        .ok()
        .and_then(|m| m.modified().ok().zip(Some(m.len())));
    if let Some((mtime, len)) = stamp {
        if let Some(bytes) = INDEX_ALL_CACHE
            .lock()
            .ok()
            .and_then(|c| match c.as_ref() {
                Some((m, l, bytes)) if *m == mtime && *l == len => Some(bytes.clone()),
                _ => None,
            })
        {
            return Response::builder()
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::CACHE_CONTROL, CACHE_HEADER)
                .body(Body::from(bytes))
                .unwrap();
        }
    }

    if let Ok(content) = tokio::fs::read_to_string(&file_path).await {
        // Try to parse and return as JSON
        if let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&content) {
            // Patch the data to fix URLs
            if let Some(data) = value.get_mut("data") {
                if let Some(link) = data.get_mut("link").and_then(|v| v.as_array_mut()) {
                    for item in link.iter_mut() {
                        if let Some(src) = item.get("src").and_then(|v| v.as_str()) {
                            let new_src = if src.starts_with("/static/") {
                                src.replacen("/static/", "/navcathi/", 1)
                            } else if src.starts_with("/images/") {
                                src.replacen("/images/", "/navcathi/", 1)
                            } else {
                                src.to_string()
                            };
                            if let Some(obj) = item.as_object_mut() {
                                obj.insert("src".to_string(), serde_json::Value::String(new_src));
                            }
                        }
                    }
                }
            }
            // ★ 2026-10-05：`/index/all` 是导航站首屏**唯一**的数据依赖
            //   （271KB JSON）。此前既无任何 HTTP 缓存头，也无进程内缓存，
            //   每次访问都要 read_to_string 271KB + serde_json 解析一遍，
            //   重复访问/刷新完全浪费。加 short缓存头让浏览器回访走本地缓存。
            // ★ 2026-11-08：max-age 从 300 降到 60。用户反馈「后台删了站、页面
            //   还显示旧的」，数据本身已更新，但 5 分钟浏览器缓存会让改动看起来
            //   没生效。60 秒既保留回访收益，又让运营改动近乎即时可见。
            Response::builder()
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::CACHE_CONTROL, CACHE_HEADER)
                .body(Body::from({
                    let bytes = serde_json::to_vec(&value).unwrap_or_default();
                    if let Some((mtime, len)) = stamp {
                        if let Ok(mut c) = INDEX_ALL_CACHE.lock() {
                            *c = Some((mtime, len, bytes.clone()));
                        }
                    }
                    bytes
                }))
                .unwrap()
        } else {
            // Return raw content if not valid JSON
            Response::builder()
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(content))
                .unwrap()
        }
    } else {
        // Return empty data if file not found
        Json(serde_json::json!({
            "code": 1,
            "data": {
                "link": [],
                "tabbar": [],
                "site": {},
                "config": {}
            }
        })).into_response()
    }
}



pub(super) async fn handle_hot_search() -> impl IntoResponse {
    let client = outbound_client()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .unwrap_or_default();
    
    // Use topurl.cn news API (reliable, returns Chinese news)
    if let Ok(resp) = client
        .get("https://news.topurl.cn/api?count=10")
        .header("User-Agent", "Mozilla/5.0")
        .send()
        .await
    {
        if let Ok(json) = resp.json::<serde_json::Value>().await {
            if let Some(data) = json["data"]["newsList"].as_array() {
                let items: Vec<serde_json::Value> = data.iter().take(10).filter_map(|item| {
                    let title = item["title"].as_str()?.to_string();
                    let hot = item.get("score").and_then(|h| h.as_i64()).unwrap_or(0).to_string();
                    Some(serde_json::json!({"title": title, "hot": hot}))
                }).collect();
                if !items.is_empty() {
                    return Json(serde_json::json!({"success": true, "data": items}));
                }
            }
        }
    }
    
    Json(serde_json::json!({"success": false, "data": []}))
}



pub(super) async fn handle_weather() -> impl IntoResponse {
    Json(serde_json::json!({"success": true, "data": {"temperature": 25, "condition": "sunny"}}))
}



/// 请求体：待检测的 URL 列表
#[derive(serde::Deserialize)]
pub(super) struct CheckLinksReq {
    urls: Vec<String>,
}



/// 批量检测导航站点连通性（2026-09-08 新增）
///
/// 前端把所有站点 URL POST 过来，服务端并发探测后返回每条结果，供用户
/// 对"打不开的站点"逐个选择「忽略」或「删除」。
///
/// 为什么放服务端：浏览器直连受 CORS / 混合内容 / 证书策略限制，绝大多数站点
/// 在页面里 fetch 都会失败，测出来的结果全是假的。
///
/// 判定策略：
///   1) 先 HEAD（省流量、快）；
///   2) HEAD 返回 403/405/501/400 —— 大量站点禁止 HEAD 或用 WAF 拦无 UA 的 HEAD，
///      降级用 GET 再试一次，避免误报；
///   3) 仍然非 2xx/3xx 或超时/连接失败 → 判定不可达。
/// DNS 解析失败、TLS 握手失败、超时都归到 error 字段。
pub(super) async fn handle_nav_check_links(Json(req): Json<CheckLinksReq>) -> impl IntoResponse {
    const MAX_URLS: usize = 3000;
    const TIMEOUT: std::time::Duration = std::time::Duration::from_secs(6);
    const CONCURRENCY: usize = 24;

    let urls: Vec<String> = req
        .urls
        .into_iter()
        .map(|u| u.trim().to_string())
        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
        .take(MAX_URLS)
        .collect();

    let client = match outbound_client()
        .timeout(TIMEOUT)
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0 Safari/537.36")
        .build()
    {
        Ok(c) => c,
        Err(_) => return Json(serde_json::json!({"code": 0, "msg": "http client init failed"})),
    };

    let mut results: Vec<(String, bool, u16, String)> = Vec::with_capacity(urls.len());
    // 分批并发：一批 CONCURRENCY 个，跑完再下一批，避免一次建上千连接把自己打挂
    for chunk in urls.chunks(CONCURRENCY) {
        let mut set = tokio::task::JoinSet::new();
        for url in chunk {
            let client = client.clone();
            let url = url.clone();
            set.spawn(async move {
                // SSRF 防护：内网/非 http(s) 一律拒绝，不参与探测。
                // 但要区分两种情况，否则都报 "blocked"，用户分不清是
                // 「域名已经废了（该删）」还是「内网地址（只是外网访问不到，该忽略）」。
                if !crate::ssrf::allow_proxy_url(&url).await {
                    let reason = match host_from_url(&url) {
                        Some(h) => match tokio::net::lookup_host((h.as_str(), 0)).await {
                            Ok(_) => "内网/保留地址，外网不可达".to_string(),
                            Err(_) => "DNS 解析失败（域名可能已失效）".to_string(),
                        },
                        None => "URL 无效".to_string(),
                    };
                    return (url, false, 0u16, reason);
                }
                match client.head(&url).send().await {
                    Ok(r) => {
                        let st = r.status().as_u16();
                        if r.status().is_success() {
                            return (url, true, st, String::new());
                        }
                        // 405/403/501/400：站点不接受 HEAD，降级 GET 复核，避免误报
                        if matches!(st, 400 | 403 | 405 | 501) {
                            match client.get(&url).send().await {
                                Ok(r2) => {
                                    let s2 = r2.status().as_u16();
                                    return (url, r2.status().is_success(), s2, String::new());
                                }
                                Err(e) => return (url, false, 0, abbreviate_err(&e)),
                            }
                        }
                        (url, false, st, String::new())
                    }
                    Err(e) => (url, false, 0, abbreviate_err(&e)),
                }
            });
        }
        while let Some(res) = set.join_next().await {
            if let Ok(t) = res {
                results.push(t);
            }
        }
    }

    let data: Vec<serde_json::Value> = results
        .into_iter()
        .map(|(url, ok, status, error)| {
            serde_json::json!({"url": url, "ok": ok, "status": status, "error": error})
        })
        .collect();

    Json(serde_json::json!({"code": 1, "data": data}))
}



/// 从 URL 里取出主机名（去掉 scheme / 路径 / 端口），用于单独做 DNS 诊断
pub(super) fn host_from_url(url: &str) -> Option<String> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = &rest[..end];
    let host = host.split_once('@').map(|(_, h)| h).unwrap_or(host); // 去掉 userinfo
    let host = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host); // 去掉端口
    if host.is_empty() { None } else { Some(host.to_string()) }
}



/// reqwest 的错误串是英文长串（含完整 URL、证书链），翻成中文短句给前端展示
pub(super) fn abbreviate_err(e: &reqwest::Error) -> String {
    let s = e.to_string();
    if e.is_timeout() {
        "连接超时".to_string()
    } else if e.is_connect() {
        "无法建立连接".to_string()
    } else if s.contains("certificate") || s.contains("SSL") || s.contains("TLS") {
        "证书/SSL 错误".to_string()
    } else if s.contains("dns") || s.contains("DNS") || s.contains("lookup") {
        "DNS 解析失败（域名可能已失效）".to_string()
    } else if s.chars().count() > 60 {
        s.chars().take(60).collect()
    } else {
        s
    }
}

