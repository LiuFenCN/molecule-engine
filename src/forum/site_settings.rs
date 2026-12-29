//! 论坛站点级自定义设置（后台「站点设置」）。
//!
//! 只保留新站在运营中真正需要改的项：刊头/首屏文案、首页模块开关、节日与 24 节气装饰模式、
//! 注册邮箱守门开关与额外拦截域名。旧的五槽位页面搭积木配置不照搬。

use std::collections::HashMap;

use serde_json::{json, Value};

pub const KEYS: &[&str] = &[
    "show_topbar",
    "topbar_brand",
    "topbar_mid",
    "topbar_right",
    "show_ticker",
    "show_hero",
    "hero_eyebrow",
    "hero_desc",
    "show_hero_stats",
    "show_popular_bar",
    "show_hot_card",
    "show_hot_news_card",
    "show_recent_users_card",
    "feed_page_size",
    "feed_default_sort",
    "announcement_enabled",
    "announcement_text",
    "announcement_link",
    "announcement_closable",
    "festival_mode",
    "footer_note",
    "register_email_guard_enabled",
    "register_blocked_domains",
];

/// 对普通访客公开的设置（不暴露注册域名拦截名单）。
pub const PUBLIC_KEYS: &[&str] = &[
    "show_topbar",
    "topbar_brand",
    "topbar_mid",
    "topbar_right",
    "show_ticker",
    "show_hero",
    "hero_eyebrow",
    "hero_desc",
    "show_hero_stats",
    "show_popular_bar",
    "show_hot_card",
    "show_hot_news_card",
    "show_recent_users_card",
    "feed_page_size",
    "feed_default_sort",
    "announcement_enabled",
    "announcement_text",
    "announcement_link",
    "announcement_closable",
    "festival_mode",
    "footer_note",
];

pub fn default_value(key: &str) -> &'static str {
    match key {
        "show_topbar" => "1",
        "topbar_brand" => "猫HI 同好志 · 第 01 期",
        "topbar_mid" => "2026 秋季特辑 / 爱好者与他们的造物",
        "topbar_right" => "定价：免费 · 用爱发电",
        "show_ticker" => "1",
        "show_hero" => "1",
        "hero_eyebrow" => "COMMUNITY · OPEN",
        "hero_desc" => "",
        "show_hero_stats" => "1",
        "show_popular_bar" => "1",
        "show_hot_card" => "1",
        "show_hot_news_card" => "1",
        "show_recent_users_card" => "1",
        "feed_page_size" => "10",
        "feed_default_sort" => "latest",
        "announcement_enabled" => "0",
        "announcement_text" => "",
        "announcement_link" => "",
        "announcement_closable" => "1",
        "festival_mode" => "auto",
        "footer_note" => "开放社区",
        "register_email_guard_enabled" => "1",
        "register_blocked_domains" => "",
        _ => "",
    }
}

pub fn value_for<'a>(map: &'a HashMap<String, String>, key: &str) -> String {
    map.get(key)
        .cloned()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| default_value(key).to_string())
}

/// 后台返回的完整设置（缺省项自动补默认值）。
pub fn admin_json(map: &HashMap<String, String>) -> Value {
    let mut obj = serde_json::Map::new();
    for key in KEYS {
        obj.insert((*key).to_string(), json!(value_for(map, key)));
    }
    Value::Object(obj)
}

/// 前台概览接口返回的公开设置（不含注册拦截配置）。
pub fn public_json(map: &HashMap<String, String>) -> Value {
    let mut obj = serde_json::Map::new();
    for key in PUBLIC_KEYS {
        obj.insert((*key).to_string(), json!(value_for(map, key)));
    }
    Value::Object(obj)
}

fn clean_text(raw: &str, max_chars: usize) -> String {
    raw.chars()
        .filter(|c| !c.is_control())
        .take(max_chars)
        .collect::<String>()
        .trim()
        .to_string()
}


fn parse_flag(raw: &Value, fallback: &str) -> String {
    match raw {
        Value::Bool(b) => if *b { "1" } else { "0" }.to_string(),
        Value::Number(n) => if n.as_i64().unwrap_or(0) != 0 { "1" } else { "0" }.to_string(),
        Value::String(s) => {
            let v = s.trim().to_ascii_lowercase();
            match v.as_str() {
                "1" | "true" | "on" | "yes" => "1".to_string(),
                "0" | "false" | "off" | "no" => "0".to_string(),
                "" => fallback.to_string(),
                _ => fallback.to_string(),
            }
        }
        _ => fallback.to_string(),
    }
}

fn normalize_domain(raw: &str) -> Option<String> {
    let mut d = raw.trim().to_ascii_lowercase();
    while let Some(rest) = d.strip_prefix("*.") {
        d = rest.to_string();
    }
    while let Some(rest) = d.strip_prefix('@') {
        d = rest.to_string();
    }
    let d = d.trim_end_matches('.').to_string();
    if d.is_empty() || d.len() > 253 || !d.contains('.') {
        return None;
    }
    for label in d.split('.') {
        if label.is_empty() || label.len() > 63 {
            return None;
        }
        if label.starts_with('-') || label.ends_with('-') {
            return None;
        }
        if !label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
            return None;
        }
    }
    Some(d)
}

fn valid_announcement_link(link: &str) -> bool {
    if link.is_empty() || link.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    if link.starts_with('/') {
        return !link.starts_with("//");
    }
    link.starts_with("https://") || link.starts_with("http://")
}

fn normalize_blocked_domains(raw: &str) -> Result<String, String> {
    let mut out: Vec<String> = Vec::new();
    for token in raw.split(|c: char| {
        c.is_whitespace() || matches!(c, ',' | ';' | '，' | '；' | '|' | '、')
    }) {
        let token = token.trim();
        if token.is_empty() {
            continue;
        }
        let Some(domain) = normalize_domain(token) else {
            return Err(format!("拦截域名格式不正确：{token}（只需填写域名，例如 example.com）"));
        };
        if !out.contains(&domain) {
            out.push(domain);
        }
        if out.len() > 200 {
            return Err("额外拦截域名最多填写 200 个".to_string());
        }
    }
    Ok(out.join("\n"))
}

/// 校验后台提交的设置，并与旧值合并后返回需写入的全部键值。
pub fn sanitize_updates(
    body: &Value,
    existing: &HashMap<String, String>,
) -> Result<Vec<(String, String)>, String> {
    let mut out: Vec<(String, String)> = Vec::new();
    for key in KEYS {
        let current = value_for(existing, key);
        let Some(raw) = body.get(*key) else {
            out.push(((*key).to_string(), current));
            continue;
        };
        let value = match *key {
            "show_topbar"
            | "show_ticker"
            | "show_hero"
            | "show_hero_stats"
            | "show_popular_bar"
            | "show_hot_card"
            | "show_hot_news_card"
            | "show_recent_users_card"
            | "announcement_enabled"
            | "announcement_closable"
            | "register_email_guard_enabled" => parse_flag(raw, &current),
            "topbar_brand" => clean_text(raw.as_str().unwrap_or(""), 60),
            "topbar_mid" => clean_text(raw.as_str().unwrap_or(""), 100),
            "topbar_right" => clean_text(raw.as_str().unwrap_or(""), 80),
            "hero_eyebrow" => clean_text(raw.as_str().unwrap_or(""), 80),
            "hero_desc" => clean_text(raw.as_str().unwrap_or(""), 200),
            "footer_note" => clean_text(raw.as_str().unwrap_or(""), 80),
            "feed_page_size" => {
                let n = match raw {
                    Value::Number(n) => n.as_i64().unwrap_or(0),
                    Value::String(s) => s.trim().parse::<i64>().unwrap_or(0),
                    _ => 0,
                };
                if !(5..=50).contains(&n) {
                    return Err("每页条数需为 5–50 之间的整数".to_string());
                }
                n.to_string()
            }
            "feed_default_sort" => match raw.as_str().unwrap_or("").trim() {
                "latest" => "latest".to_string(),
                "newest" => "newest".to_string(),
                "hot" => "hot".to_string(),
                _ => return Err("默认排序只能是 latest / newest / hot".to_string()),
            },
            "announcement_text" => clean_text(raw.as_str().unwrap_or(""), 300),
            "announcement_link" => {
                let link = clean_text(raw.as_str().unwrap_or(""), 300);
                if !link.is_empty() && !valid_announcement_link(&link) {
                    return Err("公告链接需以 /、http:// 或 https:// 开头".to_string());
                }
                link
            }
            "festival_mode" => match raw.as_str().unwrap_or("").trim().to_ascii_lowercase().as_str() {
                "auto" => "auto".to_string(),
                "festival" => "festival".to_string(),
                "terms" | "term" | "solar_terms" => "terms".to_string(),
                "off" | "none" => "off".to_string(),
                _ => return Err("装饰模式只能是 auto / festival / terms / off".to_string()),
            },
            "register_blocked_domains" => normalize_blocked_domains(raw.as_str().unwrap_or(""))?,
            _ => current,
        };
        // 文本项允许留空，但留空时回落到默认值，避免前台出现空标题/空刊头。
        let value = if value.is_empty() && matches!(
            *key,
            "topbar_brand" | "topbar_mid" | "topbar_right" | "hero_eyebrow" | "footer_note"
        ) {
            default_value(key).to_string()
        } else {
            value
        };
        out.push(((*key).to_string(), value));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_flags_and_modes() {
        let existing = HashMap::new();
        let body = json!({
            "show_hero": false,
            "festival_mode": "terms",
            "topbar_brand": "  新刊头  ",
            "register_blocked_domains": "Example.COM, *.mail.example.org\n",
        });
        let updates = sanitize_updates(&body, &existing).unwrap();
        let map: HashMap<_, _> = updates.into_iter().collect();
        assert_eq!(map.get("show_hero").unwrap(), "0");
        assert_eq!(map.get("festival_mode").unwrap(), "terms");
        assert_eq!(map.get("topbar_brand").unwrap(), "新刊头");
        assert_eq!(
            map.get("register_blocked_domains").unwrap(),
            "example.com\nmail.example.org"
        );
    }

    #[test]
    fn normalizes_domains_and_rejects_bad_ones() {
        assert_eq!(
            normalize_blocked_domains("Example.COM, *.mail.example.org\nfoo.bar；@baz.cn").unwrap(),
            "example.com\nmail.example.org\nfoo.bar\nbaz.cn"
        );
        assert!(normalize_blocked_domains("https://example.com").is_err());
        assert!(normalize_blocked_domains("localhost").is_err());
    }

    #[test]
    fn validates_feed_and_announcement_settings() {
        let existing = HashMap::new();
        let ok = sanitize_updates(
            &json!({
                "feed_page_size": 20,
                "feed_default_sort": "newest",
                "announcement_enabled": true,
                "announcement_text": "  论坛公告  ",
                "announcement_link": "/d/59",
                "announcement_closable": false,
            }),
            &existing,
        )
        .unwrap();
        let map: HashMap<_, _> = ok.into_iter().collect();
        assert_eq!(map.get("feed_page_size").unwrap(), "20");
        assert_eq!(map.get("feed_default_sort").unwrap(), "newest");
        assert_eq!(map.get("announcement_enabled").unwrap(), "1");
        assert_eq!(map.get("announcement_text").unwrap(), "论坛公告");
        assert_eq!(map.get("announcement_link").unwrap(), "/d/59");
        assert_eq!(map.get("announcement_closable").unwrap(), "0");

        assert!(sanitize_updates(&json!({ "feed_page_size": 2 }), &existing).is_err());
        assert!(sanitize_updates(&json!({ "feed_default_sort": "random" }), &existing).is_err());
        assert!(sanitize_updates(&json!({ "announcement_link": "javascript:alert(1)" }), &existing).is_err());
        assert!(sanitize_updates(&json!({ "announcement_link": "//evil.example" }), &existing).is_err());
    }

    #[test]
    fn public_json_hides_guard_settings() {
        let mut map = HashMap::new();
        map.insert("register_blocked_domains".into(), "secret.example".into());
        map.insert("festival_mode".into(), "terms".into());
        let public = public_json(&map);
        assert_eq!(public.get("festival_mode").unwrap(), "terms");
        assert!(public.get("register_blocked_domains").is_none());
        assert!(public.get("register_email_guard_enabled").is_none());
        let admin = admin_json(&map);
        assert_eq!(admin.get("register_blocked_domains").unwrap(), "secret.example");
    }
}