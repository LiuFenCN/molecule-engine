//! 论坛公共聊天室（从旧站 Neon Chat 的“主群”适配而来）。
//!
//! 旧站聊天室只有一个房间（`catcg_bbsneonchat_chats.id=1`，标题“主群”），
//! 这里沿用单房间模型：消息存入 `forum_chat_messages`，支持读取、发送、
//! 作者/管理员编辑与软删除，以及聊天图片上传（界面仍使用旧站 `[img]...[/img]` 文本格式）。
use super::{now_iso, row_to_user, ForumStore, ForumUser, WriteError};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{QueryBuilder, Row, Sqlite, SqlitePool};
use std::collections::HashMap;

pub const MAX_CHAT_MESSAGE_CHARS: usize = 500;
pub const MAX_CHAT_IMAGE_BYTES: usize = 5 * 1024 * 1024;
pub const CHAT_LIST_LIMIT: i64 = 80;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChatMessage {
    pub id: i64,
    pub content: String,
    pub created_at: String,
    pub created_at_ts: i64,
    #[serde(default)]
    pub edited_at: String,
    pub user: ForumUser,
}

/// 初始化聊天室表结构（幂等）。
pub async fn init_chat_schema(pool: &SqlitePool) -> crate::Result<()> {
    let statements = [
        "CREATE TABLE IF NOT EXISTS forum_chat_messages (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL DEFAULT 0,
            content TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT '',
            created_at_ts INTEGER NOT NULL DEFAULT 0,
            edited_at TEXT NOT NULL DEFAULT '',
            deleted_by INTEGER,
            deleted_at TEXT NOT NULL DEFAULT '',
            ip_address TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_chat_messages_id ON forum_chat_messages(id)",
        "CREATE INDEX IF NOT EXISTS idx_forum_chat_messages_user ON forum_chat_messages(user_id, id DESC)",
    ];
    for sql in statements {
        sqlx::query(sql).execute(pool).await?;
    }
    Ok(())
}

fn validate_chat_content(content: &str) -> Result<String, WriteError> {
    let text = content.trim();
    if text.is_empty() {
        return Err(WriteError::BadRequest("消息内容不能为空".to_string()));
    }
    let chars = text.chars().count();
    if chars > MAX_CHAT_MESSAGE_CHARS {
        return Err(WriteError::BadRequest(format!(
            "消息最多 {MAX_CHAT_MESSAGE_CHARS} 个字符"
        )));
    }
    Ok(text.to_string())
}

async fn attach_users(pool: &SqlitePool, items: &mut [ChatMessage]) -> Result<(), sqlx::Error> {
    let mut ids: Vec<i64> = items.iter().map(|m| m.user.id).filter(|id| *id > 0).collect();
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        return Ok(());
    }
    let mut qb: QueryBuilder<Sqlite> = QueryBuilder::new(
        "SELECT id AS u_id, username AS u_username, display_name AS u_display_name,
                avatar_url AS u_avatar_url, bio AS u_bio, points AS u_points,
                level AS u_level, exp AS u_exp, catcoins AS u_catcoins
         FROM forum_users WHERE id IN (",
    );
    {
        let mut sep = qb.separated(", ");
        for id in &ids {
            sep.push_bind(*id);
        }
    }
    qb.push(")");
    let rows = qb.build().fetch_all(pool).await?;
    let equipped = super::economy::equipped_map(pool, &ids)
        .await
        .unwrap_or_default();
    let mut map: HashMap<i64, ForumUser> = HashMap::new();
    for row in &rows {
        // row_to_user 的内部列名约定是 `{prefix}_xxx`，这里查询时已别名成 u_*。
        let mut user = row_to_user(row, "u");
        if user.id > 0 {
            user.equipped = equipped.get(&user.id).cloned().unwrap_or_default();
            map.insert(user.id, user);
        }
    }
    for m in items.iter_mut() {
        if let Some(user) = map.get(&m.user.id) {
            m.user = user.clone();
        }
    }
    Ok(())
}

fn row_to_chat_message(row: &sqlx::sqlite::SqliteRow) -> ChatMessage {
    let user_id: i64 = row.try_get("user_id").unwrap_or(0);
    ChatMessage {
        id: row.try_get("id").unwrap_or(0),
        content: row.try_get("content").unwrap_or_default(),
        created_at: row.try_get("created_at").unwrap_or_default(),
        created_at_ts: row.try_get("created_at_ts").unwrap_or(0),
        edited_at: row.try_get("edited_at").unwrap_or_default(),
        user: ForumUser {
            id: user_id,
            ..Default::default()
        },
    }
}

async fn load_message_by_id(pool: &SqlitePool, id: i64) -> Result<ChatMessage, WriteError> {
    let row = sqlx::query("SELECT * FROM forum_chat_messages WHERE id = ? AND deleted_by IS NULL")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|e| WriteError::Internal(format!("读取聊天消息失败: {e}")))?
        .ok_or_else(|| WriteError::NotFound("消息不存在或已撤回".to_string()))?;
    let mut msg = row_to_chat_message(&row);
    attach_users(pool, std::slice::from_mut(&mut msg))
        .await
        .map_err(|e| WriteError::Internal(format!("读取聊天用户失败: {e}")))?;
    Ok(msg)
}

impl ForumStore {
    /// 读取主群消息。`after_id > 0` 时只返回该 id 之后的新消息（轮询用）；
    /// 否则返回最近 `limit` 条（按时间正序）。
    pub async fn list_chat_messages(
        &self,
        after_id: i64,
        limit: i64,
    ) -> Result<Vec<ChatMessage>, WriteError> {
        let pool = self
            .pool()
            .await
            .map_err(|e| WriteError::Internal(format!("打开论坛数据库失败: {e}")))?;
        let limit = limit.clamp(1, 100);
        let rows = if after_id > 0 {
            sqlx::query(
                "SELECT * FROM forum_chat_messages
                 WHERE id > ? AND deleted_by IS NULL
                 ORDER BY id ASC LIMIT ?",
            )
            .bind(after_id)
            .bind(limit)
            .fetch_all(&pool)
            .await
            .map_err(|e| WriteError::Internal(format!("读取聊天消息失败: {e}")))?
        } else {
            sqlx::query(
                "SELECT * FROM (
                    SELECT * FROM forum_chat_messages
                    WHERE deleted_by IS NULL
                    ORDER BY id DESC LIMIT ?
                 ) ORDER BY id ASC",
            )
            .bind(limit)
            .fetch_all(&pool)
            .await
            .map_err(|e| WriteError::Internal(format!("读取聊天消息失败: {e}")))?
        };
        let mut items: Vec<ChatMessage> = rows.iter().map(row_to_chat_message).collect();
        attach_users(&pool, &mut items)
            .await
            .map_err(|e| WriteError::Internal(format!("读取聊天用户失败: {e}")))?;
        Ok(items)
    }

    /// 发送一条主群消息。发送者必须已登录（由 API 层校验）。
    pub async fn post_chat_message(
        &self,
        user_id: i64,
        content: &str,
        ip_address: &str,
    ) -> Result<ChatMessage, WriteError> {
        if user_id <= 0 {
            return Err(WriteError::Forbidden("请先登录后再发言".to_string()));
        }
        let text = validate_chat_content(content)?;
        let pool = self
            .pool()
            .await
            .map_err(|e| WriteError::Internal(format!("打开论坛数据库失败: {e}")))?;
        // 简单防刷：同一用户 0.8 秒内不能连发两条。
        let now_ts = chrono::Utc::now().timestamp();
        let last_ts: Option<i64> =
            sqlx::query_scalar("SELECT created_at_ts FROM forum_chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT 1")
                .bind(user_id)
                .fetch_optional(&pool)
                .await
                .unwrap_or(None);
        if let Some(last) = last_ts {
            if now_ts - last < 1 {
                return Err(WriteError::BadRequest("发送太快了，请稍后再试".to_string()));
            }
        }
        let now = now_iso();
        let ip = ip_address.chars().take(64).collect::<String>();
        let res = sqlx::query(
            "INSERT INTO forum_chat_messages
                (user_id, content, created_at, created_at_ts, ip_address)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(user_id)
        .bind(&text)
        .bind(&now)
        .bind(now_ts)
        .bind(&ip)
        .execute(&pool)
        .await
        .map_err(|e| WriteError::Internal(format!("发送聊天消息失败: {e}")))?;
        load_message_by_id(&pool, res.last_insert_rowid()).await
    }

    /// 编辑消息：作者本人或管理员可编辑。
    pub async fn edit_chat_message(
        &self,
        message_id: i64,
        actor_id: i64,
        can_moderate: bool,
        content: &str,
    ) -> Result<ChatMessage, WriteError> {
        let text = validate_chat_content(content)?;
        let pool = self
            .pool()
            .await
            .map_err(|e| WriteError::Internal(format!("打开论坛数据库失败: {e}")))?;
        let owner: Option<i64> =
            sqlx::query_scalar("SELECT user_id FROM forum_chat_messages WHERE id = ? AND deleted_by IS NULL")
                .bind(message_id)
                .fetch_optional(&pool)
                .await
                .map_err(|e| WriteError::Internal(format!("读取聊天消息失败: {e}")))?;
        let Some(owner_id) = owner else {
            return Err(WriteError::NotFound("消息不存在或已撤回".to_string()));
        };
        if owner_id != actor_id && !can_moderate {
            return Err(WriteError::Forbidden("只能编辑自己的消息".to_string()));
        }
        sqlx::query("UPDATE forum_chat_messages SET content = ?, edited_at = ? WHERE id = ?")
            .bind(&text)
            .bind(now_iso())
            .bind(message_id)
            .execute(&pool)
            .await
            .map_err(|e| WriteError::Internal(format!("编辑聊天消息失败: {e}")))?;
        load_message_by_id(&pool, message_id).await
    }

    /// 撤回/删除消息：作者本人或管理员可操作（软删除，保留审计记录）。
    pub async fn delete_chat_message(
        &self,
        message_id: i64,
        actor_id: i64,
        can_moderate: bool,
    ) -> Result<(), WriteError> {
        let pool = self
            .pool()
            .await
            .map_err(|e| WriteError::Internal(format!("打开论坛数据库失败: {e}")))?;
        let owner: Option<i64> =
            sqlx::query_scalar("SELECT user_id FROM forum_chat_messages WHERE id = ? AND deleted_by IS NULL")
                .bind(message_id)
                .fetch_optional(&pool)
                .await
                .map_err(|e| WriteError::Internal(format!("读取聊天消息失败: {e}")))?;
        let Some(owner_id) = owner else {
            return Err(WriteError::NotFound("消息不存在或已撤回".to_string()));
        };
        if owner_id != actor_id && !can_moderate {
            return Err(WriteError::Forbidden("只能撤回自己的消息".to_string()));
        }
        sqlx::query("UPDATE forum_chat_messages SET deleted_by = ?, deleted_at = ? WHERE id = ?")
            .bind(actor_id)
            .bind(now_iso())
            .bind(message_id)
            .execute(&pool)
            .await
            .map_err(|e| WriteError::Internal(format!("撤回聊天消息失败: {e}")))?;
        Ok(())
    }
}

/// 校验聊天图片：PNG/JPG/GIF/WebP，≤5MB，像素不超过 4096×4096；返回 (扩展名, SHA-256)。
pub fn validate_chat_image(data: &[u8]) -> Result<(&'static str, String), &'static str> {
    if data.is_empty() {
        return Err("图片为空");
    }
    if data.len() > MAX_CHAT_IMAGE_BYTES {
        return Err("聊天图片不能超过 5MB");
    }
    let ext = if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "jpg"
    } else if data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a") {
        "gif"
    } else if data.len() >= 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        "webp"
    } else {
        return Err("只支持 PNG / JPG / GIF / WebP 图片");
    };
    let img = image::load_from_memory(data).map_err(|_| "图片内容损坏或无法识别")?;
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 || w > 4096 || h > 4096 {
        return Err("图片尺寸过大（最大 4096×4096）");
    }
    let mut hasher = Sha256::new();
    hasher.update(data);
    Ok((ext, hex::encode(hasher.finalize())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_content_is_trimmed_and_limited() {
        assert_eq!(validate_chat_content("  hi  ").unwrap(), "hi");
        assert!(validate_chat_content("   ").is_err());
        assert!(validate_chat_content(&"a".repeat(MAX_CHAT_MESSAGE_CHARS + 1)).is_err());
    }

    #[test]
    fn chat_image_rejects_unknown_bytes() {
        assert!(validate_chat_image(b"not an image").is_err());
        assert!(validate_chat_image(&[]).is_err());
    }
}