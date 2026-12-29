//! 站点级访问策略：登录方式、开放注册、访客留言。
//!
//! 与全局 `config.toml` 不同，这份策略按站点存放在站点数据目录下的
//! `site_policy.json`（默认站点沿用 `data/`，其余在 `data/sites/<id>/`），
//! 保存后立即生效，无需重启进程；没有文件时按模板给默认值：
//! - blog：个人博客，仅管理员可登录、关闭注册、开放访客留言
//! - forum：社区，开放登录与注册
//! - 其他模板：开放登录与注册，默认不启用文章留言
use crate::config::SiteEntry;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SitePolicy {
    /// "open"：所有注册用户可登录；"admin_only"：仅管理员可登录
    #[serde(default = "default_login_mode")]
    pub login_mode: String,
    #[serde(default = "default_true")]
    pub register_enabled: bool,
    #[serde(default)]
    pub comments_enabled: bool,
}

fn default_login_mode() -> String {
    "open".to_string()
}

fn default_true() -> bool {
    true
}

impl SitePolicy {
    pub fn for_template(template: &str) -> Self {
        match template.trim().to_ascii_lowercase().as_str() {
            "blog" => Self {
                login_mode: "admin_only".to_string(),
                register_enabled: false,
                comments_enabled: true,
            },
            "forum" => Self {
                login_mode: "open".to_string(),
                register_enabled: true,
                comments_enabled: false,
            },
            _ => Self {
                login_mode: "open".to_string(),
                register_enabled: true,
                comments_enabled: false,
            },
        }
    }

    pub fn sanitize(&mut self) {
        if self.login_mode != "open" && self.login_mode != "admin_only" {
            self.login_mode = "open".to_string();
        }
    }
}

pub fn site_data_dir(site: &SiteEntry) -> PathBuf {
    if site.default {
        PathBuf::from("data")
    } else {
        PathBuf::from("data").join("sites").join(&site.id)
    }
}

pub fn policy_path(site: &SiteEntry) -> PathBuf {
    site_data_dir(site).join("site_policy.json")
}

/// 读取站点策略；文件缺失或损坏时回退到模板默认值。
pub fn load(site: &SiteEntry) -> SitePolicy {
    let defaults = SitePolicy::for_template(&site.template);
    let path = policy_path(site);
    let Ok(content) = std::fs::read_to_string(&path) else {
        return defaults;
    };
    match serde_json::from_str::<SitePolicy>(&content) {
        Ok(mut p) => {
            p.sanitize();
            p
        }
        Err(_) => defaults,
    }
}

pub fn save(site: &SiteEntry, policy: &SitePolicy) -> std::io::Result<()> {
    let mut p = policy.clone();
    p.sanitize();
    let json = serde_json::to_string_pretty(&p).unwrap_or_default();
    crate::fs_util::atomic_write(&policy_path(site), &json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blog_defaults_are_personal() {
        let p = SitePolicy::for_template("blog");
        assert_eq!(p.login_mode, "admin_only");
        assert!(!p.register_enabled);
        assert!(p.comments_enabled);
    }

    #[test]
    fn forum_defaults_are_open() {
        let p = SitePolicy::for_template("forum");
        assert_eq!(p.login_mode, "open");
        assert!(p.register_enabled);
    }

    #[test]
    fn invalid_login_mode_falls_back_to_open() {
        let mut p = SitePolicy {
            login_mode: "closed".to_string(),
            register_enabled: false,
            comments_enabled: false,
        };
        p.sanitize();
        assert_eq!(p.login_mode, "open");
    }
}