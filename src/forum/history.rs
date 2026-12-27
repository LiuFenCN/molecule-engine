//! 原站历史记录增量迁移：通知 / 经验流水 / 楼中楼关系 / 商城浏览历史。
//!
//! 与 `import-flarum-economy`（整表替换）不同，这里只按主键 `INSERT OR REPLACE`
//! 增量写入缺失的历史记录，不会清空新站上线后产生的数据。
use super::{ForumStore, now_iso};
use serde_json::Value;

#[derive(Debug, Clone, Default)]
pub struct HistoryImportSummary {
    pub notifications: usize,
    pub exp_logs: usize,
    pub reply_parents: usize,
    pub shop_history: usize,
    pub user_stats: usize,
    pub user_quests: usize,
    pub skipped: usize,
}

fn j_str(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn j_opt_i64(v: &Value, key: &str) -> Option<i64> {
    match v.get(key) {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Some(Value::String(s)) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn j_i64(v: &Value, key: &str) -> i64 {
    j_opt_i64(v, key).unwrap_or(0)
}

fn j_truthy(v: &Value, key: &str) -> bool {
    match v.get(key) {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        Some(Value::String(s)) => matches!(s.trim(), "1" | "true" | "TRUE"),
        _ => false,
    }
}

fn norm_ts(v: Option<&Value>) -> String {
    let s = match v {
        Some(Value::String(s)) => s.trim().to_string(),
        _ => String::new(),
    };
    if s.len() == 19 && s.as_bytes().get(10) == Some(&b' ') {
        format!("{}T{}", &s[..10], &s[11..])
    } else {
        s
    }
}

/// 把秒级时间戳从字符串时间解析出来；无法解析时返回 0。
fn parse_ts(iso: &str) -> i64 {
    if iso.is_empty() {
        return 0;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(iso) {
        return dt.timestamp();
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S") {
        return naive.and_utc().timestamp();
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(iso, "%Y-%m-%d %H:%M:%S") {
        return naive.and_utc().timestamp();
    }
    0
}

fn map_notification_kind(raw: &str) -> &str {
    match raw {
        "userMentioned" | "postMentioned" | "mention" => "mention",
        "newPost" | "reply" => "reply",
        "vote" | "like" => "like",
        "levelUpdated" | "level_updated" => "level_updated",
        "quest_done" => "quest_done",
        other => other,
    }
}

fn default_message(kind: &str) -> &'static str {
    match kind {
        "mention" => "在帖子中提到了你",
        "reply" => "回复了你的主题",
        "like" => "赞了你的帖子",
        "level_updated" => "等级提升了",
        "quest_done" => "完成了一个任务",
        _ => "有一条新通知",
    }
}

/// 导入 JSON：`{ notifications, exp_logs, reply_parents, shop_history }`。
pub async fn import_flarum_history_json(
    store: &ForumStore,
    raw: &str,
) -> Result<HistoryImportSummary, crate::Error> {
    let root: Value = serde_json::from_str(raw)
        .map_err(|e| crate::Error::Config(format!("历史数据 JSON 解析失败: {e}")))?;
    let pool = store.pool().await?;
    let mut tx = pool.begin().await?;
    let mut summary = HistoryImportSummary::default();

    for r in root.get("notifications").and_then(Value::as_array).into_iter().flatten() {
        let id = j_i64(r, "id");
        let user_id = j_i64(r, "user_id");
        if id <= 0 || user_id <= 0 {
            summary.skipped += 1;
            continue;
        }
        let exists: i64 = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM forum_users WHERE id = ?)")
            .bind(user_id)
            .fetch_one(&mut *tx)
            .await?;
        if exists == 0 {
            summary.skipped += 1;
            continue;
        }
        let mut post_id = j_opt_i64(r, "post_id").filter(|v| *v > 0);
        let mut discussion_id = j_opt_i64(r, "discussion_id").filter(|v| *v > 0);
        // 兼容直接喂入原站行：subject_id 对帖子类通知是 post id，对其他通知可能是话题/任务 id。
        if post_id.is_none() && discussion_id.is_none() {
            if let Some(subject_id) = j_opt_i64(r, "subject_id").filter(|v| *v > 0) {
                let hit: Option<i64> = sqlx::query_scalar(
                    "SELECT discussion_id FROM forum_posts WHERE id = ? LIMIT 1",
                )
                .bind(subject_id)
                .fetch_optional(&mut *tx)
                .await?;
                if let Some(did) = hit {
                    post_id = Some(subject_id);
                    discussion_id = Some(did);
                } else {
                    let is_disc: i64 = sqlx::query_scalar(
                        "SELECT EXISTS(SELECT 1 FROM forum_discussions WHERE id = ?)",
                    )
                    .bind(subject_id)
                    .fetch_one(&mut *tx)
                    .await?;
                    if is_disc != 0 {
                        discussion_id = Some(subject_id);
                    }
                }
            }
        } else if post_id.is_some() && discussion_id.is_none() {
            if let Some(pid) = post_id {
                discussion_id = sqlx::query_scalar(
                    "SELECT discussion_id FROM forum_posts WHERE id = ? LIMIT 1",
                )
                .bind(pid)
                .fetch_optional(&mut *tx)
                .await?;
            }
        } else if discussion_id.is_some() && post_id.is_none() {
            post_id = j_opt_i64(r, "subject_id").filter(|v| *v > 0);
        }
        let raw_kind = {
            let k = j_str(r, "kind");
            if k.is_empty() { j_str(r, "type") } else { k }
        };
        let kind = map_notification_kind(&raw_kind);
        let mut actor_id = j_i64(r, "actor_user_id");
        if actor_id <= 0 {
            actor_id = j_opt_i64(r, "from_user_id").unwrap_or(0);
        }
        if actor_id <= 0 {
            actor_id = user_id;
        }
        let message = {
            let m = j_str(r, "message");
            if m.is_empty() { default_message(kind).to_string() } else { m }
        };
        let created_at = norm_ts(r.get("created_at"));
        let created_ts = {
            let ts = j_i64(r, "created_at_ts");
            if ts != 0 { ts } else { parse_ts(&created_at) }
        };
        let is_read = if j_truthy(r, "is_read") { 1 } else { 0 };
        sqlx::query(
            "INSERT OR REPLACE INTO forum_notifications
             (id, user_id, actor_user_id, kind, discussion_id, post_id, message, is_read, created_at, created_at_ts)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(user_id)
        .bind(actor_id)
        .bind(kind)
        .bind(discussion_id)
        .bind(post_id)
        .bind(&message)
        .bind(is_read)
        .bind(&created_at)
        .bind(created_ts)
        .execute(&mut *tx)
        .await?;
        summary.notifications += 1;
    }

    for r in root.get("exp_logs").and_then(Value::as_array).into_iter().flatten() {
        let id = j_i64(r, "id");
        let user_id = j_i64(r, "user_id");
        if id <= 0 || user_id <= 0 {
            summary.skipped += 1;
            continue;
        }
        let relationship = match r.get("relationship") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Null) | None => String::new(),
            Some(other) => other.to_string(),
        };
        sqlx::query(
            "INSERT OR REPLACE INTO forum_exp_logs
             (id, user_id, exp, old_exp, new_exp, type, relationship, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(user_id)
        .bind(j_i64(r, "exp"))
        .bind(j_i64(r, "old_exp"))
        .bind(j_i64(r, "new_exp"))
        .bind(j_str(r, "type"))
        .bind(relationship)
        .bind(norm_ts(r.get("created_at")))
        .execute(&mut *tx)
        .await?;
        summary.exp_logs += 1;
    }

    for key in ["reply_parents", "post_parents"] {
        for rp in root.get(key).and_then(Value::as_array).into_iter().flatten() {
            let post_id = j_i64(rp, "post_id");
            let parent_id = {
                let p = j_i64(rp, "parent_post_id");
                if p > 0 { p } else { j_i64(rp, "parent_id") }
            };
            if post_id <= 0 || parent_id <= 0 || post_id == parent_id {
                summary.skipped += 1;
                continue;
            }
            let ok: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM forum_posts p
                   JOIN forum_posts q ON q.id = ?
                   JOIN forum_discussions d1 ON d1.id = p.discussion_id
                   JOIN forum_discussions d2 ON d2.id = q.discussion_id
                  WHERE p.id = ? AND p.discussion_id = q.discussion_id
                    AND d1.is_deleted = 0 AND d2.is_deleted = 0",
            )
            .bind(parent_id)
            .bind(post_id)
            .fetch_one(&mut *tx)
            .await?;
            if ok == 0 {
                summary.skipped += 1;
                continue;
            }
            let created_at = {
                let s = norm_ts(rp.get("created_at"));
                if s.is_empty() { now_iso() } else { s }
            };
            sqlx::query(
                "INSERT INTO forum_post_parents (post_id, parent_post_id, created_at)
                 VALUES (?, ?, ?)
                 ON CONFLICT(post_id) DO UPDATE SET parent_post_id=excluded.parent_post_id",
            )
            .bind(post_id)
            .bind(parent_id)
            .bind(&created_at)
            .execute(&mut *tx)
            .await?;
            summary.reply_parents += 1;
        }
    }

    for r in root.get("shop_history").and_then(Value::as_array).into_iter().flatten() {
        let user_id = j_i64(r, "user_id");
        let discussion_id = j_i64(r, "discussion_id");
        if user_id <= 0 || discussion_id <= 0 {
            summary.skipped += 1;
            continue;
        }
        let id = j_opt_i64(r, "id").filter(|v| *v > 0);
        sqlx::query(
            "INSERT OR REPLACE INTO forum_shop_history (id, user_id, discussion_id, viewed_at)
             VALUES (?, ?, ?, ?)",
        )
        .bind(id)
        .bind(user_id)
        .bind(discussion_id)
        .bind(norm_ts(r.get("viewed_at")))
        .execute(&mut *tx)
        .await?;
        summary.shop_history += 1;
    }

    // 缺失用户的统计行 / 成长任务行：只补不存在的记录，绝不覆盖新站现有数值。
    for r in root.get("user_stats").and_then(Value::as_array).into_iter().flatten() {
        let user_id = j_i64(r, "user_id");
        if user_id <= 0 {
            summary.skipped += 1;
            continue;
        }
        let res = sqlx::query(
            "INSERT OR IGNORE INTO forum_user_stats (user_id, exp, level, points, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(user_id)
        .bind(j_i64(r, "exp"))
        .bind(j_i64(r, "level").max(1))
        .bind(j_i64(r, "points"))
        .bind(norm_ts(r.get("created_at")))
        .bind(norm_ts(r.get("updated_at")))
        .execute(&mut *tx)
        .await?;
        if res.rows_affected() > 0 {
            summary.user_stats += 1;
        }
    }

    for r in root.get("user_quests").and_then(Value::as_array).into_iter().flatten() {
        let user_id = j_i64(r, "user_id");
        let quest_id = {
            let q = j_i64(r, "quest_id");
            if q > 0 { q } else { j_i64(r, "quest_info_id") }
        };
        if user_id <= 0 || quest_id <= 0 {
            summary.skipped += 1;
            continue;
        }
        let res = sqlx::query(
            "INSERT OR IGNORE INTO forum_user_quests
             (id, user_id, quest_id, progress, completed, claimed, period, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(user_id)
        .bind(quest_id)
        .bind(j_i64(r, "progress"))
        .bind(if j_truthy(r, "completed") { 1 } else { 0 })
        .bind(if j_truthy(r, "claimed") { 1 } else { 0 })
        .bind(j_str(r, "period"))
        .bind(norm_ts(r.get("created_at")))
        .bind(norm_ts(r.get("updated_at")))
        .execute(&mut *tx)
        .await?;
        if res.rows_affected() > 0 {
            summary.user_quests += 1;
        }
    }

    tx.commit().await?;
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::Row;

    #[test]
    fn parses_legacy_postgres_style_dates() {
        assert_eq!(parse_ts("2025-01-08T19:11:06"), 1736363466);
        assert_eq!(parse_ts("2025-01-08 19:11:06"), 1736363466);
        assert_eq!(parse_ts("bad"), 0);
    }

    #[test]
    fn maps_old_notification_types() {
        assert_eq!(map_notification_kind("userMentioned"), "mention");
        assert_eq!(map_notification_kind("newPost"), "reply");
        assert_eq!(map_notification_kind("vote"), "like");
        assert_eq!(map_notification_kind("levelUpdated"), "level_updated");
        assert_eq!(map_notification_kind("quest_done"), "quest_done");
    }

    #[tokio::test]
    async fn imports_history_idempotently_without_touching_live_rows() {
        let dir = std::env::temp_dir().join(format!(
            "molecule-engine-history-{}-{}",
            std::process::id(),
            rand::random::<u32>()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = ForumStore::new(&dir);
        let pool = store.pool().await.unwrap();
        sqlx::query("INSERT INTO forum_users (id, username, display_name) VALUES (1, 'a', 'A'), (2, 'b', 'B'), (311, 'lmdk321', 'lmdk321')")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO forum_discussions (id, title, user_id) VALUES (10, 'T', 1)")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO forum_posts (id, discussion_id, number, user_id, content_html, content_text) VALUES (100, 10, 1, 1, '<p>x</p>', 'x'), (101, 10, 2, 2, '<p>y</p>', 'y')")
            .execute(&pool)
            .await
            .unwrap();
        let json = r#"{
          "notifications": [
            {"id": 1, "user_id": 2, "from_user_id": 1, "type": "postMentioned", "subject_id": 101, "data": "{\"replyNumber\":2}", "read_at": null, "created_at": "2025-01-08 19:11:06"},
            {"id": 2, "user_id": 2, "from_user_id": 2, "kind": "quest_done", "message": "完成了任务「初来乍到」", "is_read": 1, "created_at": "2025-12-08 17:04:11"},
            {"id": 3, "user_id": 999, "kind": "reply", "created_at": "2025-12-08 17:04:11"}
          ],
          "exp_logs": [{"id": 1, "user_id": 1, "exp": 10, "old_exp": 0, "new_exp": 10, "type": "forum_quests", "relationship": "{\"quest_id\":3}", "created_at": "2025-01-15 16:57:01"}],
          "reply_parents": [{"post_id": 101, "parent_id": 100, "created_at": "2025-01-08 19:20:00"}],
          "shop_history": [{"id": 5, "user_id": 1, "discussion_id": 10, "viewed_at": "2026-12-03 20:26:08"}]
        }"#;
        let s = import_flarum_history_json(&store, json).await.unwrap();
        assert_eq!(s.notifications, 2);
        assert_eq!(s.skipped, 1);
        assert_eq!(s.exp_logs, 1);
        assert_eq!(s.reply_parents, 1);
        assert_eq!(s.shop_history, 1);
        let row = sqlx::query("SELECT kind, discussion_id, post_id, is_read, created_at_ts FROM forum_notifications WHERE id = 1")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(row.try_get::<String, _>("kind").unwrap(), "mention");
        assert_eq!(row.try_get::<Option<i64>, _>("discussion_id").unwrap(), Some(10));
        assert_eq!(row.try_get::<Option<i64>, _>("post_id").unwrap(), Some(101));
        assert_eq!(row.try_get::<i64, _>("created_at_ts").unwrap(), 1736363466);
        // 再次导入不产生重复
        let s2 = import_flarum_history_json(&store, json).await.unwrap();
        assert_eq!(s2.notifications, 2);
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM forum_notifications").fetch_one(&pool).await.unwrap();
        assert_eq!(count, 2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}