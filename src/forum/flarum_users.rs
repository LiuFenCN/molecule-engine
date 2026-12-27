//! Flarum 用户全量迁移（用于把原站账号与历史作者身份平滑认领到分子引擎）。
//!
//! 数据来源二选一：
//! - `--json-file`：离线 JSON（数组或 `{ "users": [...] }`），适合从原站导出后审计；
//! - `--mysql-env`：从环境变量读取 MySQL 连接串，直接读取原站 `users` 表（只读）。
//!
//! 导入完成后，原 Flarum 用户的 bcrypt 密码哈希直接写入 `users.json`；首次成功登录
//! 时由 `UserStore::authenticate` 静默升级为 argon2。论坛历史作者通过
//! `forum_users.auth_user_id` 绑定到引擎账号，原帖子和楼层归属保持不变。
use super::*;
use crate::user::{ImportedUser, UserStore};
use serde_json::Value;
use sqlx::Row;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawFlarumUser {
    pub id: i64,
    pub username: String,
    pub email: String,
    pub password: String,
    pub display_name: String,
    pub avatar_url: String,
    pub bio: String,
    /// Unix 秒；0 表示原站没有可用时间
    pub joined_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct FlarumUsersImportSummary {
    pub source_users: usize,
    pub account_inserted: usize,
    pub account_updated: usize,
    pub account_linked: usize,
    pub account_skipped: usize,
    pub forum_bound: usize,
    pub forum_created: usize,
    pub forum_merged: usize,
    pub forum_already_bound: usize,
    pub forum_conflicts: usize,
    pub skipped_names: Vec<String>,
    pub conflict_names: Vec<String>,
}

fn as_string(v: &Value, keys: &[&str]) -> String {
    for key in keys {
        if let Some(s) = v.get(*key).and_then(Value::as_str) {
            return s.to_string();
        }
        if let Some(n) = v.get(*key).and_then(Value::as_i64) {
            return n.to_string();
        }
    }
    String::new()
}

fn as_i64(v: &Value, keys: &[&str]) -> i64 {
    for key in keys {
        if let Some(x) = v.get(*key) {
            if let Some(n) = x.as_i64() {
                return n;
            }
            if let Some(s) = x.as_str() {
                if let Ok(n) = s.trim().parse::<i64>() {
                    return n;
                }
            }
        }
    }
    0
}

fn parse_joined_at(v: &Value) -> i64 {
    for key in ["joined_at", "joinedAt", "join_time", "joinTime"] {
        let Some(x) = v.get(key) else { continue };
        if let Some(n) = x.as_i64() {
            return n;
        }
        if let Some(s) = x.as_str() {
            let s = s.trim();
            if s.is_empty() {
                continue;
            }
            if let Ok(n) = s.parse::<i64>() {
                return n;
            }
            if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
                return dt.timestamp();
            }
            if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S") {
                return naive.and_utc().timestamp();
            }
            if let Ok(date) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
                return date.and_hms_opt(0, 0, 0).map(|d| d.and_utc().timestamp()).unwrap_or(0);
            }
        }
    }
    0
}

/// 解析离线 JSON。支持数组或 `{ "users": [...] }`，字段同时接受 snake_case / camelCase。
pub fn parse_users_json(raw: &str) -> crate::Result<Vec<RawFlarumUser>> {
    let root: Value = serde_json::from_str(raw)
        .map_err(|e| crate::Error::Config(format!("Flarum 用户 JSON 解析失败: {e}")))?;
    let items = match &root {
        Value::Array(arr) => arr.clone(),
        Value::Object(obj) => obj
            .get("users")
            .and_then(Value::as_array)
            .cloned()
            .ok_or_else(|| crate::Error::Config("JSON 顶层需为用户数组或包含 users 数组".to_string()))?,
        _ => {
            return Err(crate::Error::Config(
                "JSON 顶层需为用户数组或包含 users 数组".to_string(),
            ));
        }
    };
    let mut out = Vec::with_capacity(items.len());
    for (idx, v) in items.iter().enumerate() {
        let id = as_i64(v, &["id"]);
        let username = as_string(v, &["username", "user_name"]).trim().to_string();
        let email = as_string(v, &["email"]).trim().to_string();
        let password = as_string(v, &["password", "password_hash", "passwordHash"]);
        if id <= 0 || username.is_empty() || email.is_empty() || password.is_empty() {
            return Err(crate::Error::Config(format!(
                "第 {} 位 Flarum 用户缺少 id/username/email/password 之一",
                idx + 1
            )));
        }
        out.push(RawFlarumUser {
            id,
            username,
            email,
            password,
            display_name: as_string(v, &["display_name", "displayName"]),
            avatar_url: as_string(v, &["avatar_url", "avatarUrl"]),
            bio: as_string(v, &["bio"]),
            joined_at: parse_joined_at(v),
        });
    }
    Ok(out)
}

/// 只读读取原站 MySQL `users` 表。表名可带 Flarum 前缀（仅允许字母数字下划线）。
pub async fn fetch_users_from_mysql(
    database_url: &str,
    table_prefix: &str,
) -> crate::Result<Vec<RawFlarumUser>> {
    let prefix = table_prefix.trim();
    if !prefix.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(crate::Error::Config(
            "表前缀只能包含字母、数字、下划线".to_string(),
        ));
    }
    let table = format!("{prefix}users");
    let pool = sqlx::mysql::MySqlPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(15))
        .connect(database_url)
        .await
        .map_err(|e| crate::Error::Http(format!("连接 Flarum MySQL 失败: {e}")))?;

    let col_rows = sqlx::query(&format!("SHOW COLUMNS FROM `{table}`"))
        .fetch_all(&pool)
        .await
        .map_err(|e| crate::Error::Http(format!("读取 Flarum 用户表结构失败: {e}")))?;
    let cols: HashSet<String> = col_rows
        .iter()
        .filter_map(|r| r.try_get::<String, _>("Field").ok())
        .collect();
    for required in ["id", "username", "email", "password"] {
        if !cols.contains(required) {
            return Err(crate::Error::Http(format!(
                "Flarum 用户表缺少必需列 {required}（当前表: {table}）"
            )));
        }
    }
    let display_col = if cols.contains("display_name") {
        "COALESCE(display_name, '')"
    } else if cols.contains("nickname") {
        // 旧站 Flarum 定制表用 nickname 保存展示名
        "COALESCE(nickname, '')"
    } else {
        "''"
    };
    let avatar_col = if cols.contains("avatar_url") {
        "COALESCE(avatar_url, '')"
    } else {
        "''"
    };
    let bio_col = if cols.contains("bio") { "COALESCE(bio, '')" } else { "''" };
    let joined_col = if cols.contains("joined_at") {
        "CAST(COALESCE(UNIX_TIMESTAMP(joined_at), 0) AS SIGNED)"
    } else {
        "0"
    };
    let sql = format!(
        "SELECT CAST(id AS SIGNED) AS id, username, email, password, \
         {display_col} AS display_name, {avatar_col} AS avatar_url, {bio_col} AS bio, \
         {joined_col} AS joined_ts FROM `{table}` ORDER BY id ASC"
    );
    let rows = sqlx::query(&sql)
        .fetch_all(&pool)
        .await
        .map_err(|e| crate::Error::Http(format!("读取 Flarum 用户失败: {e}")))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let id: i64 = row.try_get("id").unwrap_or(0);
        let username: String = row.try_get("username").unwrap_or_default();
        let email: String = row.try_get("email").unwrap_or_default();
        let password: String = row.try_get("password").unwrap_or_default();
        if id <= 0 || username.trim().is_empty() || email.trim().is_empty() || password.is_empty() {
            continue;
        }
        out.push(RawFlarumUser {
            id,
            username: username.trim().to_string(),
            email: email.trim().to_string(),
            password,
            display_name: row.try_get::<String, _>("display_name").unwrap_or_default(),
            avatar_url: row.try_get::<String, _>("avatar_url").unwrap_or_default(),
            bio: row.try_get::<String, _>("bio").unwrap_or_default(),
            joined_at: row.try_get::<i64, _>("joined_ts").unwrap_or(0),
        });
    }
    pool.close().await;
    Ok(out)
}

/// 把 Flarum 用户写入 `users.json` 并把论坛历史作者绑定到对应引擎账号。
pub async fn import_flarum_users(
    forum_store: &ForumStore,
    data_dir: &Path,
    raw_users: Vec<RawFlarumUser>,
) -> crate::Result<FlarumUsersImportSummary> {
    let mut summary = FlarumUsersImportSummary {
        source_users: raw_users.len(),
        ..Default::default()
    };
    let user_store = UserStore::new(data_dir);
    let incoming: Vec<ImportedUser> = raw_users
        .iter()
        .map(|u| {
            // 原站存在没有邮箱的历史账号（例如 id=5 QAQ）：这类账号仍要能凭原用户名与原密码登录，
            // 用保留域名 .invalid 生成不可投递的占位邮箱，避免被全局账号校验跳过。
            let email = if u.email.contains('@') {
                u.email.clone()
            } else {
                format!("flarum-{}@flarum.invalid", u.id)
            };
            ImportedUser {
            id: format!("flarum-{}", u.id),
            username: u.username.clone(),
            display_name: if u.display_name.trim().is_empty() {
                u.username.clone()
            } else {
                u.display_name.clone()
            },
            email,
            password_hash: u.password.clone(),
            created_at: u.joined_at,
            bio: (!u.bio.trim().is_empty()).then(|| u.bio.clone()),
            avatar: (!u.avatar_url.trim().is_empty()).then(|| u.avatar_url.clone()),
        }
        })
        .collect();

    let account_summary = user_store.import_users(incoming).await?;
    summary.account_inserted = account_summary.inserted;
    summary.account_updated = account_summary.updated;
    summary.account_linked = account_summary.linked;
    summary.account_skipped = account_summary.skipped;
    summary.skipped_names.extend(account_summary.skipped_names);

    let mut links_by_imported: HashMap<String, String> = HashMap::new();
    for link in &account_summary.links {
        links_by_imported.insert(link.imported_id.clone(), link.user_id.clone());
    }

    for u in &raw_users {
        let candidate_id = format!("flarum-{}", u.id);
        let Some(engine_user_id) = links_by_imported.get(&candidate_id) else {
            continue;
        };
        let profile = ImportedForumProfile {
            username: u.username.clone(),
            display_name: u.display_name.clone(),
            avatar_url: u.avatar_url.clone(),
            bio: u.bio.clone(),
            join_time: if u.joined_at > 0 {
                chrono::DateTime::from_timestamp(u.joined_at, 0)
                    .map(|d| d.to_rfc3339())
                    .unwrap_or_default()
            } else {
                String::new()
            },
        };
        match forum_store
            .bind_imported_identity(u.id, engine_user_id, Some(&profile))
            .await
        {
            Ok(BindOutcome::Bound) => summary.forum_bound += 1,
            Ok(BindOutcome::Created) => summary.forum_created += 1,
            Ok(BindOutcome::Merged) => summary.forum_merged += 1,
            Ok(BindOutcome::AlreadyBound) => summary.forum_already_bound += 1,
            Err(WriteError::Conflict(msg)) => {
                summary.forum_conflicts += 1;
                summary.conflict_names.push(format!("{}（{}）", u.username, msg));
            }
            Err(e) => return Err(crate::Error::Internal(e.to_string())),
        }
    }
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_json_and_time_formats() {
        let users = parse_users_json(
            r#"[
              {"id":7,"username":"alice","email":"a@example.com","password":"$2y$x","displayName":"小爱","joinedAt":"2025-01-02 03:04:05"},
              {"id":"8","username":"bob","email":"b@example.com","password":"$2y$y","joined_at":1760000000}
            ]"#,
        )
        .unwrap();
        assert_eq!(users.len(), 2);
        assert_eq!(users[0].id, 7);
        assert_eq!(users[0].display_name, "小爱");
        assert_eq!(users[0].joined_at, 1735787045);
        assert_eq!(users[1].id, 8);
        assert_eq!(users[1].joined_at, 1760000000);
        assert!(parse_users_json(r#"{"users":[{"id":1}]}"#).is_err());
    }

    #[test]
    fn join_time_accepts_iso_and_timestamp() {
        let users = parse_users_json(
            r#"[
              {"id":1,"username":"a","email":"a@x.com","password":"h","joined_at":"2025-01-02T03:04:05Z"},
              {"id":2,"username":"b","email":"b@x.com","password":"h","joined_at":"1700000000"}
            ]"#,
        )
        .unwrap();
        assert!(users[0].joined_at > 0);
        assert_eq!(users[1].joined_at, 1700000000);
    }
}