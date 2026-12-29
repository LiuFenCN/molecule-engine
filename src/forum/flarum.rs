//! Flarum 公开 JSON:API → 分子引擎论坛库导入器。
//!
//! 只需要 Flarum 站点公开可读的 `/api/tags`、`/api/discussions`、`/api/posts`；
//! 不依赖 Flarum 的 MySQL 数据库。用户邮箱/密码哈希不在公开 API 中，本导入器只
//! 迁移公开的用户名、显示名、头像、简介与积分等级字段。
use super::*;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::Value;

const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

#[derive(Debug, Clone, Serialize)]
pub struct ImportSummary {
    pub tags: usize,
    pub users: usize,
    pub discussions: usize,
    pub posts: usize,
    pub discussion_tags: usize,
}

static SCRIPT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?is)<(?:script|style|iframe|object|embed)\b[^>]*>.*?</(?:script|style|iframe|object|embed)\s*>")
        .unwrap()
});
static ON_ATTR_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?is)\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#).unwrap());
static JS_URL_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)(href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')"#).unwrap()
});
static TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)<[^>]+>").unwrap());
static SPACE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());

fn opt_str(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn opt_i64(v: &Value, key: &str) -> i64 {
    v.get(key)
        .and_then(|x| x.as_i64().or_else(|| x.as_f64().map(|f| f as i64)))
        .unwrap_or(0)
}

fn parse_id(v: &Value) -> i64 {
    if let Some(obj) = v.as_object() {
        return obj.get("id").map(parse_id).unwrap_or(0);
    }
    v.as_str()
        .and_then(|s| s.parse::<i64>().ok())
        .or_else(|| v.as_i64())
        .unwrap_or(0)
}

fn rel_id(v: &Value, rel: &str) -> i64 {
    v.get("relationships")
        .and_then(|r| r.get(rel))
        .and_then(|r| r.get("data"))
        .map(parse_id)
        .unwrap_or(0)
}

fn ts(v: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(v)
        .map(|d| d.timestamp())
        .unwrap_or(0)
}

async fn get_json(client: &reqwest::Client, url: &str) -> crate::Result<Value> {
    let resp = client.get(url).send().await?;
    let status = resp.status();
    if !status.is_success() {
        return Err(crate::Error::Http(format!(
            "Flarum API {} 返回 HTTP {}",
            url, status
        )));
    }
    Ok(resp.json::<Value>().await?)
}

struct PageData {
    data: Vec<Value>,
    included: Vec<Value>,
    total: i64,
}

async fn fetch_page(client: &reqwest::Client, url: &str) -> crate::Result<PageData> {
    let v = get_json(client, url).await?;
    Ok(PageData {
        data: v.get("data").and_then(Value::as_array).cloned().unwrap_or_default(),
        included: v.get("included").and_then(Value::as_array).cloned().unwrap_or_default(),
        total: v
            .pointer("/meta/page/total")
            .and_then(Value::as_i64)
            .unwrap_or(-1),
    })
}

async fn fetch_paginated(
    client: &reqwest::Client,
    base: &str,
    path: &str,
    include: &str,
) -> crate::Result<(Vec<Value>, Vec<Value>, i64)> {
    let mut all_data = Vec::new();
    let mut all_included = Vec::new();
    let mut offset = 0i64;
    let limit = 50i64;
    let mut reported_total = 0i64;
    loop {
        let url = format!(
            "{base}{path}?page%5Blimit%5D={limit}&page%5Boffset%5D={offset}&include={include}"
        );
        let page = fetch_page(client, &url).await?;
        let got = page.data.len();
        if reported_total < 0 {
            reported_total = page.total;
        }
        all_data.extend(page.data);
        all_included.extend(page.included);
        if got == 0 {
            break;
        }
        offset += got as i64;
        if got < limit as usize {
            break;
        }
        if reported_total > 0 && offset >= reported_total {
            break;
        }
        if offset > 200_000 {
            break;
        }
    }
    Ok((all_data, all_included, reported_total))
}

fn collect_users(included: &[Value], users: &mut HashMap<i64, ForumUser>) {
    for raw in included {
        if raw.get("type").and_then(Value::as_str) != Some("users") {
            continue;
        }
        let id = parse_id(raw.get("id").unwrap_or(&Value::Null));
        if id <= 0 {
            continue;
        }
        let a = raw.get("attributes").cloned().unwrap_or(Value::Null);
        let username = opt_str(&a, "username");
        let mut display_name = opt_str(&a, "displayName");
        if display_name.trim().is_empty() {
            display_name = username.clone();
        }
        users.insert(
            id,
            ForumUser {
                id,
                username: if username.trim().is_empty() {
                    format!("user{id}")
                } else {
                    username
                },
                display_name,
                avatar_url: opt_str(&a, "avatarUrl"),
                bio: opt_str(&a, "bio"),
                points: opt_i64(&a, "points"),
                level: opt_i64(&a, "level"),
                exp: opt_i64(&a, "exp"),
                catcoins: opt_i64(&a, "catcoins"),
                join_time: opt_str(&a, "joinTime"),
                equipped: std::collections::HashMap::new(),
                legacy_title: String::new(),
                badges: Vec::new(),
            },
        );
    }
}

fn sanitize_html(input: &str) -> String {
    let mut out = SCRIPT_RE.replace_all(input, "").into_owned();
    out = ON_ATTR_RE.replace_all(&out, "").into_owned();
    out = JS_URL_RE.replace_all(&out, r#"$1='#'"#).into_owned();
    out
}

fn decode_entities(input: &str) -> String {
    input
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
}

pub fn html_to_text(input: &str) -> String {
    let no_tags = TAG_RE.replace_all(input, " ");
    let decoded = decode_entities(&no_tags);
    SPACE_RE.replace_all(&decoded, " ").trim().to_string()
}

fn truncate_chars(s: &str, max: usize) -> String {
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i >= max {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

pub async fn import_from_flarum(base_url: &str, store: &ForumStore) -> crate::Result<ImportSummary> {
    let base = base_url.trim_end_matches('/');
    let client = reqwest::Client::builder()
        .user_agent(BROWSER_UA)
        .timeout(std::time::Duration::from_secs(40))
        .build()?;

    let tags_value = get_json(&client, &format!("{base}/api/tags")).await?;
    let tag_items = tags_value
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let (discussion_items, discussion_included, _) = fetch_paginated(
        &client,
        base,
        "/api/discussions",
        "tags,user",
    )
    .await?;
    let (post_items, post_included, _) =
        fetch_paginated(&client, base, "/api/posts", "user").await?;

    let mut user_map: HashMap<i64, ForumUser> = HashMap::new();
    collect_users(&discussion_included, &mut user_map);
    collect_users(&post_included, &mut user_map);

    // 标签（父标签可能排在子标签后面，先全部建好再统一挂 parent_id）。
    let mut tags = Vec::with_capacity(tag_items.len());
    for raw in &tag_items {
        let a = raw.get("attributes").cloned().unwrap_or(Value::Null);
        let id = parse_id(raw.get("id").unwrap_or(&Value::Null));
        let slug = {
            let s = opt_str(&a, "slug");
            if s.trim().is_empty() {
                id.to_string()
            } else {
                s
            }
        };
        let parent_id = raw
            .get("relationships")
            .and_then(|r| r.get("parent"))
            .and_then(|r| r.get("data"))
            .filter(|d| !d.is_null())
            .map(parse_id)
            .filter(|p| *p > 0);
        tags.push(ForumTag {
            id,
            name: opt_str(&a, "name"),
            slug,
            description: opt_str(&a, "description"),
            color: opt_str(&a, "color"),
            icon: opt_str(&a, "icon"),
            parent_id,
            position: opt_i64(&a, "position"),
            discussion_count: opt_i64(&a, "discussionCount"),
            children: Vec::new(),
        });
    }

    // 帖子先解析：得到每个主题的真实帖子数、首帖内容、最后回复人与最后回复时间。
    let mut posts = Vec::with_capacity(post_items.len());
    let mut post_counts: HashMap<i64, i64> = HashMap::new();
    let mut last_post: HashMap<i64, (i64, i64, String, i64)> = HashMap::new();
    let mut first_html: HashMap<i64, String> = HashMap::new();
    for raw in &post_items {
        let a = raw.get("attributes").cloned().unwrap_or(Value::Null);
        if a.get("isApproved").and_then(Value::as_bool) == Some(false) {
            continue;
        }
        let discussion_id = rel_id(raw, "discussion");
        if discussion_id <= 0 {
            continue;
        }
        let id = parse_id(raw.get("id").unwrap_or(&Value::Null));
        let number = opt_i64(&a, "number").max(1);
        let user_id = rel_id(raw, "user");
        let created_at = opt_str(&a, "createdAt");
        let raw_html = opt_str(&a, "contentHtml");
        // 旧站系统事件（改标签/改名/置顶/锁定）没有正文，导入时跳过，避免出现空白楼层。
        if raw_html.trim().is_empty() {
            continue;
        }
        let html = sanitize_html(&raw_html);
        let text = html_to_text(&html);
        *post_counts.entry(discussion_id).or_insert(0) += 1;
        if number == 1 {
            first_html.insert(discussion_id, html.clone());
        }
        last_post
            .entry(discussion_id)
            .and_modify(|(n, ts0, t, u)| {
                if number > *n || (number == *n && ts(&created_at) > *ts0) {
                    *n = number;
                    *ts0 = ts(&created_at);
                    *t = created_at.clone();
                    *u = user_id;
                }
            })
            .or_insert((number, ts(&created_at), created_at.clone(), user_id));
        posts.push(SnapshotPost {
            id,
            discussion_id,
            number,
            user_id,
            content_html: html,
            content_text: text,
            created_at,
            created_ts: ts(&opt_str(&a, "createdAt")),
            votes: opt_i64(&a, "votes"),
        });
    }

    let mut discussions = Vec::with_capacity(discussion_items.len());
    let mut discussion_tags = Vec::new();
    let mut referenced_users: Vec<i64> = Vec::new();
    for raw in &discussion_items {
        let a = raw.get("attributes").cloned().unwrap_or(Value::Null);
        let id = parse_id(raw.get("id").unwrap_or(&Value::Null));
        let user_id = rel_id(raw, "user");
        if user_id > 0 {
            referenced_users.push(user_id);
        }
        let created_at = opt_str(&a, "createdAt");
        let last_info = last_post.get(&id).cloned();
        let last_user_id = last_info
            .as_ref()
            .map(|(_, _, _, u)| *u)
            .filter(|u| *u > 0)
            .unwrap_or(user_id);
        let last_posted_at = last_info
            .as_ref()
            .map(|(_, _, t, _)| t.clone());
        let last_posted_at = last_posted_at
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| opt_str(&a, "lastPostedAt"));
        let post_count = post_counts
            .get(&id)
            .copied()
            .unwrap_or_else(|| opt_i64(&a, "commentCount"));
        let mut excerpt = html_to_text(&opt_str(&a, "firstPostExcerpt"));
        if excerpt.is_empty() {
            excerpt = first_html
                .get(&id)
                .map(|h| html_to_text(h))
                .unwrap_or_default();
        }
        excerpt = truncate_chars(&excerpt, 150);
        discussions.push(SnapshotDiscussion {
            id,
            title: opt_str(&a, "title"),
            slug: {
                let s = opt_str(&a, "slug");
                if s.trim().is_empty() {
                    id.to_string()
                } else {
                    s
                }
            },
            excerpt,
            user_id,
            created_ts: ts(&created_at),
            created_at,
            last_posted_ts: ts(&last_posted_at),
            last_posted_at,
            last_posted_user_id: last_user_id,
            comment_count: post_count,
            votes: opt_i64(&a, "votes"),
            views: 0,
            is_sticky: a.get("isSticky").and_then(Value::as_bool).unwrap_or(false),
            tag_sticky: a.get("tagSticky").and_then(Value::as_bool).unwrap_or(false),
            is_locked: a.get("isLocked").and_then(Value::as_bool).unwrap_or(false),
            has_best_answer: a
                .get("hasBestAnswer")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        });
        if let Some(tag_rel) = raw
            .get("relationships")
            .and_then(|r| r.get("tags"))
            .and_then(|r| r.get("data"))
            .and_then(Value::as_array)
        {
            for t in tag_rel {
                let tag_id = parse_id(t);
                if tag_id > 0 {
                    discussion_tags.push((id, tag_id));
                }
            }
        }
    }

    for p in &posts {
        if p.user_id > 0 {
            referenced_users.push(p.user_id);
        }
    }
    for d in &discussions {
        if d.last_posted_user_id > 0 {
            referenced_users.push(d.last_posted_user_id);
        }
    }
    for uid in referenced_users {
        user_map.entry(uid).or_insert_with(|| ForumUser {
            id: uid,
            username: format!("user{uid}"),
            display_name: format!("用户 {uid}"),
            ..Default::default()
        });
    }
    let mut users: Vec<ForumUser> = user_map.into_values().collect();
    users.sort_by_key(|u| u.id);
    discussions.sort_by_key(|d| d.id);
    posts.sort_by_key(|p| p.id);

    let summary = ImportSummary {
        tags: tags.len(),
        users: users.len(),
        discussions: discussions.len(),
        posts: posts.len(),
        discussion_tags: discussion_tags.len(),
    };
    let snapshot = ForumSnapshot {
        tags,
        users,
        discussions,
        posts,
        discussion_tags,
    };
    store.replace_snapshot(&snapshot).await?;
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_scripts_and_event_handlers() {
        let html = r#"<p onclick="x()">hi<script>alert(1)</script><a href="javascript:alert(1)">x</a></p>"#;
        let out = sanitize_html(html);
        assert!(!out.to_lowercase().contains("script"));
        assert!(!out.to_lowercase().contains("onclick"));
        assert!(!out.to_lowercase().contains("javascript:"));
    }

    #[test]
    fn strips_html_to_text() {
        let t = html_to_text("<p>Hello&nbsp; <b>world</b></p>");
        assert_eq!(t, "Hello world");
    }
}