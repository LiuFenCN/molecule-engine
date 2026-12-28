//! 搜索引擎可见性辅助：robots.txt、sitemap.xml、服务端 head 元信息与首屏内容。
//!
//! 模板站是 SPA 壳，搜索引擎/AI 爬虫在首屏 HTML 里通常看不到正文。
//! 这里把“每页独立的 title/description/canonical/OG/JSON-LD”和论坛话题首屏正文
//! 直接写进服务端返回的 HTML；前端脚本加载后仍按原逻辑接管交互，二者互不冲突。

use axum::body::Body;
use axum::extract::State;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use crate::config::SiteEntry;
use crate::forum::{DiscussionCard, DiscussionDetail};
use super::AppState;

#[derive(Debug, Clone)]
pub(super) struct SeoMeta {
    pub title: String,
    pub description: String,
    pub canonical: Option<String>,
    pub robots: Option<&'static str>,
    pub og_type: &'static str,
    pub jsonld: Option<String>,
}

impl SeoMeta {
    pub(super) fn new(title: impl Into<String>, description: impl Into<String>) -> Self {
        Self {
            title: title.into(),
            description: description.into(),
            canonical: None,
            robots: None,
            og_type: "website",
            jsonld: None,
        }
    }
}

/// 站点的绝对根地址。优先使用配置里的 `site.url`；否则按请求 Host + 协议推导。
pub(super) fn origin_for(site: &SiteEntry, headers: &HeaderMap) -> String {
    let configured = site.url.trim().trim_end_matches('/');
    if !configured.is_empty() {
        return configured.to_string();
    }
    let host = headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .or_else(|| {
            let d = site.domain.trim();
            (!d.is_empty()).then_some(d)
        })
        .unwrap_or("localhost");
    let proto = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|v| *v == "http" || *v == "https")
        .unwrap_or_else(|| {
            if host.starts_with("localhost") || host.starts_with("127.0.0.1") || host.starts_with("[::1]") {
                "http"
            } else {
                "https"
            }
        });
    format!("{proto}://{host}")
}

pub(super) fn html_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 16);
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

pub(super) fn xml_escape(s: &str) -> String {
    html_escape(s)
}

/// 将富文本 HTML 变成连续的纯文本（用于 description 与首屏 SSR 正文）。
pub(super) fn strip_html_text(input: &str) -> String {
    static TAG_RE: once_cell::sync::Lazy<regex::Regex> =
        once_cell::sync::Lazy::new(|| regex::Regex::new(r"(?s)<[^>]*>").unwrap());
    let no_tags = TAG_RE.replace_all(input, " ");
    let decoded = no_tags
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&amp;", "&");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(super) fn truncate_chars(s: &str, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    let mut out = String::new();
    for (idx, ch) in s.chars().enumerate() {
        if idx >= max {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

pub(super) fn meta_description(input: &str, fallback: &str) -> String {
    let cleaned = strip_html_text(input);
    let base = if cleaned.is_empty() { fallback.trim() } else { cleaned.as_str() };
    truncate_chars(base, 160)
}

/// 把额外 head 标签插到 `</head>` 之前；若尚无 `</head>` 则原样返回。
pub(super) fn inject_head_tags(html: &str, tags: &str) -> String {
    if tags.is_empty() {
        return html.to_string();
    }
    if let Some(pos) = html.find("</head>") {
        let mut s = String::with_capacity(html.len() + tags.len() + 1);
        s.push_str(&html[..pos]);
        s.push_str(tags);
        if !tags.ends_with('\n') {
            s.push('\n');
        }
        s.push_str(&html[pos..]);
        return s;
    }
    html.to_string()
}

/// 生成 description / canonical / Open Graph / Twitter / JSON-LD / robots 等 head 标签。
pub(super) fn render_head_tags(meta: &SeoMeta, site_name: &str) -> String {
    let mut s = String::new();
    let desc = html_escape(&meta.description);
    let title = html_escape(&meta.title);
    let site = html_escape(site_name);
    s.push_str(&format!("  <meta name=\"description\" content=\"{desc}\" />\n"));
    if let Some(robots) = meta.robots {
        s.push_str(&format!("  <meta name=\"robots\" content=\"{robots}\" />\n"));
    }
    if let Some(canonical) = &meta.canonical {
        let c = html_escape(canonical);
        s.push_str(&format!("  <link rel=\"canonical\" href=\"{c}\" />\n"));
        s.push_str(&format!("  <meta property=\"og:url\" content=\"{c}\" />\n"));
    }
    s.push_str(&format!("  <meta property=\"og:type\" content=\"{}\" />\n", meta.og_type));
    s.push_str(&format!("  <meta property=\"og:site_name\" content=\"{site}\" />\n"));
    s.push_str(&format!("  <meta property=\"og:title\" content=\"{title}\" />\n"));
    s.push_str(&format!("  <meta property=\"og:description\" content=\"{desc}\" />\n"));
    s.push_str("  <meta name=\"twitter:card\" content=\"summary\" />\n");
    s.push_str(&format!("  <meta name=\"twitter:title\" content=\"{title}\" />\n"));
    s.push_str(&format!("  <meta name=\"twitter:description\" content=\"{desc}\" />\n"));
    if let Some(jsonld) = &meta.jsonld {
        // </script> 注入保护：JSON 字符串中的 `</` 全部转义。
        let safe = jsonld.replace("</", "<\\/");
        s.push_str(&format!("  <script type=\"application/ld+json\">{safe}</script>\n"));
    }
    s
}

/// 常见内容页/功能页的静态标题与摘要。
pub(super) fn static_page_meta(path: &str) -> Option<(&'static str, &'static str)> {
    match path.trim_end_matches('/') {
        "/learn" => Some(("学习中心", "论坛教程与使用指南，帮助新同好快速上手社区。")),
        "/reviews" => Some(("评价中心", "浏览社区成员发布的评价与体验分享。")),
        "/shop" => Some(("猫猫币商城", "使用猫猫币兑换社区装扮与周边。")),
        _ => None,
    }
}

pub(super) fn is_private_path(path: &str) -> bool {
    let p = path.trim_end_matches('/');
    p == "/admin"
        || p == "/login"
        || p == "/setup"
        || p == "/quests"
        || p == "/dress"
        || p == "/favorites"
        || p == "/orders"
        || p.starts_with("/admin/")
}

pub(super) fn format_epoch(ts: i64) -> Option<String> {
    if ts <= 0 {
        return None;
    }
    let secs = if ts > 10_000_000_000 { ts / 1000 } else { ts };
    chrono::DateTime::from_timestamp(secs, 0)
        .map(|dt| dt.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
}

/// 论坛首页首屏话题列表 HTML（在 SPA 启动前即可被爬虫读取，启动后会被前端重渲染覆盖）。
pub(super) fn render_home_cards(cards: &[DiscussionCard]) -> String {
    let mut out = String::new();
    for d in cards {
        let title = html_escape(if d.title.trim().is_empty() { "未命名话题" } else { &d.title });
        let excerpt = clean_excerpt(&d.excerpt, 140);
        let author = d
            .user
            .display_name
            .trim()
            .to_string();
        let author = if author.is_empty() { d.user.username.clone() } else { author };
        out.push_str("<article class=\"card feed-card\">");
        out.push_str(&format!(
            "<a class=\"feed-title\" href=\"/d/{}\">{}</a>",
            d.id, title
        ));
        if !excerpt.is_empty() {
            out.push_str(&format!("<p class=\"feed-excerpt\">{}</p>", html_escape(&excerpt)));
        }
        out.push_str("<div class=\"feed-footer\">");
        if !author.is_empty() {
            out.push_str(&format!("<span class=\"metric\">{}</span>", html_escape(&author)));
        }
        out.push_str(&format!(
            "<span class=\"metric\">{} 回复 · {} 浏览</span>",
            d.comment_count, d.views
        ));
        out.push_str("</div></article>\n");
    }
    out
}

fn clean_excerpt(excerpt: &str, max: usize) -> String {
    let t = strip_html_text(excerpt);
    if t.is_empty() {
        return String::new();
    }
    truncate_chars(&t, max)
}

/// 话题详情首屏：返回 (topic-card 内部 HTML, post-list 内部 HTML, description 纯文本)。
pub(super) fn render_topic_ssr(detail: &DiscussionDetail) -> (String, String, String) {
    let d = &detail.discussion;
    let title = html_escape(if d.title.trim().is_empty() { "未命名话题" } else { &d.title });
    let author_name = {
        let n = d.user.display_name.trim();
        if n.is_empty() { d.user.username.trim() } else { n }
    };
    let author = html_escape(if author_name.is_empty() { "匿名同好" } else { author_name });
    let mut topic = String::new();
    topic.push_str("<div class=\"topic-chips\">");
    if d.is_sticky {
        topic.push_str("<span class=\"badge badge-pin\">置顶</span>");
    }
    if d.is_locked {
        topic.push_str("<span class=\"badge badge-lock\">已锁定</span>");
    }
    for t in d.tags.iter().take(4) {
        topic.push_str(&format!("<span class=\"tag-chip\">{}</span>", html_escape(&t.name)));
    }
    topic.push_str("</div>");
    topic.push_str(&format!("<h1>{title}</h1>"));
    topic.push_str("<div class=\"topic-meta\">");
    topic.push_str(&format!("<span class=\"author\">{author}</span>"));
    if !d.created_at.trim().is_empty() {
        topic.push_str(&format!("<span>{}</span>", html_escape(&d.created_at)));
    }
    topic.push_str(&format!(
        "<span>{} 回复</span><span>{} 浏览</span>",
        d.comment_count, d.views
    ));
    topic.push_str("</div>");
    let excerpt_plain = clean_excerpt(&d.excerpt, 220);
    if !excerpt_plain.is_empty() {
        topic.push_str(&format!("<p class=\"topic-excerpt\">{}</p>", html_escape(&excerpt_plain)));
    }

    let mut posts = String::new();
    let mut first_text = String::new();
    for p in detail.posts.iter().take(10) {
        let text = strip_html_text(&p.content_html);
        if p.is_first && first_text.is_empty() {
            first_text = text.clone();
        }
        let display = truncate_chars(&text, if p.is_first { 6000 } else { 1200 });
        if display.is_empty() {
            continue;
        }
        let pname = {
            let n = p.user.display_name.trim();
            if n.is_empty() { p.user.username.trim() } else { n }
        };
        let pname = html_escape(if pname.is_empty() { "匿名同好" } else { pname });
        posts.push_str("<article class=\"card post-card");
        if p.is_first {
            posts.push_str(" post-first");
        }
        posts.push_str("\">");
        posts.push_str(&format!(
            "<div class=\"post-head\"><div class=\"post-author\"><strong>{}</strong></div><span class=\"floor-badge\">#{}{}</span></div>",
            pname,
            p.number,
            if p.is_first { " · 楼主" } else { "" }
        ));
        posts.push_str(&format!("<div class=\"post-body\"><p>{}</p></div></article>\n", html_escape(&display)));
    }
    let summary_src = if !excerpt_plain.is_empty() {
        excerpt_plain
    } else if !first_text.is_empty() {
        truncate_chars(&first_text, 220)
    } else {
        format!("{} 的话题讨论", d.title)
    };
    (topic, posts, summary_src)
}

/// 替换 HTML 中两个标记之间的内容（start 标记本身保留）。
pub(super) fn replace_inner(html: &str, start_marker: &str, end_marker: &str, replacement: &str) -> Option<String> {
    let pos = html.find(start_marker)?;
    let start = pos + start_marker.len();
    let rel_end = html[start..].find(end_marker)?;
    let end = start + rel_end;
    let mut s = String::with_capacity(html.len() + replacement.len());
    s.push_str(&html[..start]);
    s.push_str(replacement);
    s.push_str(&html[end..]);
    Some(s)
}

pub(super) fn topic_jsonld(detail: &DiscussionDetail, canonical: &str) -> String {
    let d = &detail.discussion;
    let author_name = {
        let n = d.user.display_name.trim();
        if n.is_empty() { d.user.username.trim() } else { n }
    };
    let text = detail
        .posts
        .iter()
        .find(|p| p.is_first)
        .map(|p| strip_html_text(&p.content_html))
        .unwrap_or_default();
    let mut v = serde_json::json!({
        "@context": "https://schema.org",
        "@type": "DiscussionForumPosting",
        "mainEntityOfPage": { "@type": "WebPage", "@id": canonical },
        "url": canonical,
        "headline": d.title,
        "text": truncate_chars(&text, 1200),
        "author": { "@type": "Person", "name": if author_name.is_empty() { "匿名同好" } else { author_name } },
        "commentCount": d.comment_count,
        "interactionStatistic": [
            {
                "@type": "InteractionCounter",
                "interactionType": "https://schema.org/CommentAction",
                "userInteractionCount": d.comment_count
            },
            {
                "@type": "InteractionCounter",
                "interactionType": "https://schema.org/ViewAction",
                "userInteractionCount": d.views
            }
        ]
    });
    if let Some(published) = non_empty(&d.created_at) {
        v["datePublished"] = serde_json::Value::String(published.to_string());
    }
    if let Some(modified) = non_empty(&d.last_posted_at).or_else(|| non_empty(&d.created_at)) {
        v["dateModified"] = serde_json::Value::String(modified.to_string());
    }
    v.to_string()
}

fn non_empty(s: &str) -> Option<&str> {
    let t = s.trim();
    (!t.is_empty()).then_some(t)
}

pub(super) fn website_jsonld(site: &SiteEntry, origin: &str) -> String {
    serde_json::json!({
        "@context": "https://schema.org",
        "@type": "WebSite",
        "name": site.title,
        "url": origin,
        "description": site.description,
        "inLanguage": if site.language.trim().is_empty() { "zh-CN" } else { site.language.as_str() },
        "potentialAction": {
            "@type": "SearchAction",
            "target": format!("{origin}/?q={{search_term_string}}"),
            "query-input": "required name=search_term_string"
        }
    })
    .to_string()
}

pub(super) fn robots_txt(origin: &str) -> String {
    format!(
        "User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /login\nDisallow: /setup\nDisallow: /quests\nDisallow: /dress\nDisallow: /favorites\nDisallow: /orders\nDisallow: /?q=\n\nSitemap: {origin}/sitemap.xml\n"
    )
}

pub(super) fn sitemap_xml(_origin: &str, urls: &[(String, Option<String>, &str)]) -> String {
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n",
    );
    for (loc, lastmod, priority) in urls {
        out.push_str("  <url>\n");
        out.push_str(&format!("    <loc>{}</loc>\n", xml_escape(loc)));
        if let Some(lm) = lastmod {
            out.push_str(&format!("    <lastmod>{}</lastmod>\n", xml_escape(lm)));
        }
        out.push_str(&format!("    <priority>{priority}</priority>\n"));
        out.push_str("  </url>\n");
    }
    out.push_str("</urlset>\n");
    out
}

pub(super) fn canonical_for(origin: &str, path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        format!("{origin}/")
    } else {
        format!("{origin}{trimmed}")
    }
}

fn request_host(headers: &HeaderMap) -> String {
    headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .trim()
        .to_string()
}

pub(super) async fn handle_robots_txt(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    let host = request_host(&headers);
    let site = state.resolve_site(&host);
    let origin = origin_for(site, &headers);
    let body = robots_txt(&origin);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, HeaderValue::from_static("text/plain; charset=utf-8"))
        .header(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=300"))
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

pub(super) async fn handle_sitemap(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    let host = request_host(&headers);
    let site = state.resolve_site(&host);
    let origin = origin_for(site, &headers);
    let mut urls: Vec<(String, Option<String>, &str)> = vec![(format!("{origin}/"), None, "1.0")];
    let is_forum = site.template.eq_ignore_ascii_case("forum");
    if is_forum {
        for p in ["/learn", "/reviews", "/shop"] {
            urls.push((format!("{origin}{p}"), None, "0.5"));
        }
        match state.forum_store(&host).sitemap_entries().await {
            Ok(entries) => {
                for (id, ts) in entries {
                    urls.push((format!("{origin}/d/{id}"), format_epoch(ts), "0.7"));
                }
            }
            Err(e) => {
                tracing::warn!("生成 sitemap 时读取论坛话题失败: {e}");
            }
        }
    }
    let body = sitemap_xml(&origin, &urls);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, HeaderValue::from_static("application/xml; charset=utf-8"))
        .header(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=300"))
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}