// 由 src/server/mod.rs 拆分而来：spa 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;


// ============================================================================
// Helper functions
// ============================================================================

/// 引擎项目根目录（由 `build.public_dir` 的父目录推导；通常就是当前工作目录）。
pub(super) fn project_root(state: &AppState) -> std::path::PathBuf {
    let parent = state.config.build.public_dir.parent();
    parent
        .unwrap_or_else(|| std::path::Path::new("."))
        .to_path_buf()
}

/// 模板自带的独立静态站点目录：`templates/<template>/site/`（含 index.html）。
/// 模板站点是通用简单模板；个人定制站点通过显式 `spa_dir` 指向自己的前端构建。
pub(super) fn template_site_dir(state: &AppState, site: &SiteEntry) -> Option<std::path::PathBuf> {
    let name = site.template.trim().to_ascii_lowercase();
    if !crate::server::setup::validate_setup_template_name(&name) {
        return None;
    }
    let dir = project_root(state).join("templates").join(&name).join("site");
    if dir.join("index.html").is_file() {
        Some(dir)
    } else {
        None
    }
}

/// 站点 SPA 构建目录：优先站点专属 `spa_dir`，其次模板自带静态站点
/// `templates/<template>/site`，最后回退全局 `frontend/dist`。
pub(super) fn spa_dist_dir(state: &AppState, site: &SiteEntry) -> std::path::PathBuf {
    match &site.spa_dir {
        Some(d) => d.clone(),
        None => template_site_dir(state, site)
            .unwrap_or_else(|| global_spa_dist_dir(state)),
    }
}

/// 全局默认的 `frontend/dist` 目录（供站点专属构建目录缺失时回退共享资源）。
pub(super) fn global_spa_dist_dir(state: &AppState) -> std::path::PathBuf {
    project_root(state).join("frontend").join("dist")
}

/// 当前站点可用的静态资源目录列表（按优先级）：
/// 显式 `spa_dir/assets` 或模板自带 `templates/<name>/site/assets`，再回退全局前端资源。
fn asset_dirs(state: &AppState, site: &SiteEntry) -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    if site.spa_dir.is_some() {
        dirs.push(spa_dist_dir(state, site).join("assets"));
    } else if let Some(d) = template_site_dir(state, site) {
        dirs.push(d.join("assets"));
    }
    dirs.push(global_spa_dist_dir(state).join("assets"));
    dirs
}

/// 按扩展名给出静态资源 Content-Type（站点专属 / 全局 SPA 构建产物共用）。
pub(super) fn guess_asset_mime(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "html" | "htm" => "text/html; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

/// `/assets/{*path}`：按当前站点解析 SPA 构建产物。
/// 站点配置了 `spa_dir` 时优先读该目录的 `assets/`，未命中再回退全局 `frontend/dist/assets`；
/// 路径经 `safe_join` 规范化，杜绝 `..` 穿越。
pub(super) async fn handle_spa_asset(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(path): Path<String>,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let site = state.resolve_site(&host);
    for dir in asset_dirs(&state, site) {
        if let Some(file) = crate::fs_util::safe_join(&dir, &path) {
            if file.is_file() {
                if let Ok(bytes) = tokio::fs::read(&file).await {
                    let mime = guess_asset_mime(&path);
                    let mut resp = Response::new(Body::from(bytes));
                    resp.headers_mut().insert(
                        header::CONTENT_TYPE,
                        HeaderValue::from_static(mime),
                    );
                    return resp;
                }
            }
        }
    }
    StatusCode::NOT_FOUND.into_response()
}

async fn serve_spa_index(
    state: &AppState,
    site: &SiteEntry,
    frontend_dist: &std::path::Path,
    path: &str,
    headers: &HeaderMap,
) -> axum::response::Response {
    let Ok(raw_html) = tokio::fs::read_to_string(frontend_dist.join("index.html")).await else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error").into_response();
    };
    // 先注入站点标题与站点信息（模板名等），使前端不再硬编码任何域名。
    let mut html = inject_site_title(&raw_html, &seo::html_escape(&site.title));
    html = inject_site_boot(&html);

    let host = host_of(headers);
    let origin = seo::origin_for(site, headers);
    let is_forum = site.template.eq_ignore_ascii_case("forum");
    let is_blog = site.template.eq_ignore_ascii_case("blog");
    let is_nav = site.template.eq_ignore_ascii_case("nav");
    let is_admin = path == "/admin" || path.starts_with("/admin/");
    let private = is_admin || seo::is_private_path(path);
    let site_desc = if site.description.trim().is_empty() {
        if is_forum {
            format!("{} 社区站点，发现话题、分享经验、认识同好。", site.title)
        } else if is_blog {
            format!("{} · 记录生活、技术与思考。", site.title)
        } else {
            format!("{} · 网址导航与书签收藏。", site.title)
        }
    } else {
        site.description.clone()
    };
    let mut status = StatusCode::OK;
    let mut meta = seo::SeoMeta::new(site.title.clone(), site_desc.clone());
    meta.canonical = Some(seo::canonical_for(&origin, if private { "/" } else { path }));
    if private {
        meta.robots = Some("noindex, nofollow");
        meta.canonical = None;
    }

    let react_not_found = (is_blog || is_nav)
        && !is_admin
        && !seo::is_known_react_route(path);

    if react_not_found {
        status = StatusCode::NOT_FOUND;
        meta.title = format!("页面不存在 · {}", site.title);
        meta.description = "你访问的页面可能已被删除，或者链接有误。".to_string();
        meta.canonical = None;
        meta.robots = Some("noindex, nofollow");
        let ssr = seo::render_react_not_found_ssr(site);
        html = seo::inject_root_html(&html, &ssr);
    } else if !private {
        // 论坛详情页：服务端注入独立元信息 + 话题与楼层首屏正文。
        let detail_id: Option<Option<i64>> = path.strip_prefix("/d/").map(|rest| {
            let trimmed = rest.trim_end_matches('/');
            trimmed
                .split(['-', '_'])
                .next()
                .unwrap_or("")
                .parse::<i64>()
                .ok()
        });
        if is_forum && detail_id.is_some() {
            let id_opt = detail_id.unwrap_or(None);
            let mut found = None;
            if let Some(id) = id_opt {
                match state.forum_store(&host).discussion(id).await {
                    Ok(d) => found = d,
                    Err(e) => tracing::warn!("SEO 首屏读取话题 {id} 失败: {e}"),
                }
            }
            if let Some(detail) = found {
                let d = &detail.discussion;
                let canonical = format!("{origin}/d/{}", d.id);
                let (topic_html, posts_html, summary) = seo::render_topic_ssr(&detail);
                meta.title = format!("{} · {}", d.title, site.title);
                meta.description = seo::meta_description(&summary, &site_desc);
                meta.canonical = Some(canonical.clone());
                meta.og_type = "article";
                meta.jsonld = Some(seo::topic_jsonld(&detail, &canonical));
                // 首屏直接展示详情、隐藏首页壳；前端加载后会接管并重渲染同一容器。
                html = html.replace(
                    "<section id=\"home-view\" aria-live=\"polite\">",
                    "<section id=\"home-view\" aria-live=\"polite\" hidden>",
                );
                html = html.replace(
                    "<section id=\"detail-view\" hidden aria-live=\"polite\">",
                    "<section id=\"detail-view\" aria-live=\"polite\">",
                );
                if let Some(next) = seo::replace_inner(&html, "id=\"topic-card\">", "</article>", &topic_html) {
                    html = next;
                }
                if let Some(next) = seo::replace_inner(&html, "id=\"post-list\">", "</div>", &posts_html) {
                    html = next;
                }
            } else {
                status = StatusCode::NOT_FOUND;
                meta.title = format!("话题不存在 · {}", site.title);
                meta.description = "这个话题可能还没有发布，或者已被删除。".to_string();
                meta.canonical = None;
                meta.robots = Some("noindex, nofollow");
                html = html.replace(
                    "<section id=\"home-view\" aria-live=\"polite\">",
                    "<section id=\"home-view\" aria-live=\"polite\" hidden>",
                );
                html = html.replace(
                    "<section id=\"not-found\" class=\"card not-found\" hidden>",
                    "<section id=\"not-found\" class=\"card not-found\">",
                );
            }
        } else if is_forum && (path == "/" || path.is_empty()) {
            meta.canonical = Some(format!("{origin}/"));
            meta.jsonld = Some(seo::website_jsonld(site, &origin));
            if let Ok((cards, _)) = state
                .forum_store(&host)
                .discussions(None, "latest", None, 1, 20, None, None)
                .await
            {
                let cards_html = seo::render_home_cards(&cards);
                if !cards_html.is_empty() {
                    html = html.replace(
                        "<div class=\"state\">正在加载话题…</div>",
                        &cards_html,
                    );
                }
            }
        } else if is_blog {
            let article_prefix = "/blog/article/";
            if path.starts_with(article_prefix) {
                let slug = path[article_prefix.len()..].trim_end_matches('/');
                let post = if slug.is_empty() || slug.contains('/') {
                    None
                } else {
                    content::load_blog_post(site, slug)
                };
                if let Some(post) = post {
                    let m = &post.meta;
                    let canonical = format!("{origin}/blog/article/{}", m.slug);
                    meta.title = format!("{} · {}", m.title, site.title);
                    meta.description = seo::meta_description(&m.excerpt, &site_desc);
                    meta.canonical = Some(canonical.clone());
                    meta.og_type = "article";
                    meta.jsonld = Some(seo::blog_posting_jsonld(&post, &canonical, site, &origin));
                    let ssr = seo::render_blog_post_ssr(&post, site);
                    html = seo::inject_root_html(&html, &ssr);
                } else {
                    status = StatusCode::NOT_FOUND;
                    meta.title = format!("文章不存在 · {}", site.title);
                    meta.description = "这篇文章可能已被删除，或者链接有误。".to_string();
                    meta.canonical = None;
                    meta.robots = Some("noindex, nofollow");
                    let ssr = format!(
                        "<main class=\"seo-ssr\" style=\"max-width:760px;margin:0 auto;padding:48px 18px;font-family:system-ui,sans-serif\"><h1>文章不存在</h1><p>这篇文章可能已被删除，或者链接有误。</p><p><a href=\"/\">返回首页</a></p></main>"
                    );
                    html = seo::inject_root_html(&html, &ssr);
                }
            } else if path == "/"
                || path == "/blog"
                || path == "/blog/"
                || path == "/blog/articles"
                || path == "/blog/articles/"
            {
                let posts = content::list_blog_posts(site);
                if path == "/" {
                    meta.canonical = Some(format!("{origin}/"));
                    meta.jsonld = Some(seo::website_jsonld(site, &origin));
                } else {
                    meta.title = format!("文章 · {}", site.title);
                    let canon_path = if path.starts_with("/blog/articles") { "/blog/articles" } else { "/blog" };
                    meta.canonical = Some(format!("{origin}{canon_path}"));
                    meta.description = format!("{} 的全部文章与随笔。", site.title);
                }
                let ssr = seo::render_blog_list_ssr(&posts, site);
                html = seo::inject_root_html(&html, &ssr);
            } else if let Some((title, desc)) = seo::static_page_meta(path) {
                meta.title = format!("{title} · {}", site.title);
                meta.description = desc.to_string();
                meta.canonical = Some(seo::canonical_for(&origin, path));
            } else {
                meta.canonical = Some(seo::canonical_for(&origin, path));
            }
        } else if is_nav {
            if path == "/" || path == "/nav" || path == "/nav/" {
                meta.canonical = Some(format!("{origin}/"));
                meta.jsonld = Some(seo::website_jsonld(site, &origin));
                let (groups, _) = nav::load_nav_groups();
                let ssr = seo::render_nav_ssr(&groups, site);
                html = seo::inject_root_html(&html, &ssr);
            } else if let Some((title, desc)) = seo::static_page_meta(path) {
                meta.title = format!("{title} · {}", site.title);
                meta.description = desc.to_string();
                meta.canonical = Some(seo::canonical_for(&origin, path));
            } else {
                meta.canonical = Some(seo::canonical_for(&origin, path));
            }
        } else if let Some((title, desc)) = seo::static_page_meta(path) {
            meta.title = format!("{title} · {}", site.title);
            meta.description = desc.to_string();
            meta.canonical = Some(seo::canonical_for(&origin, path));
        } else if !is_forum {
            meta.canonical = Some(seo::canonical_for(&origin, path));
        }
    }

    html = seo::remove_meta_description(&html);
    let mut tags = seo::render_head_tags(&meta, &site.title);
    if !private && meta.robots.is_none() {
        tags.push_str(&seo::rss_autodiscovery(&origin, &site.title));
    }
    html = seo::inject_head_tags(&html, &tags);
    html = inject_site_title(&html, &seo::html_escape(&meta.title));
    let mut response = Html(html).into_response();
    *response.status_mut() = status;
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache"),
    );
    response
}

pub(super) async fn handle_react_spa(
    state: &AppState,
    host: Option<&str>,
    path: &str,
    headers: &HeaderMap,
) -> axum::response::Response {
    // 解析当前站点（无 host 时回退到首个站点，用于 /admin 等全局页面）。
    let site = match host {
        Some(h) => state.resolve_site(h),
        None => state.sites.first().unwrap(),
    };

    let frontend_dist = spa_dist_dir(state, site);
    serve_spa_index(state, site, &frontend_dist, path, headers).await
}



/// 从请求头取出 Host（不含端口）；缺失时返回空串（resolve_site 会回退默认站点）。
pub(super) fn host_of(headers: &HeaderMap) -> String {
    headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string()
}



/// 当前站点 boot JSON（`window.__SITE__` 的数据体）。
/// 前端据 `template` 决定落地页、据 `title` / `description` / `author` 渲染站点品牌，
/// 不再通过域名或硬编码判断站点类型。
pub(super) fn site_boot_json(site: &SiteEntry) -> String {
    let boot = serde_json::json!({
        "id": site.id,
        "title": site.title,
        "description": site.description,
        "domain": site.domain,
        "url": site.url,
        "author": site.author,
        "language": site.language,
        "template": site.template,
        "default": site.default,
    });
    // 防止 JSON 中出现 `</script>` 之类的结束标签序列
    boot.to_string().replace("</", "<\\/")
}

/// `GET /site-boot.js`：以同源外链脚本下发当前站点的 `window.__SITE__`。
/// 之前把 boot 内联写在 index.html 里，会被 CSP `script-src 'self'` 拦截，
/// 导致站点标题/模板配置全部失效；改为外链脚本后保持 CSP 严格策略且配置生效。
pub(super) async fn handle_site_boot_js(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let host = host_of(&headers);
    let site = state.resolve_site(&host);
    let boot = site_boot_json(site);
    let title_sync = client_title_sync_js(site);
    let js = format!("window.__SITE__={};\n{}", boot, title_sync);
    let mut resp = Response::new(Body::from(js));
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/javascript; charset=utf-8"),
    );
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache"),
    );
    resp
}

/// 前端路由切换后同步 `document.title`（挂在同源 /site-boot.js 里，兼容 CSP）。
/// 仅处理博客/导航的 React 前端；论坛模板自己维护标题。
pub(super) fn client_title_sync_js(site: &SiteEntry) -> String {
    let title_json = serde_json::to_string(&site.title).unwrap_or_else(|_| "\"\"".to_string());
    format!(
        r#"(function(){{
  var site=window.__SITE__||{{}};
  var tpl=String(site.template||'').toLowerCase();
  if(tpl==='forum'||!tpl) return;
  var SITE_TITLE={title_json};
  var MAP={{'/blog/articles':'文章','/blog/tags':'标签','/blog/about':'关于','/blog/gallery':'相册','/blog/diary':'日记','/blog/movies':'影视','/blog/games':'游戏','/blog/projects':'项目','/blog/links':'友链','/blog/products':'好物','/blog/search':'搜索','/blog':'文章'}};
  function clean(p){{ p=String(p||'/'); if(p.length>1) p=p.replace(/\/+$/,''); return p||'/'; }}
  function desired(){{
    var p=clean(location.pathname);
    if(p==='/'||p==='/camp'||p==='/galaxy'||p==='/nav') return SITE_TITLE;
    if(MAP[p]) return MAP[p]+' · '+SITE_TITLE;
    if(p.indexOf('/blog/article/')===0){{
      var h=document.querySelector('#root h1,article h1');
      var t=h&&h.textContent?h.textContent.trim():'';
      if(t && t.length<=120) return t+' · '+SITE_TITLE;
      return null;
    }}
    if(p.indexOf('/blog/tags/')===0) return '标签 · '+SITE_TITLE;
    if(p==='/login') return '登录 · '+SITE_TITLE;
    if(p==='/register') return '注册 · '+SITE_TITLE;
    if(p==='/admin'||p.indexOf('/admin/')===0) return '管理后台 · '+SITE_TITLE;
    return null;
  }}
  var timer=null;
  function sync(){{
    if(timer) clearTimeout(timer);
    timer=setTimeout(function(){{
      try{{ var d=desired(); if(d && document.title!==d) document.title=d; }}catch(e){{}}
    }},80);
  }}
  try{{
    var _ps=history.pushState, _rs=history.replaceState;
    if(!_ps.__seoSync){{
      history.pushState=function(){{ var r=_ps.apply(this,arguments); sync(); return r; }};
      history.pushState.__seoSync=true;
    }}
    if(!_rs.__seoSync){{
      history.replaceState=function(){{ var r=_rs.apply(this,arguments); sync(); return r; }};
      history.replaceState.__seoSync=true;
    }}
    window.addEventListener('popstate',sync);
    function init(){{
      sync();
      try{{ new MutationObserver(sync).observe(document.body,{{childList:true,subtree:true}}); }}catch(e){{}}
    }}
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init);
    else init();
  }}catch(e){{}}
}})();"#,
        title_json = title_json
    )
}

/// 在 HTML 的 `</head>` 之前插入同源启动脚本引用；真正的站点数据由 `/site-boot.js` 下发。
pub(super) fn inject_site_boot(html: &str) -> String {
    let script = "<script src=\"/site-boot.js\"></script>";
    if let Some(pos) = html.find("</head>") {
        let mut s = String::with_capacity(html.len() + script.len());
        s.push_str(&html[..pos]);
        s.push_str(script);
        s.push_str(&html[pos..]);
        return s;
    }
    html.to_string()
}



/// 将 HTML 中首个 `<title>…</title>` 替换为给定站点标题（用于多站点品牌区分）。
pub(super) fn inject_site_title(html: &str, title: &str) -> String {
    if let Some(start) = html.find("<title>") {
        if let Some(rel_end) = html[start..].find("</title>") {
            let end = start + rel_end + "</title>".len();
            let mut s = String::with_capacity(html.len());
            s.push_str(&html[..start]);
            s.push_str(&format!("<title>{}</title>", title));
            s.push_str(&html[end..]);
            return s;
        }
    }
    html.to_string()
}



pub(super) async fn handle_frontend_spa_or_404(
    State(state): State<AppState>,
    request: axum::http::Request<axum::body::Body>,
) -> impl IntoResponse {
    let path = request.uri().path();

    if path.starts_with("/api/") {
        // 未注册的 API 必须返回 JSON 404，绝不返回 SPA HTML / 初始化页。
        return (
            StatusCode::NOT_FOUND,
            [("content-type", "application/json; charset=utf-8")],
            serde_json::json!({
                "success": false,
                "code": 404,
                "error": "API not found",
                "path": path,
            })
            .to_string(),
        )
            .into_response();
    }

    // 后台入口与登录页始终走全局管理前端，不落到模板站点首页。
    // `/admin` 由上面的 nest 处理；这里兜住带尾斜杠的 `/admin/` 以及旧的 `/login/` 入口。
    if path == "/admin/" || path == "/login" || path == "/login/" {
        return handle_admin_spa(State(state), request.headers().clone())
            .await
            .into_response();
    }

    // 首次部署：所有页面入口都先进入初始化向导，不展示任何模板页面。
    if !state.config.setup_completed {
        return handle_setup_page(State(state)).await.into_response();
    }

    if path == "/articles" || path == "/articles/" {
        // Redirect /articles to /blog/articles
        Response::builder()
            .status(302)
            .header("Location", "/blog/articles")
            .body(Body::empty())
            .unwrap()
    } else if path.starts_with("/articles/") {
        // Redirect /articles/slug to /blog/article/slug
        let slug = &path["/articles/".len()..];
        let location = format!("/blog/article/{}", slug);
        Response::builder()
            .status(302)
            .header("Location", location)
            .body(Body::empty())
            .unwrap()
    } else if path.starts_with("/api/") {
        // 已在上方统一拦截，这里不会到达。
        StatusCode::NOT_FOUND.into_response()
    } else {
        let host = request
            .headers()
            .get(header::HOST)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        handle_react_spa(&state, Some(host), path, request.headers()).await.into_response()
    }
}



pub(super) async fn handle_admin_spa(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    // 首次部署未初始化时后台入口也走初始化向导
    if !state.config.setup_completed {
        return handle_setup_page(State(state)).await;
    }
    // /admin 始终使用全局管理前端（frontend/dist），不受站点模板影响。
    // 仍按当前 Host 解析站点以注入对应站点信息。
    let site = state.resolve_site(&host_of(&headers));
    let dist = global_spa_dist_dir(&state);
    serve_spa_index(&state, site, &dist, "/admin", &headers).await
}

