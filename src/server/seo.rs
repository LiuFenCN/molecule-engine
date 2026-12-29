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
use super::content::{self, BlogPost, BlogPostMeta};
use super::nav;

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

/// 站点 RSS 自动发现 <link>，供浏览器/阅读器在页面 head 中自动找到订阅地址。
pub(super) fn rss_autodiscovery(origin: &str, site_name: &str) -> String {
    format!(
        "  <link rel=\"alternate\" type=\"application/rss+xml\" title=\"{} RSS\" href=\"{}/rss.xml\" />\n",
        html_escape(site_name),
        html_escape(origin)
    )
}

/// 移除模板自带的 `<meta name="description">`，避免与新注入的描述重复。
pub(super) fn remove_meta_description(html: &str) -> String {
    static DESC_RE: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| {
        regex::Regex::new(r#"(?is)<meta\s+name=["']description["'][^>]*>\s*"#).unwrap()
    });
    DESC_RE.replace_all(html, "").into_owned()
}

/// 常见内容页/功能页的静态标题与摘要。
pub(super) fn static_page_meta(path: &str) -> Option<(&'static str, &'static str)> {
    match path.trim_end_matches('/') {
        "/learn" => Some(("学习中心", "论坛教程与使用指南，帮助新同好快速上手社区。")),
        "/reviews" => Some(("评价中心", "浏览社区成员发布的评价与体验分享。")),
        "/shop" => Some(("猫猫币商城", "使用猫猫币兑换社区装扮与周边。")),
        "/blog" => Some(("文章", "博客文章与随笔列表。")),
        "/blog/articles" => Some(("文章", "博客文章与随笔列表。")),
        "/blog/tags" => Some(("标签", "按标签浏览博客文章。")),
        "/blog/about" => Some(("关于", "关于本站与作者。")),
        "/blog/gallery" => Some(("相册", "站点相册与图片记录。")),
        "/blog/diary" => Some(("日记", "日常记录与随笔。")),
        "/blog/movies" => Some(("影视", "影视作品记录与收藏。")),
        "/blog/games" => Some(("游戏", "游戏记录与收藏。")),
        "/blog/projects" => Some(("项目", "个人项目与作品。")),
        "/blog/links" => Some(("友链", "友情链接。")),
        "/blog/products" => Some(("好物", "好物与产品记录。")),
        _ => None,
    }
}

pub(super) fn is_private_path(path: &str) -> bool {
    let p = path.trim_end_matches('/');
    p == "/admin"
        || p == "/login"
        || p == "/setup"
        || p == "/register"
        || p == "/quests"
        || p == "/dress"
        || p == "/favorites"
        || p == "/orders"
        || p == "/blog/search"
        || p.starts_with("/admin/")
}

/// 判断路径是否是 React 站点（博客/导航模板）真实注册的前端路由。
/// 只有白名单内的路径才回落到 SPA；其他未知子路径返回真实 404，避免 soft-404。
pub(super) fn is_known_react_route(path: &str) -> bool {
    let raw = path.trim();
    if raw.is_empty() || raw == "/" {
        return true;
    }
    let p = raw.trim_end_matches('/');
    match p {
        "/camp" | "/galaxy" | "/nav" | "/gallery" | "/login" | "/register" | "/admin"
        | "/blog" | "/blog/articles" | "/blog/search" | "/blog/gallery" | "/blog/diary"
        | "/blog/tags" | "/blog/about" | "/blog/movies" | "/blog/games"
        | "/blog/projects" | "/blog/links" | "/blog/products" => true,
        _ => {
            if let Some(rest) = p.strip_prefix("/admin/") {
                return !rest.is_empty();
            }
            if let Some(rest) = p.strip_prefix("/blog/article/") {
                return !rest.is_empty() && !rest.contains('/');
            }
            if let Some(rest) = p.strip_prefix("/blog/tags/") {
                return !rest.is_empty() && !rest.contains('/');
            }
            false
        }
    }
}

pub(super) fn render_react_not_found_ssr(site: &SiteEntry) -> String {
    format!(
        "<main class=\"seo-ssr\" style=\"{SSR_STYLE}\"><h1>页面不存在</h1><p>你访问的页面可能已被删除，或者链接有误。</p><p><a href=\"/\">返回{}首页</a></p></main>",
        html_escape(&site.title)
    )
}

/// 站点模板自带的空壳容器替换为首屏 HTML（React/Vue 挂载后会整体覆盖）。
pub(super) fn inject_root_html(html: &str, inner: &str) -> String {
    if let Some(root) = html.find("<div id=\"root\"></div>") {
        let mut s = String::with_capacity(html.len() + inner.len());
        s.push_str(&html[..root]);
        s.push_str("<div id=\"root\">");
        s.push_str(inner);
        s.push_str("</div>");
        s.push_str(&html[root + "<div id=\"root\"></div>".len()..]);
        return s;
    }
    // 模板版博客 `templates/blog/site/index.html`：<main id="app" ...>...</main>
    if let Some(next) = replace_inner(
        html,
        "id=\"app\" class=\"page\" aria-live=\"polite\">",
        "</main>",
        inner,
    ) {
        return next;
    }
    // 模板版导航 `templates/nav/site/index.html`：<main id="groups" ...>...</main>
    if let Some(next) = replace_inner(
        html,
        "id=\"groups\" class=\"groups\" aria-live=\"polite\">",
        "</main>",
        inner,
    ) {
        return next;
    }
    html.to_string()
}

const SSR_STYLE: &str = "max-width:900px;margin:0 auto;padding:24px 18px;font-family:system-ui,-apple-system,sans-serif;line-height:1.7;color:#1f2937";

fn ssr_link(url: &str) -> String {
    let t = url.trim();
    if t.starts_with("https://") || t.starts_with("http://") || t.starts_with('/') {
        t.to_string()
    } else {
        format!("https://{t}")
    }
}

pub(super) fn render_blog_list_ssr(posts: &[BlogPostMeta], site: &SiteEntry) -> String {
    let mut out = format!(
        "<main class=\"seo-ssr\" style=\"{SSR_STYLE}\"><h1>{}</h1>",
        html_escape(&site.title)
    );
    if !site.description.trim().is_empty() {
        out.push_str(&format!("<p>{}</p>", html_escape(&site.description)));
    }
    if posts.is_empty() {
        out.push_str("<p>还没有文章。</p>");
    } else {
        out.push_str("<ul>");
        for p in posts.iter().take(50) {
            let href = format!("/blog/article/{}", html_escape(&p.slug));
            out.push_str("<li><article>");
            out.push_str(&format!(
                "<h2><a href=\"{href}\">{}</a></h2>",
                html_escape(&p.title)
            ));
            if !p.date.trim().is_empty() {
                out.push_str(&format!("<time>{}</time> ", html_escape(&p.date)));
            }
            for tag in &p.tags {
                out.push_str(&format!("<span>#{}</span> ", html_escape(tag)));
            }
            if !p.excerpt.trim().is_empty() {
                out.push_str(&format!("<p>{}</p>", html_escape(&p.excerpt)));
            }
            out.push_str("</article></li>");
        }
        out.push_str("</ul>");
    }
    out.push_str("</main>");
    out
}

pub(super) fn render_blog_post_ssr(post: &BlogPost, site: &SiteEntry) -> String {
    let m = &post.meta;
    let mut out = format!(
        "<article class=\"seo-ssr\" style=\"{SSR_STYLE}\"><h1>{}</h1>",
        html_escape(&m.title)
    );
    out.push_str("<p>");
    if !site.author.trim().is_empty() {
        out.push_str(&format!("<span>{}</span> ", html_escape(&site.author)));
    }
    if !m.date.trim().is_empty() {
        out.push_str(&format!("<time>{}</time> ", html_escape(&m.date)));
    }
    for tag in &m.tags {
        out.push_str(&format!("<span>#{}</span> ", html_escape(tag)));
    }
    out.push_str("</p>");
    out.push_str(&post.content_html);
    out.push_str("</article>");
    out
}

pub(super) fn blog_posting_jsonld(
    post: &BlogPost,
    canonical: &str,
    site: &SiteEntry,
    origin: &str,
) -> String {
    let m = &post.meta;
    let mut v = serde_json::json!({
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        "mainEntityOfPage": { "@type": "WebPage", "@id": canonical },
        "url": canonical,
        "headline": m.title,
        "description": truncate_chars(&m.excerpt, 300),
        "articleSection": site.title.as_str(),
        "author": {
            "@type": "Person",
            "name": if site.author.trim().is_empty() { site.title.as_str() } else { site.author.as_str() }
        },
        "publisher": {
            "@type": "Organization",
            "name": site.title
        }
    });
    if let Some(dt) = content::parse_post_datetime(&m.date) {
        v["datePublished"] = serde_json::Value::String(dt.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    }
    let modified_dt = m
        .modified
        .as_deref()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .map(|d| d.with_timezone(&chrono::Utc))
        .or_else(|| content::parse_post_datetime(&m.date));
    if let Some(dt) = modified_dt {
        v["dateModified"] = serde_json::Value::String(dt.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    }
    let cover = m.cover.trim();
    if !cover.is_empty() && (cover.starts_with("https://") || cover.starts_with("http://") || cover.starts_with('/')) {
        let cover_url = if cover.starts_with('/') {
            format!("{origin}{cover}")
        } else {
            cover.to_string()
        };
        v["image"] = serde_json::Value::String(cover_url);
    }
    if !m.tags.is_empty() {
        v["keywords"] = serde_json::Value::String(m.tags.join(", "));
    }
    v.to_string()
}

pub(super) fn render_nav_ssr(groups: &[nav::NavGroupInfo], site: &SiteEntry) -> String {
    let mut out = format!(
        "<main class=\"seo-ssr\" style=\"{SSR_STYLE}\"><h1>{}</h1>",
        html_escape(&site.title)
    );
    if !site.description.trim().is_empty() {
        out.push_str(&format!("<p>{}</p>", html_escape(&site.description)));
    }
    let mut total = 0usize;
    for g in groups {
        if total >= 500 {
            break;
        }
        out.push_str(&format!("<section><h2>{}</h2><ul>", html_escape(&g.name)));
        for l in &g.links {
            if total >= 500 {
                break;
            }
            total += 1;
            let href = html_escape(&ssr_link(&l.url));
            let full_url = ssr_link(&l.url);
            let host = regex::Regex::new(r"^https?://([^/]+)")
                .ok()
                .and_then(|re| re.captures(&full_url))
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_default();
            out.push_str(&format!(
                "<li><a href=\"{href}\" rel=\"noopener noreferrer\">{}</a> <span>{}</span></li>",
                html_escape(&l.name),
                html_escape(&host)
            ));
        }
        out.push_str("</ul></section>");
    }
    if total == 0 {
        out.push_str("<p>还没有书签。</p>");
    }
    out.push_str("</main>");
    out
}

/// 把文章/论坛时间格式化为 RSS 要求的 RFC 2822。
fn rfc2822_from_str(s: &str) -> Option<String> {
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    if let Some(dt) = content::parse_post_datetime(t) {
        return Some(dt.to_rfc2822());
    }
    chrono::DateTime::parse_from_rfc3339(t)
        .ok()
        .map(|d| d.with_timezone(&chrono::Utc).to_rfc2822())
}

fn rfc3339_from_str(s: &str) -> Option<String> {
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    if let Ok(d) = chrono::DateTime::parse_from_rfc3339(t) {
        return Some(d.with_timezone(&chrono::Utc).to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    }
    content::parse_post_datetime(t)
        .map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
}

fn cdata(s: &str) -> String {
    format!("<![CDATA[{}]]>", s.replace("]]>", "]]]]><![CDATA[>"))
}

struct RssItem {
    title: String,
    link: String,
    guid: String,
    pub_date: Option<String>,
    description: String,
    content_html: Option<String>,
    categories: Vec<String>,
    author: Option<String>,
}

fn rss_xml(site: &SiteEntry, origin: &str, items: &[RssItem]) -> String {
    let now = chrono::Utc::now().to_rfc2822();
    let last_build = items
        .iter()
        .filter_map(|i| i.pub_date.clone())
        .max()
        .unwrap_or(now.clone());
    let lang = if site.language.trim().is_empty() { "zh-CN" } else { site.language.trim() };
    let mut out = String::new();
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    out.push_str("<rss version=\"2.0\" xmlns:atom=\"http://www.w3.org/2005/Atom\" xmlns:content=\"http://purl.org/rss/1.0/modules/content/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\">\n<channel>\n");
    out.push_str(&format!("  <title>{}</title>\n", xml_escape(&site.title)));
    out.push_str(&format!("  <link>{}/</link>\n", xml_escape(origin.trim_end_matches('/'))));
    out.push_str(&format!("  <description>{}</description>\n", xml_escape(&site.description)));
    out.push_str(&format!("  <language>{}</language>\n", xml_escape(lang)));
    out.push_str(&format!("  <lastBuildDate>{}</lastBuildDate>\n", xml_escape(&last_build)));
    out.push_str(&format!(
        "  <atom:link href=\"{}/rss.xml\" rel=\"self\" type=\"application/rss+xml\" />\n",
        xml_escape(origin.trim_end_matches('/'))
    ));
    out.push_str("  <generator>Molecule Engine</generator>\n");
    for it in items {
        out.push_str("  <item>\n");
        out.push_str(&format!("    <title>{}</title>\n", xml_escape(&it.title)));
        out.push_str(&format!("    <link>{}</link>\n", xml_escape(&it.link)));
        out.push_str(&format!(
            "    <guid isPermaLink=\"false\">{}</guid>\n",
            xml_escape(&it.guid)
        ));
        if let Some(pd) = &it.pub_date {
            out.push_str(&format!("    <pubDate>{}</pubDate>\n", xml_escape(pd)));
        }
        out.push_str(&format!("    <description>{}</description>\n", xml_escape(&it.description)));
        if let Some(c) = &it.content_html {
            out.push_str(&format!("    <content:encoded>{}</content:encoded>\n", cdata(c)));
        }
        if let Some(a) = &it.author {
            if !a.trim().is_empty() {
                out.push_str(&format!("    <dc:creator>{}</dc:creator>\n", xml_escape(a)));
            }
        }
        for cat in &it.categories {
            if !cat.trim().is_empty() {
                out.push_str(&format!("    <category>{}</category>\n", xml_escape(cat)));
            }
        }
        out.push_str("  </item>\n");
    }
    out.push_str("</channel>\n</rss>\n");
    out
}

/// 站点 RSS：博客输出文章、论坛输出最新话题、导航输出书签目录。
pub(super) async fn build_rss_xml(state: &AppState, site: &SiteEntry, host: &str, origin: &str) -> String {
    let mut items: Vec<RssItem> = Vec::new();
    if site.template.eq_ignore_ascii_case("forum") {
        if let Ok((cards, _)) = state
            .forum_store(host)
            .discussions(None, "latest", None, 1, 50, None, None)
            .await
        {
            for d in cards {
                let author = {
                    let n = d.user.display_name.trim();
                    if n.is_empty() { d.user.username.clone() } else { n.to_string() }
                };
                let link = format!("{origin}/d/{}", d.id);
                let pub_date = rfc2822_from_str(if d.last_posted_at.trim().is_empty() {
                    &d.created_at
                } else {
                    &d.last_posted_at
                });
                let desc_src = strip_html_text(&d.excerpt);
                items.push(RssItem {
                    title: if d.title.trim().is_empty() { "未命名话题".into() } else { d.title.clone() },
                    link: link.clone(),
                    guid: link,
                    pub_date,
                    description: truncate_chars(&desc_src, 240),
                    content_html: None,
                    categories: d.tags.iter().map(|t| t.name.clone()).collect(),
                    author: (!author.is_empty()).then_some(author),
                });
            }
        }
    } else if site.template.eq_ignore_ascii_case("nav") {
        let (groups, _mtime) = nav::load_nav_groups();
        let mut idx = 0usize;
        for g in groups {
            for l in g.links {
                idx += 1;
                let raw = ssr_link(&l.url);
                items.push(RssItem {
                    title: format!("{} · {}", g.name, l.name),
                    link: raw.clone(),
                    guid: format!("nav:{idx}:{}", raw),
                    pub_date: None,
                    description: format!("{} 分类下的书签：{}", g.name, raw),
                    content_html: None,
                    categories: vec![g.name.clone()],
                    author: None,
                });
            }
        }
    } else {
        let metas = content::list_blog_posts(site);
        for m in metas.into_iter().take(50) {
            let link = format!("{origin}/blog/article/{}", m.slug);
            let pub_date = rfc2822_from_str(&m.date);
            let content_html = content::load_blog_post(site, &m.slug).map(|p| p.content_html);
            items.push(RssItem {
                title: m.title.clone(),
                link: link.clone(),
                guid: link,
                pub_date,
                description: m.excerpt.clone(),
                content_html,
                categories: m.tags.clone(),
                author: (!site.author.trim().is_empty()).then(|| site.author.clone()),
            });
        }
    }
    rss_xml(site, origin, &items)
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
            d.reply_count, d.views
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
        d.reply_count, d.views
    ));
    topic.push_str("</div>");
    let excerpt_plain = clean_excerpt(&d.excerpt, 220);
    let first_post = detail
        .posts
        .iter()
        .find(|p| p.is_first)
        .or_else(|| detail.posts.iter().find(|p| p.number == 1))
        .or_else(|| detail.posts.first());
    let first_id = first_post.map(|p| p.id);
    let mut first_text = String::new();
    let mut main_body_shown = false;
    if let Some(fp) = first_post {
        let raw_html = fp.content_html.trim();
        if !raw_html.is_empty() {
            first_text = strip_html_text(raw_html);
            topic.push_str(&format!(
                "<div class=\"post-body topic-body\" id=\"post-{}\">{}</div>",
                fp.id, raw_html
            ));
            main_body_shown = true;
        }
    }
    if !main_body_shown && !excerpt_plain.is_empty() {
        topic.push_str(&format!("<p class=\"topic-excerpt\">{}</p>", html_escape(&excerpt_plain)));
    }

    let reply_posts: Vec<_> = detail
        .posts
        .iter()
        .filter(|p| Some(p.id) != first_id)
        .collect();
    let mut posts = String::new();
    if !reply_posts.is_empty() {
        posts.push_str(&format!(
            "<div class=\"posts-title\"><h2>全部回复（{}）</h2><span class=\"muted small\">按楼层顺序</span></div>",
            d.reply_count
        ));
    }
    for p in reply_posts.into_iter().take(10) {
        let text = strip_html_text(&p.content_html);
        let display = truncate_chars(&text, 1200);
        if display.is_empty() {
            continue;
        }
        let pname = {
            let n = p.user.display_name.trim();
            if n.is_empty() { p.user.username.trim() } else { n }
        };
        let pname = html_escape(if pname.is_empty() { "匿名同好" } else { pname });
        posts.push_str("<article class=\"card post-card\">");
        posts.push_str(&format!(
            "<div class=\"post-head\"><div class=\"post-author\"><strong>{}</strong></div><span class=\"floor-badge\">#{}</span></div>",
            pname, p.number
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
        "commentCount": d.reply_count,
        "interactionStatistic": [
            {
                "@type": "InteractionCounter",
                "interactionType": "https://schema.org/CommentAction",
                "userInteractionCount": d.reply_count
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
        "User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /login\nDisallow: /register\nDisallow: /setup\nDisallow: /quests\nDisallow: /dress\nDisallow: /favorites\nDisallow: /orders\nDisallow: /blog/search\nDisallow: /?q=\n\nSitemap: {origin}/sitemap.xml\n"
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
    let is_blog = site.template.eq_ignore_ascii_case("blog");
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
    } else if is_blog {
        for p in [
            "/blog/articles",
            "/blog/tags",
            "/blog/about",
            "/blog/gallery",
            "/blog/diary",
            "/blog/movies",
            "/blog/games",
            "/blog/projects",
            "/blog/links",
            "/blog/products",
        ] {
            urls.push((format!("{origin}{p}"), None, "0.5"));
        }
        for post in content::list_blog_posts(site) {
            let lastmod = post
                .modified
                .as_deref()
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|d| d.with_timezone(&chrono::Utc).to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
                .or_else(|| rfc3339_from_str(&post.date));
            urls.push((
                format!("{origin}/blog/article/{}", post.slug),
                lastmod,
                "0.8",
            ));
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

/// `GET /rss.xml`（同时暴露 `/feed.xml`、`/rss`）：按站点模板生成 RSS 2.0。
pub(super) async fn handle_rss(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    let host = request_host(&headers);
    let site = state.resolve_site(&host);
    let origin = origin_for(site, &headers);
    let body = build_rss_xml(&state, site, &host, &origin).await;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, HeaderValue::from_static("application/rss+xml; charset=utf-8"))
        .header(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=300"))
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}