//! 论坛核心数据层（读模型 + Flarum 导入）。
//!
//! P0 阶段只提供只读浏览与导入：每个站点把论坛数据存放在自己的数据目录下：
//! `data/forum.db`（默认站点）或 `data/sites/<id>/forum.db`（具名站点）。
//! 数据表是通用的讨论/帖子/标签/用户结构，后续发帖、回复、投票等写接口直接复用。
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;

pub mod chat;
pub mod economy;
pub mod flarum;
pub mod flarum_users;
pub mod history;
pub mod register_guard;
pub mod site_settings;
pub mod social;
pub use economy::{
    AchievementQuest, BuyResult, ClaimResult, DailyQuests, Decoration, EconomyImportSummary,
    EconomyMe, EconomyStats, EquipResult, LedgerEntry, QuestCenter, ShopOrder, ShopOrderItem,
    ShopProduct, TipResult,
};

/// 从 Flarum 用户表带入的公开资料，用于认领历史作者时补全论坛身份。
#[derive(Debug, Clone, Default)]
pub struct ImportedForumProfile {
    pub username: String,
    pub display_name: String,
    pub avatar_url: String,
    pub bio: String,
    pub join_time: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BindOutcome {
    /// 历史作者行首次绑定
    Bound,
    /// 历史作者没有公开帖子，新建了论坛身份并绑定
    Created,
    /// 当前账号已有论坛身份，历史作者内容已合并过去
    Merged,
    /// 已绑定（幂等）
    AlreadyBound,
}

impl BindOutcome {
    pub fn as_str(&self) -> &'static str {
        match self {
            BindOutcome::Bound => "bound",
            BindOutcome::Created => "created",
            BindOutcome::Merged => "merged",
            BindOutcome::AlreadyBound => "already_bound",
        }
    }
}

async fn update_forum_profile(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    forum_user_id: i64,
    p: &ImportedForumProfile,
) -> Result<(), sqlx::Error> {
    let username = p.username.trim();
    let display_name = p.display_name.trim();
    let avatar = p.avatar_url.trim();
    let bio = p.bio.trim();
    let join_time = p.join_time.trim();
    sqlx::query(
        "UPDATE forum_users SET
           username = CASE WHEN ? <> '' THEN ? ELSE username END,
           display_name = CASE WHEN ? <> '' THEN ? ELSE display_name END,
           avatar_url = CASE WHEN ? <> '' THEN ? ELSE avatar_url END,
           bio = CASE WHEN ? <> '' THEN ? ELSE bio END,
           join_time = CASE WHEN ? <> '' THEN ? ELSE join_time END
         WHERE id = ?",
    )
    .bind(username).bind(username)
    .bind(display_name).bind(display_name)
    .bind(avatar).bind(avatar)
    .bind(bio).bind(bio)
    .bind(join_time).bind(join_time)
    .bind(forum_user_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForumTag {
    pub id: i64,
    pub name: String,
    pub slug: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub parent_id: Option<i64>,
    #[serde(default)]
    pub position: i64,
    #[serde(default)]
    pub discussion_count: i64,
    #[serde(default)]
    pub children: Vec<ForumTag>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForumUser {
    pub id: i64,
    pub username: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub avatar_url: String,
    #[serde(default)]
    pub bio: String,
    #[serde(default)]
    pub points: i64,
    #[serde(default)]
    pub level: i64,
    #[serde(default)]
    pub exp: i64,
    #[serde(default)]
    pub catcoins: i64,
    #[serde(default)]
    pub join_time: String,
    /// 已装备的装饰：槽位 -> 装饰 id（avatar_frame / head_accessory / name_card）。
    #[serde(default)]
    pub equipped: HashMap<String, i64>,
    /// 旧版 fcl 资历称号（吸收为荣誉展示，不参与新等级计算）。
    #[serde(default)]
    pub legacy_title: String,
    /// 旧版 rank 等荣誉徽章。
    #[serde(default)]
    pub badges: Vec<social::Badge>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DiscussionCard {
    pub id: i64,
    pub title: String,
    pub slug: String,
    #[serde(default)]
    pub excerpt: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub last_posted_at: String,
    #[serde(default)]
    pub comment_count: i64,
    #[serde(default)]
    pub reply_count: i64,
    #[serde(default)]
    pub votes: i64,
    #[serde(default)]
    pub views: i64,
    #[serde(default)]
    pub is_sticky: bool,
    /// 仅在其所属版块页置顶；与全局 is_sticky 互斥，对应旧站 cathi-tag-sticky。
    #[serde(default)]
    pub tag_sticky: bool,
    #[serde(default)]
    pub is_locked: bool,
    #[serde(default)]
    pub has_best_answer: bool,
    /// 当前查看者是否已给这个话题点赞（匿名/未登录为 false）。
    #[serde(default)]
    pub voted: bool,
    /// 当前查看者是否已收藏这个话题（匿名/未登录为 false）。
    #[serde(default)]
    pub bookmarked: bool,
    #[serde(default)]
    pub user: ForumUser,
    #[serde(default)]
    pub last_user: Option<ForumUser>,
    #[serde(default)]
    pub tags: Vec<ForumTag>,
    /// 帖子类型模板：standard / article / serial / gallery / review。
    #[serde(default)]
    pub post_type: String,
    /// 帖子类型专属配置（封面、图集、连载状态等）。
    #[serde(default)]
    pub meta: serde_json::Value,
    /// 关联的评价条目（游戏/影视/软硬件等），详情页内嵌评分区。
    #[serde(default)]
    pub review_subject_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForumPost {
    pub id: i64,
    pub number: i64,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub content_html: String,
    /// 用户自己写的 Markdown 原文（导入的历史帖子为空，编辑时回退到纯文本摘要）。
    #[serde(default)]
    pub content_source: String,
    #[serde(default)]
    pub votes: i64,
    #[serde(default)]
    pub is_first: bool,
    #[serde(default)]
    pub updated_at: String,
    /// 楼层置顶：讨论内单条回复钉到回复区顶部（对应旧站 cathi-reply-pin）。
    #[serde(default)]
    pub is_pinned: bool,
    #[serde(default)]
    pub pinned_at: String,
    /// 当前查看者是否已给这层楼点赞。
    #[serde(default)]
    pub voted: bool,
    #[serde(default)]
    pub user: ForumUser,
    /// 楼中楼：被回复楼层的 id、楼层号与作者昵称。
    #[serde(default)]
    pub reply_to_post_id: Option<i64>,
    #[serde(default)]
    pub reply_to_number: Option<i64>,
    #[serde(default)]
    pub reply_to_author: String,
    /// 楼层角色：reply 普通回复 / chapter 连载章节。
    #[serde(default)]
    pub post_kind: String,
    /// 楼层类型专属信息（章节标题、作者的话等）。
    #[serde(default)]
    pub meta: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForumNotification {
    pub id: i64,
    pub kind: String,
    pub discussion_id: Option<i64>,
    pub post_id: Option<i64>,
    pub message: String,
    pub is_read: bool,
    pub created_at: String,
    pub discussion_title: String,
    pub actor: ForumUser,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForumReport {
    pub id: i64,
    pub target_type: String,
    pub target_id: i64,
    pub discussion_id: Option<i64>,
    pub reason: String,
    pub detail: String,
    pub status: String,
    pub created_at: String,
    pub target_title: String,
    pub target_excerpt: String,
    pub reporter: ForumUser,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForumUserStats {
    pub discussions: i64,
    pub posts: i64,
}

/// 论坛写操作错误：由 API 层映射为 HTTP 状态码与中文提示。
#[derive(Debug)]
pub enum WriteError {
    NotFound(String),
    Forbidden(String),
    Locked,
    BadRequest(String),
    Conflict(String),
    Internal(String),
}

impl std::fmt::Display for WriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            WriteError::NotFound(s)
            | WriteError::Forbidden(s)
            | WriteError::BadRequest(s)
            | WriteError::Conflict(s)
            | WriteError::Internal(s) => f.write_str(s),
            WriteError::Locked => f.write_str("话题已锁定，暂不能回复"),
        }
    }
}

impl From<sqlx::Error> for WriteError {
    fn from(e: sqlx::Error) -> Self {
        WriteError::Internal(e.to_string())
    }
}

impl From<crate::Error> for WriteError {
    fn from(e: crate::Error) -> Self {
        WriteError::Internal(e.to_string())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DiscussionDetail {
    pub discussion: DiscussionCard,
    pub posts: Vec<ForumPost>,
    /// 当前查看者是否已收藏该话题（未登录 false）。
    #[serde(default)]
    pub bookmarked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForumStats {
    pub discussions: i64,
    pub posts: i64,
    pub users: i64,
    pub leaf_tags: i64,
    pub tags: i64,
}

/// 导入器写入的完整快照（导入是原子事务：要么整份替换成功，要么保持旧数据）。
#[derive(Debug, Clone, Default)]
pub struct ForumSnapshot {
    pub tags: Vec<ForumTag>,
    pub users: Vec<ForumUser>,
    pub discussions: Vec<SnapshotDiscussion>,
    pub posts: Vec<SnapshotPost>,
    pub discussion_tags: Vec<(i64, i64)>,
}

#[derive(Debug, Clone, Default)]
pub struct SnapshotDiscussion {
    pub id: i64,
    pub title: String,
    pub slug: String,
    pub excerpt: String,
    pub user_id: i64,
    pub created_at: String,
    pub created_ts: i64,
    pub last_posted_at: String,
    pub last_posted_ts: i64,
    pub last_posted_user_id: i64,
    pub comment_count: i64,
    pub votes: i64,
    pub views: i64,
    pub is_sticky: bool,
    pub tag_sticky: bool,
    pub is_locked: bool,
    pub has_best_answer: bool,
}

#[derive(Debug, Clone, Default)]
pub struct SnapshotPost {
    pub id: i64,
    pub discussion_id: i64,
    pub number: i64,
    pub user_id: i64,
    pub content_html: String,
    pub content_text: String,
    pub created_at: String,
    pub created_ts: i64,
    pub votes: i64,
}

pub struct ForumStore {
    db_path: PathBuf,
    pool: Mutex<Option<SqlitePool>>,
}

impl ForumStore {
    pub fn new(site_data_dir: &Path) -> Self {
        Self {
            db_path: site_data_dir.join("forum.db"),
            pool: Mutex::new(None),
        }
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    async fn pool(&self) -> crate::Result<SqlitePool> {
        let mut guard = self.pool.lock().await;
        if let Some(pool) = guard.as_ref() {
            return Ok(pool.clone());
        }
        if let Some(parent) = self.db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let opts = SqliteConnectOptions::new()
            .filename(&self.db_path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5));
        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .connect_with(opts)
            .await?;
        init_schema(&pool).await?;
        *guard = Some(pool.clone());
        Ok(pool)
    }

    /// 关闭当前连接池并释放 SQLite 文件句柄。
    /// Windows 下覆盖或删除正在使用的 forum.db 前必须调用；之后再访问会按需重新打开数据库。
    pub async fn close_db(&self) {
        let pool = self.pool.lock().await.take();
        if let Some(pool) = pool {
            pool.close().await;
        }
    }

    pub async fn stats(&self) -> crate::Result<ForumStats> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT
               (SELECT COUNT(*) FROM forum_discussions WHERE is_deleted = 0) AS discussions,
               (SELECT COUNT(*) FROM forum_posts p
                  JOIN forum_discussions d ON d.id = p.discussion_id
                 WHERE p.is_deleted = 0 AND d.is_deleted = 0 AND p.is_first = 0) AS posts,
               (SELECT COUNT(*) FROM forum_users) AS users,
               (SELECT COUNT(*) FROM forum_tags) AS tags,
               (SELECT COUNT(*) FROM forum_tags t
                 WHERE NOT EXISTS (SELECT 1 FROM forum_tags c WHERE c.parent_id = t.id)) AS leaf_tags",
        )
        .fetch_one(pool)
        .await?;
        Ok(ForumStats {
            discussions: row.try_get("discussions").unwrap_or(0),
            posts: row.try_get("posts").unwrap_or(0),
            users: row.try_get("users").unwrap_or(0),
            leaf_tags: row.try_get("leaf_tags").unwrap_or(0),
            tags: row.try_get("tags").unwrap_or(0),
        })
    }

    pub async fn tags(&self) -> crate::Result<Vec<ForumTag>> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT id, name, slug, description, color, icon, parent_id, position, discussion_count
             FROM forum_tags ORDER BY position ASC, id ASC",
        )
        .fetch_all(pool)
        .await?;
        Ok(rows
            .iter()
            .map(|row| ForumTag {
                id: row.try_get("id").unwrap_or(0),
                name: row.try_get("name").unwrap_or_default(),
                slug: row.try_get("slug").unwrap_or_default(),
                description: row.try_get("description").unwrap_or_default(),
                color: row.try_get("color").unwrap_or_default(),
                icon: row.try_get("icon").unwrap_or_default(),
                parent_id: row.try_get("parent_id").ok().flatten(),
                position: row.try_get("position").unwrap_or(0),
                discussion_count: row.try_get("discussion_count").unwrap_or(0),
                children: Vec::new(),
            })
            .collect())
    }

    /// 返回按父子关系组装的标签树。
    ///
    /// Flarum 返回的父标签 `discussionCount` 会重复累计子孙标签，直接相加会虚高；
    /// 这里以本地 `forum_discussion_tags` 为准，用递归 CTE 统计每个标签子树下去重后的主题数。
    pub async fn tag_tree(&self) -> crate::Result<Vec<ForumTag>> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut flat = self.tags().await?;
        let rows = sqlx::query(
            "WITH RECURSIVE tree(root_id, node_id) AS (
                 SELECT id, id FROM forum_tags
                 UNION ALL
                 SELECT tree.root_id, f.id FROM forum_tags f
                 JOIN tree ON f.parent_id = tree.node_id
             )
             SELECT tree.root_id AS tag_id,
                    COUNT(DISTINCT CASE WHEN d.id IS NOT NULL THEN dt.discussion_id END) AS n
             FROM tree
             LEFT JOIN forum_discussion_tags dt ON dt.tag_id = tree.node_id
             LEFT JOIN forum_discussions d ON d.id = dt.discussion_id AND d.is_deleted = 0
             GROUP BY tree.root_id",
        )
        .fetch_all(pool)
        .await?;
        let counts: HashMap<i64, i64> = rows
            .iter()
            .map(|r| {
                (
                    r.try_get::<i64, _>("tag_id").unwrap_or_default(),
                    r.try_get::<i64, _>("n").unwrap_or_default(),
                )
            })
            .collect();
        for tag in &mut flat {
            if let Some(n) = counts.get(&tag.id) {
                tag.discussion_count = *n;
            }
        }
        Ok(build_tag_tree(flat))
    }

    /// 常逛标签：按主题数排序的叶子标签。
    pub async fn popular_tags(&self, limit: i64) -> crate::Result<Vec<ForumTag>> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "WITH RECURSIVE tree(root_id, node_id) AS (
                 SELECT id, id FROM forum_tags
                 UNION ALL
                 SELECT tree.root_id, f.id FROM forum_tags f
                 JOIN tree ON f.parent_id = tree.node_id
             ),
             counts AS (
                 SELECT tree.root_id AS tag_id, COUNT(DISTINCT dt.discussion_id) AS n
                 FROM tree
                 JOIN forum_discussion_tags dt ON dt.tag_id = tree.node_id
                 JOIN forum_discussions d ON d.id = dt.discussion_id AND d.is_deleted = 0
                 GROUP BY tree.root_id
             )
             SELECT t.id, t.name, t.slug, t.description, t.color, t.icon,
                    t.parent_id, t.position, counts.n AS discussion_count
             FROM forum_tags t
             JOIN counts ON counts.tag_id = t.id
             WHERE NOT EXISTS (SELECT 1 FROM forum_tags c WHERE c.parent_id = t.id)
               AND counts.n > 0
             ORDER BY counts.n DESC, t.id ASC
             LIMIT ?",
        )
        .bind(limit.max(1))
        .fetch_all(pool)
        .await?;
        Ok(rows.iter().map(row_to_tag).collect())
    }

    async fn tag_descendants(&self, tag_id: i64) -> crate::Result<Vec<i64>> {
        let flat = self.tags().await?;
        let mut children: HashMap<i64, Vec<i64>> = HashMap::new();
        for t in &flat {
            if let Some(p) = t.parent_id {
                children.entry(p).or_default().push(t.id);
            }
        }
        let mut out = Vec::new();
        let mut stack = vec![tag_id];
        while let Some(id) = stack.pop() {
            if out.contains(&id) {
                continue;
            }
            out.push(id);
            if let Some(kids) = children.get(&id) {
                stack.extend(kids.iter().copied());
            }
        }
        Ok(out)
    }

    pub async fn discussions(
        &self,
        tag_id: Option<i64>,
        sort: &str,
        q: Option<&str>,
        page: i64,
        page_size: i64,
        viewer_auth_id: Option<&str>,
        followed_by: Option<i64>,
    ) -> crate::Result<(Vec<DiscussionCard>, i64)> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let tag_ids = match tag_id {
            Some(id) => self.tag_descendants(id).await?,
            None => Vec::new(),
        };
        let keyword = q.map(str::trim).filter(|s| !s.is_empty());
        let followed_tag_ids: Option<Vec<i64>> = match followed_by {
            Some(uid) => {
                let frows = sqlx::query("SELECT tag_id FROM forum_tag_follows WHERE user_id = ?")
                    .bind(uid)
                    .fetch_all(pool)
                    .await?;
                let mut set: HashSet<i64> = HashSet::new();
                for r in frows {
                    if let Ok(tid) = r.try_get::<i64, _>("tag_id") {
                        for did in self.tag_descendants(tid).await? {
                            set.insert(did);
                        }
                        set.insert(tid);
                    }
                }
                let mut ids: Vec<i64> = set.into_iter().collect();
                ids.sort_unstable();
                Some(ids)
            }
            None => None,
        };
        let (mut where_sql, binds) = build_discussion_filter(
            &tag_ids,
            keyword,
            followed_tag_ids.as_deref(),
        );
        where_sql = format!("d.is_deleted = 0 AND ({where_sql})");

        let count_sql = format!("SELECT COUNT(*) AS n FROM forum_discussions d WHERE {where_sql}");
        let mut count_query = sqlx::query(&count_sql);
        for b in &binds {
            count_query = match b {
                Bind::Int(v) => count_query.bind(*v),
                Bind::Text(v) => count_query.bind(v.clone()),
            };
        }
        let total: i64 = count_query
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);

        // 旧站 cathi-tag-sticky：仅当筛选单个标签页（非关注流/非搜索）且使用默认排序时，
        // 版块内置顶（tag_sticky）排在全局置顶之后、普通话题之前；全站首页不参与。
        let tag_sticky_order = if tag_id.is_some() && followed_by.is_none() && keyword.is_none() {
            "d.tag_sticky DESC, "
        } else {
            ""
        };
        let order_sql = match sort {
            "newest" => "d.is_sticky DESC, d.created_at_ts DESC, d.id DESC".to_string(),
            "hot" => "(d.comment_count * 3 + d.votes * 5) DESC, d.last_posted_ts DESC, d.id DESC".to_string(),
            _ => format!("d.is_sticky DESC, {tag_sticky_order}d.last_posted_ts DESC, d.id DESC"),
        };
        let page = page.max(1);
        let limit = page_size.clamp(1, 50);
        let offset = (page - 1) * limit;
        let sql = format!(
            "SELECT d.*, u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins,
                    lu.id AS lu_id, lu.username AS lu_username, lu.display_name AS lu_display_name,
                    lu.avatar_url AS lu_avatar_url, lu.bio AS lu_bio, lu.points AS lu_points,
                    lu.level AS lu_level, lu.exp AS lu_exp, lu.catcoins AS lu_catcoins
             FROM forum_discussions d
             LEFT JOIN forum_users u ON u.id = d.user_id
             LEFT JOIN forum_users lu ON lu.id = d.last_posted_user_id
             WHERE {where_sql}
             ORDER BY {order_sql}
             LIMIT ? OFFSET ?"
        );
        let mut query = sqlx::query(&sql);
        for b in &binds {
            query = match b {
                Bind::Int(v) => query.bind(*v),
                Bind::Text(v) => query.bind(v.clone()),
            };
        }
        let rows = query.bind(limit).bind(offset).fetch_all(pool).await?;
        let mut cards = Vec::with_capacity(rows.len());
        for row in &rows {
            cards.push(self.row_to_card(row, true).await?);
        }
        let mut ids: Vec<i64> = Vec::new();
        for c in &cards {
            ids.push(c.user.id);
            if let Some(lu) = &c.last_user {
                ids.push(lu.id);
            }
        }
        let eq = economy::equipped_map(pool, &ids).await?;
        let ident = social::identity_map(pool, &ids).await.unwrap_or_default();
        for c in &mut cards {
            c.user.equipped = eq.get(&c.user.id).cloned().unwrap_or_default();
            if let Some(i) = ident.get(&c.user.id) {
                c.user.legacy_title = i.legacy_title.clone();
                c.user.badges = i.badges.clone();
            }
            if let Some(lu) = &mut c.last_user {
                lu.equipped = eq.get(&lu.id).cloned().unwrap_or_default();
                if let Some(i) = ident.get(&lu.id) {
                    lu.legacy_title = i.legacy_title.clone();
                    lu.badges = i.badges.clone();
                }
            }
        }
        // 当前登录查看者对这批话题的点赞 / 收藏状态（对应原站 /api/shop/interactions）
        if let Some(auth_id) = viewer_auth_id {
            let ids: Vec<i64> = cards.iter().map(|c| c.id).collect();
            if !ids.is_empty() {
                let placeholders = vec!["?"; ids.len()].join(",");
                let vote_sql = format!(
                    "SELECT discussion_id FROM forum_discussion_votes
                      WHERE auth_user_id = ? AND discussion_id IN ({placeholders})"
                );
                let mut vq = sqlx::query(&vote_sql).bind(auth_id);
                for id in &ids {
                    vq = vq.bind(*id);
                }
                let voted_ids: HashSet<i64> = vq
                    .fetch_all(pool)
                    .await?
                    .iter()
                    .filter_map(|r| r.try_get::<i64, _>("discussion_id").ok())
                    .collect();
                let bm_sql = format!(
                    "SELECT b.discussion_id FROM forum_bookmarks b
                       JOIN forum_users u ON u.id = b.user_id
                      WHERE u.auth_user_id = ? AND b.discussion_id IN ({placeholders})"
                );
                let mut bq = sqlx::query(&bm_sql).bind(auth_id);
                for id in &ids {
                    bq = bq.bind(*id);
                }
                let bm_ids: HashSet<i64> = bq
                    .fetch_all(pool)
                    .await?
                    .iter()
                    .filter_map(|r| r.try_get::<i64, _>("discussion_id").ok())
                    .collect();
                for c in &mut cards {
                    c.voted = voted_ids.contains(&c.id);
                    c.bookmarked = bm_ids.contains(&c.id);
                }
            }
        }
        Ok((cards, total))
    }

    pub async fn hot_discussions(&self, limit: i64) -> crate::Result<Vec<DiscussionCard>> {
        let (cards, _) = self
            .discussions(None, "hot", None, 1, limit.clamp(1, 20), None, None)
            .await?;
        Ok(cards)
    }

    pub async fn discussion(&self, id: i64) -> crate::Result<Option<DiscussionDetail>> {
        self.discussion_for(id, None).await
    }

    /// 站点地图用：返回所有未删除话题的 (id, 最后活跃时间戳)。
    pub async fn sitemap_entries(&self) -> crate::Result<Vec<(i64, i64)>> {
        let pool = self.pool().await?;
        let rows = sqlx::query(
            "SELECT id, last_posted_ts, created_at_ts FROM forum_discussions
             WHERE is_deleted = 0 ORDER BY id ASC",
        )
        .fetch_all(&pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let id: i64 = r.try_get("id").unwrap_or(0);
                let last: i64 = r
                    .try_get::<i64, _>("last_posted_ts")
                    .unwrap_or(0)
                    .max(r.try_get::<i64, _>("created_at_ts").unwrap_or(0));
                (id, last)
            })
            .collect())
    }

    /// 邮件通知状态表（email → status），用于批量通知的断点续发与退信剔除。
    pub async fn email_notice_states(
        &self,
        notice: &str,
    ) -> Result<HashMap<String, String>, WriteError> {
        let pool = self.pool().await.map_err(|e| WriteError::Internal(e.to_string()))?;
        let rows = sqlx::query("SELECT email, status FROM forum_email_notices WHERE notice = ?")
            .bind(notice)
            .fetch_all(&pool)
            .await?;
        let mut out = HashMap::new();
        for r in rows {
            let email: String = r.try_get("email").unwrap_or_default();
            let status: String = r.try_get("status").unwrap_or_default();
            if !email.is_empty() {
                out.insert(email.to_ascii_lowercase(), status);
            }
        }
        Ok(out)
    }

    pub async fn record_email_notice(
        &self,
        email: &str,
        notice: &str,
        status: &str,
        error: &str,
    ) -> Result<(), WriteError> {
        let pool = self.pool().await.map_err(|e| WriteError::Internal(e.to_string()))?;
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query(
            "INSERT INTO forum_email_notices (email, notice, status, error, attempts, updated_at)
             VALUES (?, ?, ?, ?, 1, ?)
             ON CONFLICT(email, notice) DO UPDATE SET
               status = excluded.status,
               error = excluded.error,
               attempts = forum_email_notices.attempts + 1,
               updated_at = excluded.updated_at",
        )
        .bind(email.to_ascii_lowercase())
        .bind(notice)
        .bind(status)
        .bind(error)
        .bind(&now)
        .execute(&pool)
        .await?;
        Ok(())
    }

    /// 读取话题详情，并按查看者（引擎账号 id）填充 `voted` 状态。
    pub async fn discussion_for(
        &self,
        id: i64,
        viewer_auth_id: Option<&str>,
    ) -> crate::Result<Option<DiscussionDetail>> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let sql = "SELECT d.*, u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                          u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                          u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins,
                          lu.id AS lu_id, lu.username AS lu_username, lu.display_name AS lu_display_name,
                          lu.avatar_url AS lu_avatar_url, lu.bio AS lu_bio, lu.points AS lu_points,
                          lu.level AS lu_level, lu.exp AS lu_exp, lu.catcoins AS lu_catcoins
                   FROM forum_discussions d
                   LEFT JOIN forum_users u ON u.id = d.user_id
                   LEFT JOIN forum_users lu ON lu.id = d.last_posted_user_id
                   WHERE d.id = ? AND d.is_deleted = 0";
        let row = sqlx::query(sql).bind(id).fetch_optional(pool).await?;
        let Some(row) = row else { return Ok(None) };
        let mut discussion = self.row_to_card(&row, true).await?;

        let mut disc_voted = false;
        let mut bookmarked = false;
        let mut post_voted: HashSet<i64> = HashSet::new();
        if let Some(auth_id) = viewer_auth_id {
            let bm: i64 = sqlx::query(
                "SELECT COUNT(*) AS n FROM forum_bookmarks b
                   JOIN forum_users u ON u.id = b.user_id
                  WHERE u.auth_user_id = ? AND b.discussion_id = ?",
            )
            .bind(auth_id)
            .bind(id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
            bookmarked = bm > 0;
            disc_voted = sqlx::query(
                "SELECT 1 FROM forum_discussion_votes WHERE discussion_id = ? AND auth_user_id = ?",
            )
            .bind(id)
            .bind(auth_id)
            .fetch_optional(pool)
            .await?
            .is_some();
            let voted_rows = sqlx::query(
                "SELECT pv.post_id FROM forum_post_votes pv
                 JOIN forum_posts p ON p.id = pv.post_id
                 WHERE p.discussion_id = ? AND pv.auth_user_id = ?",
            )
            .bind(id)
            .bind(auth_id)
            .fetch_all(pool)
            .await?;
            for r in &voted_rows {
                if let Ok(pid) = r.try_get::<i64, _>("post_id") {
                    post_voted.insert(pid);
                }
            }
        }
        discussion.voted = disc_voted;

        let post_rows = sqlx::query(
            "SELECT p.*, u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins
             FROM forum_posts p
             LEFT JOIN forum_users u ON u.id = p.user_id
             WHERE p.discussion_id = ? AND p.is_deleted = 0
             ORDER BY p.is_first DESC, p.is_pinned DESC,
                      CASE WHEN p.is_pinned = 1 THEN p.pinned_at END DESC,
                      p.number ASC, p.id ASC",
        )
        .bind(id)
        .fetch_all(pool)
        .await?;
        let mut posts: Vec<ForumPost> = post_rows
            .iter()
            .map(|row| {
                let pid: i64 = row.try_get("id").unwrap_or(0);
                ForumPost {
                    id: pid,
                    number: row.try_get("number").unwrap_or(1),
                    created_at: row.try_get("created_at").unwrap_or_default(),
                    content_html: row.try_get("content_html").unwrap_or_default(),
                    content_source: row.try_get("content_source").unwrap_or_default(),
                    votes: row.try_get("votes").unwrap_or(0),
                    voted: post_voted.contains(&pid),
                    is_first: row.try_get::<i64, _>("is_first").unwrap_or(0) != 0,
                    updated_at: row.try_get("updated_at").unwrap_or_default(),
                    is_pinned: row.try_get::<i64, _>("is_pinned").unwrap_or(0) != 0,
                    pinned_at: row.try_get("pinned_at").unwrap_or_default(),
                    user: row_to_user(row, "u"),
                    reply_to_post_id: None,
                    reply_to_number: None,
                    reply_to_author: String::new(),
                    post_kind: {
                        let k: String = row.try_get("post_kind").unwrap_or_default();
                        if k.trim().is_empty() { "reply".to_string() } else { k }
                    },
                    meta: row.try_get::<String, _>("meta_json")
                        .ok()
                        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                        .filter(|v| v.is_object())
                        .unwrap_or_else(|| serde_json::json!({})),
                }
            })
            .collect();
        let mut ids: Vec<i64> = vec![discussion.user.id];
        if let Some(lu) = &discussion.last_user {
            ids.push(lu.id);
        }
        for p in &posts {
            ids.push(p.user.id);
        }
        let eq = economy::equipped_map(pool, &ids).await?;
        let ident = social::identity_map(pool, &ids).await.unwrap_or_default();
        let apply_ident = |u: &mut ForumUser, ident: &HashMap<i64, social::UserIdentity>| {
            if let Some(i) = ident.get(&u.id) {
                u.legacy_title = i.legacy_title.clone();
                u.badges = i.badges.clone();
            }
        };
        discussion.user.equipped = eq.get(&discussion.user.id).cloned().unwrap_or_default();
        apply_ident(&mut discussion.user, &ident);
        if let Some(lu) = &mut discussion.last_user {
            lu.equipped = eq.get(&lu.id).cloned().unwrap_or_default();
            apply_ident(lu, &ident);
        }
        for p in &mut posts {
            p.user.equipped = eq.get(&p.user.id).cloned().unwrap_or_default();
            apply_ident(&mut p.user, &ident);
        }
        let post_ids: Vec<i64> = posts.iter().map(|p| p.id).collect();
        let parents = self.post_parents_map(pool, &post_ids).await.unwrap_or_default();
        for p in &mut posts {
            if let Some((pid, num, author)) = parents.get(&p.id) {
                p.reply_to_post_id = Some(*pid);
                p.reply_to_number = Some(*num);
                p.reply_to_author = author.clone();
            }
        }
        Ok(Some(DiscussionDetail { discussion, posts, bookmarked }))
    }

    async fn tags_for_discussion(&self, discussion_id: i64) -> crate::Result<Vec<ForumTag>> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT t.id, t.name, t.slug, t.description, t.color, t.icon,
                    t.parent_id, t.position, t.discussion_count
             FROM forum_tags t
             JOIN forum_discussion_tags dt ON dt.tag_id = t.id
             WHERE dt.discussion_id = ?
             ORDER BY t.position ASC, t.id ASC",
        )
        .bind(discussion_id)
        .fetch_all(pool)
        .await?;
        Ok(rows.iter().map(row_to_tag).collect())
    }

    async fn row_to_card(
        &self,
        row: &sqlx::sqlite::SqliteRow,
        with_tags: bool,
    ) -> crate::Result<DiscussionCard> {
        let id: i64 = row.try_get("id").unwrap_or(0);
        let comment_count: i64 = row.try_get("comment_count").unwrap_or(0);
        let last_user = if row.try_get::<Option<i64>, _>("lu_id").ok().flatten().is_some() {
            Some(row_to_user(row, "lu"))
        } else {
            None
        };
        Ok(DiscussionCard {
            id,
            title: row.try_get("title").unwrap_or_default(),
            slug: row.try_get("slug").unwrap_or_default(),
            excerpt: row.try_get("excerpt").unwrap_or_default(),
            created_at: row.try_get("created_at").unwrap_or_default(),
            last_posted_at: row.try_get("last_posted_at").unwrap_or_default(),
            comment_count,
            reply_count: (comment_count - 1).max(0),
            votes: row.try_get("votes").unwrap_or(0),
            voted: false,
            bookmarked: false,
            views: row.try_get("views").unwrap_or(0),
            is_sticky: row.try_get::<i64, _>("is_sticky").unwrap_or(0) != 0,
            tag_sticky: row.try_get::<i64, _>("tag_sticky").unwrap_or(0) != 0,
            is_locked: row.try_get::<i64, _>("is_locked").unwrap_or(0) != 0,
            has_best_answer: row.try_get::<i64, _>("has_best_answer").unwrap_or(0) != 0,
            user: row_to_user(row, "u"),
            last_user,
            tags: if with_tags {
                self.tags_for_discussion(id).await?
            } else {
                Vec::new()
            },
            post_type: {
                let t: String = row.try_get("post_type").unwrap_or_default();
                normalize_post_type(&t).to_string()
            },
            meta: row.try_get::<String, _>("meta_json")
                .ok()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                .filter(|v| v.is_object())
                .unwrap_or_else(|| serde_json::json!({})),
            review_subject_id: row
                .try_get::<Option<i64>, _>("review_subject_id")
                .ok()
                .flatten()
                .filter(|id| *id > 0),
        })
    }

    /// 登录用户在个人资料页保存昵称/简介/头像后，同步其已绑定的论坛身份。
    /// 仅按 `auth_user_id` 更新，未绑定的历史作者不受影响。
    pub async fn update_bound_profile(
        &self,
        auth_user_id: &str,
        display_name: &str,
        bio: &str,
        avatar_url: &str,
    ) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        sqlx::query(
            "UPDATE forum_users SET
               display_name = CASE WHEN ? <> '' THEN ? ELSE display_name END,
               bio = ?,
               avatar_url = ?
             WHERE auth_user_id = ?",
        )
        .bind(display_name)
        .bind(display_name)
        .bind(bio)
        .bind(avatar_url)
        .bind(auth_user_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    /// 把引擎登录账号映射为论坛身份。只按 `auth_user_id` 关联，绝不按用户名
    /// 认领导入的 Flarum 作者，避免新注册用户冒用历史作者身份。
    pub async fn ensure_engine_user(
        &self,
        auth_user_id: &str,
        username: &str,
        display_name: &str,
        avatar_url: &str,
    ) -> Result<ForumUser, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        if let Some(row) = sqlx::query(
            "SELECT id, username, display_name, avatar_url, bio, points, level, exp, catcoins, join_time
             FROM forum_users WHERE auth_user_id = ?",
        )
        .bind(auth_user_id)
        .fetch_optional(pool)
        .await?
        {
            let mut user = plain_user_from_row(&row);
            let eq = self::economy::equipped_map(pool, &[user.id]).await.unwrap_or_default();
            user.equipped = eq.get(&user.id).cloned().unwrap_or_default();
            if let Some(i) = self::social::identity_map(pool, &[user.id]).await.unwrap_or_default().get(&user.id) {
                user.legacy_title = i.legacy_title.clone();
                user.badges = i.badges.clone();
            }
            return Ok(user);
        }

        let base_raw: String = username
            .chars()
            .filter(|c| !c.is_control() && !c.is_whitespace())
            .collect();
        let base = if base_raw.is_empty() {
            "user".to_string()
        } else {
            base_raw.chars().take(32).collect()
        };
        let mut candidate = base.clone();
        let suffix: String = auth_user_id
            .chars()
            .rev()
            .take(4)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        for attempt in 0..30 {
            let n: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_users WHERE username = ?")
                .bind(&candidate)
                .fetch_one(pool)
                .await?
                .try_get("n")
                .unwrap_or(0);
            if n == 0 {
                break;
            }
            candidate = if attempt == 0 {
                format!("{}_{}", base, if suffix.is_empty() { "u" } else { suffix.as_str() })
            } else {
                format!("{}_{}{}", base, if suffix.is_empty() { "u" } else { suffix.as_str() }, attempt + 1)
            };
        }
        let shown = display_name.trim();
        let shown = if shown.is_empty() { base.as_str() } else { shown };
        let now = now_iso();
        let res = sqlx::query(
            "INSERT INTO forum_users
             (username, display_name, avatar_url, bio, points, level, exp, catcoins, join_time, auth_user_id)
             VALUES (?, ?, ?, '', 0, 0, 0, 0, ?, ?)",
        )
        .bind(&candidate)
        .bind(shown)
        .bind(avatar_url.trim())
        .bind(&now)
        .bind(auth_user_id)
        .execute(pool)
        .await?;
        let id = res.last_insert_rowid();
        self::economy::register_new_user_state(pool, id).await?;
        let row = sqlx::query(
            "SELECT id, username, display_name, avatar_url, bio, points, level, exp, catcoins, join_time
             FROM forum_users WHERE id = ?",
        )
        .bind(id)
        .fetch_one(pool)
        .await?;
        let mut user = plain_user_from_row(&row);
        let eq = self::economy::equipped_map(pool, &[user.id]).await.unwrap_or_default();
        user.equipped = eq.get(&user.id).cloned().unwrap_or_default();
        if let Some(i) = self::social::identity_map(pool, &[user.id]).await.unwrap_or_default().get(&user.id) {
            user.legacy_title = i.legacy_title.clone();
            user.badges = i.badges.clone();
        }
        Ok(user)
    }

    pub async fn forum_user_stats(&self, auth_user_id: &str) -> Result<ForumUserStats, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT
               (SELECT COUNT(*) FROM forum_discussions d
                  JOIN forum_users u ON u.id = d.user_id
                 WHERE u.auth_user_id = ? AND d.is_deleted = 0) AS discussions,
               (SELECT COUNT(*) FROM forum_posts p
                  JOIN forum_discussions d ON d.id = p.discussion_id
                  JOIN forum_users u ON u.id = p.user_id
                 WHERE u.auth_user_id = ? AND p.is_deleted = 0 AND d.is_deleted = 0 AND p.is_first = 0) AS posts",
        )
        .bind(auth_user_id)
        .bind(auth_user_id)
        .fetch_one(pool)
        .await?;
        Ok(ForumUserStats {
            discussions: row.try_get("discussions").unwrap_or(0),
            posts: row.try_get("posts").unwrap_or(0),
        })
    }

    pub async fn bump_views(&self, discussion_id: i64) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        sqlx::query("UPDATE forum_discussions SET views = views + 1 WHERE id = ? AND is_deleted = 0")
            .bind(discussion_id)
            .execute(pool)
            .await?;
        Ok(())
    }

    pub async fn create_discussion(
        &self,
        user_id: i64,
        title: &str,
        content: &str,
        tag_ids: &[i64],
    ) -> Result<i64, WriteError> {
        self.create_discussion_typed(
            user_id,
            title,
            content,
            tag_ids,
            "standard",
            &serde_json::json!({}),
            None,
        )
        .await
    }

    /// 带帖子类型模板与关联评价条目的发帖入口。
    pub async fn create_discussion_typed(
        &self,
        user_id: i64,
        title: &str,
        content: &str,
        tag_ids: &[i64],
        post_type: &str,
        meta: &serde_json::Value,
        review_subject_id: Option<i64>,
    ) -> Result<i64, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let title = validate_title(title)?;
        let content = validate_content(content)?;
        let post_type = normalize_post_type(post_type);
        let clean_meta = sanitize_discussion_meta(post_type, meta)?;
        let review_subject_id = match review_subject_id.filter(|id| *id > 0) {
            Some(id) => {
                let exists: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_review_subjects WHERE id = ?")
                    .bind(id)
                    .fetch_one(pool)
                    .await?
                    .try_get("n")
                    .unwrap_or(0);
                if exists == 0 {
                    return Err(WriteError::BadRequest("关联的评价条目不存在".into()));
                }
                Some(id)
            }
            None => None,
        };
        if post_type == "review" && review_subject_id.is_none() {
            return Err(WriteError::BadRequest("评价帖需要关联一个评价条目".into()));
        }
        let meta_text = clean_meta.to_string();
        let first_post_kind = if post_type == "serial" { "chapter" } else { "reply" };
        let first_post_meta = if post_type == "serial" {
            serde_json::json!({
                "title": clean_meta.get("chapter_title").and_then(|v| v.as_str()).unwrap_or("第 1 章")
            })
            .to_string()
        } else {
            "{}".to_string()
        };
        let tags = validate_leaf_tags(pool, tag_ids).await?;
        let (html, text) = markdown_to_safe_html(&content);
        let now = chrono::Utc::now();
        let iso = now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let ts = now.timestamp();

        let mut tx = pool.begin().await?;
        let res = sqlx::query(
            "INSERT INTO forum_discussions
             (title, slug, excerpt, user_id, created_at, created_at_ts, last_posted_at,
              last_posted_ts, last_posted_user_id, comment_count, votes, views, is_sticky,
              is_locked, has_best_answer, is_deleted, post_type, meta_json, review_subject_id)
             VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0, 0, ?, ?, ?)",
        )
        .bind(&title)
        .bind(excerpt_from_text(&text))
        .bind(user_id)
        .bind(&iso)
        .bind(ts)
        .bind(&iso)
        .bind(ts)
        .bind(user_id)
        .bind(post_type)
        .bind(&meta_text)
        .bind(review_subject_id)
        .execute(&mut *tx)
        .await?;
        let id = res.last_insert_rowid();
        sqlx::query("UPDATE forum_discussions SET slug = ? WHERE id = ?")
            .bind(id.to_string())
            .bind(id)
            .execute(&mut *tx)
            .await?;
        let post_res = sqlx::query(
            "INSERT INTO forum_posts
             (discussion_id, number, user_id, content_html, content_text, content_source, created_at,
              created_at_ts, votes, is_first, updated_at, is_deleted, post_kind, meta_json)
             VALUES (?, 1, ?, ?, ?, ?, ?, ?, 0, 1, '', 0, ?, ?)",
        )
        .bind(id)
        .bind(user_id)
        .bind(&html)
        .bind(&text)
        .bind(&content)
        .bind(&iso)
        .bind(ts)
        .bind(first_post_kind)
        .bind(&first_post_meta)
        .execute(&mut *tx)
        .await?;
        let first_post_id = post_res.last_insert_rowid();
        for tag_id in &tags {
            sqlx::query("INSERT OR IGNORE INTO forum_discussion_tags (discussion_id, tag_id) VALUES (?, ?)")
                .bind(id)
                .bind(*tag_id)
                .execute(&mut *tx)
                .await?;
        }
        create_post_notifications(
            &mut tx,
            user_id,
            id,
            first_post_id,
            &title,
            &content,
            None,
            &iso,
            ts,
        )
        .await?;
        // 关注版块提醒：新话题发布后通知该版块及其上级版块的关注者（同一位用户只提醒一次）
        if !tags.is_empty() {
            let mut notified: HashSet<i64> = HashSet::new();
            let mut visited_tags: HashSet<i64> = HashSet::new();
            let mut queue: Vec<i64> = tags.clone();
            while let Some(tid) = queue.pop() {
                if !visited_tags.insert(tid) {
                    continue;
                }
                let row = sqlx::query(
                    "SELECT name, parent_id FROM forum_tags WHERE id = ?",
                )
                .bind(tid)
                .fetch_optional(&mut *tx)
                .await?;
                let Some(row) = row else { continue; };
                let tag_name: String = row.try_get("name").unwrap_or_default();
                let parent_id: i64 = row
                    .try_get::<Option<i64>, _>("parent_id")
                    .ok()
                    .flatten()
                    .unwrap_or(0);
                if parent_id > 0 {
                    queue.push(parent_id);
                }
                if tag_name.is_empty() {
                    continue;
                }
                let followers: Vec<i64> = sqlx::query(
                    "SELECT user_id FROM forum_tag_follows WHERE tag_id = ? AND user_id <> ?",
                )
                .bind(tid)
                .bind(user_id)
                .fetch_all(&mut *tx)
                .await?
                .iter()
                .filter_map(|r| r.try_get::<i64, _>("user_id").ok())
                .collect();
                for uid in followers {
                    if !notified.insert(uid) {
                        continue;
                    }
                    let message = format!("在版块「{}」发布了新话题：{}", tag_name, title);
                    insert_notification(
                        &mut tx,
                        uid,
                        user_id,
                        "tag_topic",
                        id,
                        first_post_id,
                        &message,
                        &iso,
                        ts,
                    )
                    .await?;
                }
            }
        }
        self::economy::award_post_activity_tx(&mut tx, user_id, &iso).await?;
        tx.commit().await?;
        Ok(id)
    }

    pub async fn create_reply(
        &self,
        discussion_id: i64,
        user_id: i64,
        content: &str,
        can_bypass_lock: bool,
    ) -> Result<(i64, i64), WriteError> {
        self.create_reply_ex(discussion_id, user_id, content, can_bypass_lock, None)
            .await
    }

    /// 带楼中楼回复目标的发帖入口（P2-5）。
    pub async fn create_reply_ex(
        &self,
        discussion_id: i64,
        user_id: i64,
        content: &str,
        can_bypass_lock: bool,
        parent_post_id: Option<i64>,
    ) -> Result<(i64, i64), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT is_locked, is_deleted, title, user_id FROM forum_discussions WHERE id = ?",
        )
        .bind(discussion_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("话题不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("话题不存在".into()));
        }
        if row.try_get::<i64, _>("is_locked").unwrap_or(0) != 0 && !can_bypass_lock {
            return Err(WriteError::Locked);
        }
        let topic_title: String = row.try_get("title").unwrap_or_default();
        let topic_author_id: i64 = row.try_get("user_id").unwrap_or(0);
        let content = validate_content(content)?;
        let (html, text) = markdown_to_safe_html(&content);
        let now = chrono::Utc::now();
        let iso = now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let ts = now.timestamp();

        let mut tx = pool.begin().await?;
        let max_number: i64 = sqlx::query(
            "SELECT COALESCE(MAX(number), 0) AS n FROM forum_posts WHERE discussion_id = ?",
        )
        .bind(discussion_id)
        .fetch_one(&mut *tx)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let number = max_number + 1;
        let res = sqlx::query(
            "INSERT INTO forum_posts
             (discussion_id, number, user_id, content_html, content_text, content_source, created_at,
              created_at_ts, votes, is_first, updated_at, is_deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', 0)",
        )
        .bind(discussion_id)
        .bind(number)
        .bind(user_id)
        .bind(&html)
        .bind(&text)
        .bind(&content)
        .bind(&iso)
        .bind(ts)
        .execute(&mut *tx)
        .await?;
        let post_id = res.last_insert_rowid();
        if let Some(parent_id) = parent_post_id {
            if parent_id > 0 && parent_id != post_id {
                let ok: i64 = sqlx::query(
                    "SELECT COUNT(*) AS n FROM forum_posts WHERE id = ? AND discussion_id = ? AND is_deleted = 0",
                )
                .bind(parent_id)
                .bind(discussion_id)
                .fetch_one(&mut *tx)
                .await?
                .try_get("n")
                .unwrap_or(0);
                if ok == 0 {
                    return Err(WriteError::BadRequest("被回复的楼层不存在".into()));
                }
                sqlx::query(
                    "INSERT INTO forum_post_parents (post_id, parent_post_id, created_at) VALUES (?, ?, ?)
                     ON CONFLICT(post_id) DO UPDATE SET parent_post_id = excluded.parent_post_id",
                )
                .bind(post_id)
                .bind(parent_id)
                .bind(&iso)
                .execute(&mut *tx)
                .await?;
            }
        }
        sqlx::query(
            "UPDATE forum_discussions
                SET comment_count = (SELECT COUNT(*) FROM forum_posts
                                      WHERE discussion_id = ? AND is_deleted = 0),
                    last_posted_at = ?, last_posted_ts = ?, last_posted_user_id = ?
              WHERE id = ?",
        )
        .bind(discussion_id)
        .bind(&iso)
        .bind(ts)
        .bind(user_id)
        .bind(discussion_id)
        .execute(&mut *tx)
        .await?;
        create_post_notifications(
            &mut tx,
            user_id,
            discussion_id,
            post_id,
            &topic_title,
            &content,
            Some(topic_author_id),
            &iso,
            ts,
        )
        .await?;
        self::economy::award_post_activity_tx(&mut tx, user_id, &iso).await?;
        tx.commit().await?;
        Ok((post_id, number))
    }

    /// 连载作品：发布一个新章节（仅作者或版主/管理员可发）。
    pub async fn create_chapter(
        &self,
        discussion_id: i64,
        actor_user_id: i64,
        can_moderate: bool,
        title: &str,
        content: &str,
        note: &str,
    ) -> Result<(i64, i64), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT user_id, is_locked, is_deleted, title, post_type FROM forum_discussions WHERE id = ?",
        )
        .bind(discussion_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("话题不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("话题不存在".into()));
        }
        let owner: i64 = row.try_get("user_id").unwrap_or(0);
        if owner != actor_user_id && !can_moderate {
            return Err(WriteError::Forbidden("只有作品作者可以发布新章节".into()));
        }
        if row.try_get::<i64, _>("is_locked").unwrap_or(0) != 0 && !can_moderate {
            return Err(WriteError::Forbidden("话题已锁定，暂不能更新章节".into()));
        }
        let topic_title: String = row.try_get("title").unwrap_or_default();
        let ptype: String = row.try_get("post_type").unwrap_or_default();
        if normalize_post_type(&ptype) != "serial" {
            return Err(WriteError::BadRequest("只有连载作品可以发布章节".into()));
        }
        let chapter_title = title.trim();
        if chapter_title.is_empty() {
            return Err(WriteError::BadRequest("请填写章节标题".into()));
        }
        if chapter_title.chars().count() > 100 {
            return Err(WriteError::BadRequest("章节标题不能超过 100 个字".into()));
        }
        if chapter_title.chars().any(|c| c.is_control()) {
            return Err(WriteError::BadRequest("章节标题包含不可用字符".into()));
        }
        let note = note.trim();
        if note.chars().count() > 300 {
            return Err(WriteError::BadRequest("作者的话最多 300 字".into()));
        }
        let content = validate_content(content)?;
        let (html, text) = markdown_to_safe_html(&content);
        let now = chrono::Utc::now();
        let iso = now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let ts = now.timestamp();
        let chapter_meta = serde_json::json!({ "title": chapter_title, "note": note }).to_string();
        let mut tx = pool.begin().await?;
        let max_number: i64 = sqlx::query(
            "SELECT COALESCE(MAX(number), 0) AS n FROM forum_posts WHERE discussion_id = ?",
        )
        .bind(discussion_id)
        .fetch_one(&mut *tx)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let number = max_number + 1;
        let res = sqlx::query(
            "INSERT INTO forum_posts
             (discussion_id, number, user_id, content_html, content_text, content_source, created_at,
              created_at_ts, votes, is_first, updated_at, is_deleted, post_kind, meta_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', 0, 'chapter', ?)",
        )
        .bind(discussion_id)
        .bind(number)
        .bind(actor_user_id)
        .bind(&html)
        .bind(&text)
        .bind(&content)
        .bind(&iso)
        .bind(ts)
        .bind(&chapter_meta)
        .execute(&mut *tx)
        .await?;
        let post_id = res.last_insert_rowid();
        sqlx::query(
            "UPDATE forum_discussions
                SET comment_count = (SELECT COUNT(*) FROM forum_posts
                                      WHERE discussion_id = ? AND is_deleted = 0),
                    last_posted_at = ?, last_posted_ts = ?, last_posted_user_id = ?
              WHERE id = ?",
        )
        .bind(discussion_id)
        .bind(&iso)
        .bind(ts)
        .bind(actor_user_id)
        .bind(discussion_id)
        .execute(&mut *tx)
        .await?;
        create_post_notifications(
            &mut tx,
            actor_user_id,
            discussion_id,
            post_id,
            &format!("{} · {}", topic_title, chapter_title),
            &content,
            Some(owner),
            &iso,
            ts,
        )
        .await?;
        self::economy::award_post_activity_tx(&mut tx, actor_user_id, &iso).await?;
        tx.commit().await?;
        Ok((post_id, number))
    }

    /// 更新帖子类型专属配置（如连载状态/简介/封面）；不会更改帖子类型本身。
    pub async fn update_discussion_meta(
        &self,
        discussion_id: i64,
        actor_user_id: i64,
        can_moderate: bool,
        meta: &serde_json::Value,
    ) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT user_id, is_locked, is_deleted, post_type, meta_json FROM forum_discussions WHERE id = ?",
        )
        .bind(discussion_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("话题不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("话题不存在".into()));
        }
        let owner: i64 = row.try_get("user_id").unwrap_or(0);
        if owner != actor_user_id && !can_moderate {
            return Err(WriteError::Forbidden("只能编辑自己的话题".into()));
        }
        if row.try_get::<i64, _>("is_locked").unwrap_or(0) != 0 && !can_moderate {
            return Err(WriteError::Forbidden("话题已锁定，暂不能编辑".into()));
        }
        let ptype: String = row.try_get("post_type").unwrap_or_default();
        let ptype = normalize_post_type(&ptype);
        let old: serde_json::Value = row
            .try_get::<String, _>("meta_json")
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| serde_json::json!({}));
        let mut clean = sanitize_discussion_meta(ptype, meta)?;
        if ptype == "serial" {
            let old_title = old.get("chapter_title").and_then(|v| v.as_str()).unwrap_or("第 1 章");
            if clean.get("chapter_title").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
                if let Some(obj) = clean.as_object_mut() {
                    obj.insert("chapter_title".to_string(), serde_json::json!(old_title));
                }
            }
        }
        sqlx::query("UPDATE forum_discussions SET meta_json = ? WHERE id = ?")
            .bind(clean.to_string())
            .bind(discussion_id)
            .execute(pool)
            .await?;
        Ok(())
    }

    /// 编辑帖子；返回所属话题 id。
    pub async fn edit_post(
        &self,
        post_id: i64,
        actor_user_id: i64,
        can_moderate: bool,
        content: &str,
    ) -> Result<i64, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let content = validate_content(content)?;
        let row = sqlx::query(
            "SELECT p.user_id, p.is_first, p.discussion_id, d.is_deleted, d.is_locked
             FROM forum_posts p JOIN forum_discussions d ON d.id = p.discussion_id
             WHERE p.id = ? AND p.is_deleted = 0",
        )
        .bind(post_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("帖子不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("帖子不存在".into()));
        }
        let owner: i64 = row.try_get("user_id").unwrap_or(0);
        if owner != actor_user_id && !can_moderate {
            return Err(WriteError::Forbidden("只能编辑自己的帖子".into()));
        }
        if row.try_get::<i64, _>("is_locked").unwrap_or(0) != 0 && !can_moderate {
            return Err(WriteError::Forbidden("话题已锁定，暂不能编辑".into()));
        }
        let is_first = row.try_get::<i64, _>("is_first").unwrap_or(0) != 0;
        let discussion_id: i64 = row.try_get("discussion_id").unwrap_or(0);
        let (html, text) = markdown_to_safe_html(&content);
        let iso = now_iso();
        let mut tx = pool.begin().await?;
        sqlx::query(
            "UPDATE forum_posts SET content_html = ?, content_text = ?, content_source = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&html)
        .bind(&text)
        .bind(&content)
        .bind(&iso)
        .bind(post_id)
        .execute(&mut *tx)
        .await?;
        if is_first {
            sqlx::query("UPDATE forum_discussions SET excerpt = ? WHERE id = ?")
                .bind(excerpt_from_text(&text))
                .bind(discussion_id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(discussion_id)
    }

    pub async fn edit_discussion(
        &self,
        discussion_id: i64,
        actor_user_id: i64,
        can_moderate: bool,
        title: Option<&str>,
        tag_ids: Option<&[i64]>,
    ) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT user_id, is_deleted, is_locked FROM forum_discussions WHERE id = ?",
        )
        .bind(discussion_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("话题不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("话题不存在".into()));
        }
        let owner: i64 = row.try_get("user_id").unwrap_or(0);
        if owner != actor_user_id && !can_moderate {
            return Err(WriteError::Forbidden("只能编辑自己的话题".into()));
        }
        if row.try_get::<i64, _>("is_locked").unwrap_or(0) != 0 && !can_moderate {
            return Err(WriteError::Forbidden("话题已锁定，暂不能编辑".into()));
        }
        let new_title = match title {
            Some(t) => Some(validate_title(t)?),
            None => None,
        };
        let new_tags = match tag_ids {
            Some(ids) => Some(validate_leaf_tags(pool, ids).await?),
            None => None,
        };
        let mut tx = pool.begin().await?;
        if let Some(t) = new_title {
            sqlx::query("UPDATE forum_discussions SET title = ? WHERE id = ?")
                .bind(t)
                .bind(discussion_id)
                .execute(&mut *tx)
                .await?;
        }
        if let Some(tags) = new_tags {
            sqlx::query("DELETE FROM forum_discussion_tags WHERE discussion_id = ?")
                .bind(discussion_id)
                .execute(&mut *tx)
                .await?;
            for tag_id in tags {
                sqlx::query("INSERT OR IGNORE INTO forum_discussion_tags (discussion_id, tag_id) VALUES (?, ?)")
                    .bind(discussion_id)
                    .bind(tag_id)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    /// 删除回复（软删除）；返回所属话题 id。
    pub async fn delete_post(
        &self,
        post_id: i64,
        actor_user_id: i64,
        can_moderate: bool,
    ) -> Result<i64, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT p.user_id, p.is_first, p.discussion_id, d.is_deleted, d.is_locked
             FROM forum_posts p JOIN forum_discussions d ON d.id = p.discussion_id
             WHERE p.id = ? AND p.is_deleted = 0",
        )
        .bind(post_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("帖子不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("帖子不存在".into()));
        }
        let owner: i64 = row.try_get("user_id").unwrap_or(0);
        if owner != actor_user_id && !can_moderate {
            return Err(WriteError::Forbidden("只能删除自己的回复".into()));
        }
        if row.try_get::<i64, _>("is_first").unwrap_or(0) != 0 {
            return Err(WriteError::BadRequest("首楼是主题正文，请删除整个主题".into()));
        }
        if row.try_get::<i64, _>("is_locked").unwrap_or(0) != 0 && !can_moderate {
            return Err(WriteError::Forbidden("话题已锁定，暂不能删除回复".into()));
        }
        let discussion_id: i64 = row.try_get("discussion_id").unwrap_or(0);
        let mut tx = pool.begin().await?;
        sqlx::query("UPDATE forum_posts SET is_deleted = 1 WHERE id = ?")
            .bind(post_id)
            .execute(&mut *tx)
            .await?;
        recompute_discussion_reply_state(&mut tx, discussion_id).await?;
        tx.commit().await?;
        Ok(discussion_id)
    }

    pub async fn delete_discussion(
        &self,
        discussion_id: i64,
        actor_user_id: i64,
        can_moderate: bool,
    ) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query("SELECT user_id, is_deleted FROM forum_discussions WHERE id = ?")
            .bind(discussion_id)
            .fetch_optional(pool)
            .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("话题不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("话题不存在".into()));
        }
        let owner: i64 = row.try_get("user_id").unwrap_or(0);
        if owner != actor_user_id && !can_moderate {
            return Err(WriteError::Forbidden("只能删除自己的话题".into()));
        }
        let mut tx = pool.begin().await?;
        sqlx::query("UPDATE forum_discussions SET is_deleted = 1 WHERE id = ?")
            .bind(discussion_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE forum_posts SET is_deleted = 1 WHERE discussion_id = ?")
            .bind(discussion_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// 管理员删除论坛用户：匿名化账号并解绑登录身份，保留历史帖子/回复。
    pub async fn delete_forum_user(
        &self,
        actor_user_id: i64,
        target_user_id: i64,
    ) -> Result<(), WriteError> {
        if actor_user_id == target_user_id {
            return Err(WriteError::Forbidden("不能删除自己的账号".into()));
        }
        if target_user_id == 1 {
            return Err(WriteError::Forbidden("不能删除站点创始管理员".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT username, display_name FROM forum_users WHERE id = ?",
        )
        .bind(target_user_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("用户不存在".into()));
        };
        let username: String = row.try_get("username").unwrap_or_default();
        let display_name: String = row.try_get("display_name").unwrap_or_default();
        if display_name == "已删除用户" || username.starts_with("deleted_") {
            return Err(WriteError::Conflict("该用户已删除".into()));
        }
        let mut tx = pool.begin().await?;
        for sql in [
            "DELETE FROM forum_user_decorations WHERE user_id = ?",
            "DELETE FROM forum_user_equipped WHERE user_id = ?",
            "DELETE FROM forum_user_badges WHERE user_id = ?",
            "DELETE FROM forum_legacy_profiles WHERE user_id = ?",
            "DELETE FROM forum_user_stats WHERE user_id = ?",
            "DELETE FROM forum_user_quests WHERE user_id = ?",
            "DELETE FROM forum_learn_progress WHERE user_id = ?",
            "DELETE FROM forum_tag_follows WHERE user_id = ?",
            "DELETE FROM forum_follows WHERE follower_id = ?",
            "DELETE FROM forum_follows WHERE followee_id = ?",
            "DELETE FROM forum_notifications WHERE user_id = ?",
            "DELETE FROM forum_notifications WHERE actor_user_id = ?",
        ] {
            sqlx::query(sql)
                .bind(target_user_id)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query(
            "UPDATE forum_users SET
               username = ?, display_name = '已删除用户', avatar_url = '', bio = '',
               points = 0, level = 0, exp = 0, catcoins = 0, auth_user_id = NULL
             WHERE id = ?",
        )
        .bind(format!("deleted_{}", target_user_id))
        .bind(target_user_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn moderate_discussion(
        &self,
        discussion_id: i64,
        is_sticky: Option<bool>,
        tag_sticky: Option<bool>,
        is_locked: Option<bool>,
        has_best_answer: Option<bool>,
    ) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT is_sticky, tag_sticky, is_locked, has_best_answer FROM forum_discussions
             WHERE id = ? AND is_deleted = 0",
        )
        .bind(discussion_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("话题不存在".into()));
        };
        let mut sticky = is_sticky.unwrap_or(row.try_get::<i64, _>("is_sticky").unwrap_or(0) != 0);
        let mut tag_sticky_val =
            tag_sticky.unwrap_or(row.try_get::<i64, _>("tag_sticky").unwrap_or(0) != 0);
        // 全局置顶与版块内置顶互斥：打开任意一个会撤销另一个。
        if is_sticky == Some(true) {
            tag_sticky_val = false;
        }
        if tag_sticky == Some(true) {
            sticky = false;
        }
        let locked = is_locked.unwrap_or(row.try_get::<i64, _>("is_locked").unwrap_or(0) != 0);
        let best = has_best_answer
            .unwrap_or(row.try_get::<i64, _>("has_best_answer").unwrap_or(0) != 0);
        sqlx::query(
            "UPDATE forum_discussions SET is_sticky = ?, tag_sticky = ?, is_locked = ?, has_best_answer = ? WHERE id = ?",
        )
        .bind(sticky as i64)
        .bind(tag_sticky_val as i64)
        .bind(locked as i64)
        .bind(best as i64)
        .bind(discussion_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    /// 楼层置顶 / 取消置顶（对应旧站 cathi-reply-pin）。
    pub async fn set_post_pinned(&self, post_id: i64, pinned: bool) -> Result<i64, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT discussion_id, is_first, is_deleted FROM forum_posts WHERE id = ?",
        )
        .bind(post_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("该楼层不存在或已被删除".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("该楼层不存在或已被删除".into()));
        }
        if row.try_get::<i64, _>("is_first").unwrap_or(0) != 0 {
            return Err(WriteError::BadRequest("主题正文不能置顶为回复".into()));
        }
        let discussion_id: i64 = row.try_get("discussion_id").unwrap_or(0);
        let pinned_at = if pinned { now_iso() } else { String::new() };
        sqlx::query("UPDATE forum_posts SET is_pinned = ?, pinned_at = ? WHERE id = ?")
            .bind(pinned as i64)
            .bind(&pinned_at)
            .bind(post_id)
            .execute(pool)
            .await?;
        Ok(discussion_id)
    }

    /* ---------------- 版块快速创建 / 管理（对应旧站 cathi-tagcreate） ---------------- */

    pub async fn create_tag_path(
        &self,
        parent_id: Option<i64>,
        raw: &str,
    ) -> Result<Vec<ForumTag>, WriteError> {
        let raw = raw.trim();
        if raw.is_empty() {
            return Err(WriteError::BadRequest("版块名不能为空".into()));
        }
        let parts: Vec<String> = raw
            .split(|c| c == '/' || c == '／' || c == '\\')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if parts.is_empty() {
            return Err(WriteError::BadRequest("版块名不能为空".into()));
        }
        if parts.len() > 3 {
            return Err(WriteError::BadRequest("版块层级最多 3 级".into()));
        }
        for part in &parts {
            validate_tag_name(part)?;
        }

        let __pool = self.pool().await?;
        let pool = &__pool;
        let palette = [
            "#e7662e", "#ff8040", "#0080c0", "#3776AB", "#74ba43", "#d3748b",
            "#8a6fd4", "#3e9e8f", "#c9973f", "#5b8ac9", "#c9482f", "#207971",
        ];

        let mut current_parent = parent_id;
        let mut parent_color = String::new();
        if let Some(pid) = current_parent {
            let prow = sqlx::query("SELECT color FROM forum_tags WHERE id = ?")
                .bind(pid)
                .fetch_optional(pool)
                .await?;
            let Some(prow) = prow else {
                return Err(WriteError::NotFound("父级版块不存在".into()));
            };
            parent_color = prow.try_get("color").unwrap_or_default();
        }

        let mut chain = Vec::new();
        for name in &parts {
            let base_slug = tag_slug_base(name);
            let existing = sqlx::query(
                "SELECT id, name, slug, description, color, icon, parent_id, position, discussion_count
                 FROM forum_tags
                 WHERE parent_id IS ? AND (name = ? OR slug = ?)
                 LIMIT 1",
            )
            .bind(current_parent)
            .bind(name)
            .bind(&base_slug)
            .fetch_optional(pool)
            .await?;
            let tag = if let Some(row) = existing {
                row_to_tag(&row)
            } else {
                let color = if !parent_color.is_empty() {
                    parent_color.clone()
                } else {
                    let count: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_tags")
                        .fetch_one(pool)
                        .await?
                        .try_get("n")
                        .unwrap_or(0);
                    palette[(count.max(0) as usize) % palette.len()].to_string()
                };
                let slug = unique_tag_slug(pool, &base_slug, None).await?;
                let pos: i64 = sqlx::query(
                    "SELECT COALESCE(MAX(position), 0) + 1 AS p FROM forum_tags WHERE parent_id IS ?",
                )
                .bind(current_parent)
                .fetch_one(pool)
                .await?
                .try_get("p")
                .unwrap_or(1);
                let res = sqlx::query(
                    "INSERT INTO forum_tags (name, slug, description, color, icon, parent_id, position, discussion_count)
                     VALUES (?, ?, '', ?, '', ?, ?, 0)",
                )
                .bind(name)
                .bind(&slug)
                .bind(&color)
                .bind(current_parent)
                .bind(pos)
                .execute(pool)
                .await?;
                let id = res.last_insert_rowid();
                ForumTag {
                    id,
                    name: name.clone(),
                    slug,
                    description: String::new(),
                    color,
                    icon: String::new(),
                    parent_id: current_parent,
                    position: pos,
                    discussion_count: 0,
                    children: Vec::new(),
                }
            };
            parent_color = tag.color.clone();
            current_parent = Some(tag.id);
            chain.push(tag);
        }
        Ok(chain)
    }

    pub async fn update_tag(
        &self,
        tag_id: i64,
        name: Option<&str>,
        color: Option<&str>,
    ) -> Result<ForumTag, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT id, name, slug, description, color, icon, parent_id, position, discussion_count
             FROM forum_tags WHERE id = ?",
        )
        .bind(tag_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("版块不存在".into()));
        };
        let mut tag = row_to_tag(&row);
        if let Some(raw_name) = name {
            let new_name = raw_name.trim();
            validate_tag_name(new_name)?;
            if new_name != tag.name {
                let dup = sqlx::query(
                    "SELECT 1 FROM forum_tags WHERE parent_id IS ? AND name = ? AND id <> ? LIMIT 1",
                )
                .bind(tag.parent_id)
                .bind(new_name)
                .bind(tag_id)
                .fetch_optional(pool)
                .await?;
                if dup.is_some() {
                    return Err(WriteError::Conflict("同一层级下已存在同名版块".into()));
                }
                let slug = unique_tag_slug(pool, &tag_slug_base(new_name), Some(tag_id)).await?;
                tag.name = new_name.to_string();
                tag.slug = slug;
            }
        }
        if let Some(raw_color) = color {
            let c = raw_color.trim();
            if !c.is_empty() && !c.starts_with('#') {
                return Err(WriteError::BadRequest("颜色需为十六进制色值".into()));
            }
            if !c.is_empty() {
                tag.color = c.to_string();
            }
        }
        sqlx::query("UPDATE forum_tags SET name = ?, slug = ?, color = ? WHERE id = ?")
            .bind(&tag.name)
            .bind(&tag.slug)
            .bind(&tag.color)
            .bind(tag_id)
            .execute(pool)
            .await?;
        Ok(tag)
    }

    pub async fn delete_tag(&self, tag_id: i64) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let exists = sqlx::query("SELECT 1 FROM forum_tags WHERE id = ?")
            .bind(tag_id)
            .fetch_optional(pool)
            .await?;
        if exists.is_none() {
            return Err(WriteError::NotFound("版块不存在".into()));
        }
        let has_child = sqlx::query("SELECT 1 FROM forum_tags WHERE parent_id = ? LIMIT 1")
            .bind(tag_id)
            .fetch_optional(pool)
            .await?
            .is_some();
        if has_child {
            return Err(WriteError::Conflict("该版块下还有子版块，请先删除子版块".into()));
        }
        let mut tx = pool.begin().await?;
        sqlx::query("DELETE FROM forum_discussion_tags WHERE tag_id = ?")
            .bind(tag_id)
            .execute(&mut *tx)
            .await?;
        let _ = sqlx::query("DELETE FROM forum_tag_follows WHERE tag_id = ?")
            .bind(tag_id)
            .execute(&mut *tx)
            .await;
        let _ = sqlx::query("DELETE FROM forum_tag_dress WHERE tag_id = ?")
            .bind(tag_id)
            .execute(&mut *tx)
            .await;
        sqlx::query("DELETE FROM forum_tags WHERE id = ?")
            .bind(tag_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /* ---------------- 投票站列表（对应旧站 POLLS · 投票站） ---------------- */

    pub async fn list_polls(
        &self,
        viewer_id: Option<i64>,
        limit: i64,
    ) -> Result<Vec<social::Poll>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT p.id AS poll_id,
                    MIN(fp.discussion_id) AS discussion_id,
                    COALESCE(MIN(d.title), '') AS discussion_title
             FROM forum_inline_polls p
             JOIN forum_posts fp
               ON fp.is_deleted = 0
              AND (fp.content_source LIKE '%' || '[poll=' || p.id || ']' || '%'
                   OR fp.content_html LIKE '%' || '[poll=' || p.id || ']' || '%')
             JOIN forum_discussions d
               ON d.id = fp.discussion_id AND d.is_deleted = 0
             GROUP BY p.id
             ORDER BY p.id DESC
             LIMIT ?",
        )
        .bind(limit.clamp(1, 50))
        .fetch_all(pool)
        .await?;
        let mut out = Vec::new();
        for row in rows {
            let poll_id: i64 = row.try_get("poll_id").unwrap_or(0);
            if poll_id <= 0 {
                continue;
            }
            if let Ok(mut poll) = self.get_poll(viewer_id, poll_id).await {
                poll.discussion_id = row.try_get("discussion_id").ok();
                poll.discussion_title = row.try_get("discussion_title").unwrap_or_default();
                out.push(poll);
            }
        }
        Ok(out)
    }

    /* ---------------- 点赞（P2） ---------------- */

    pub async fn toggle_discussion_vote(
        &self,
        discussion_id: i64,
        auth_user_id: &str,
    ) -> Result<(bool, i64), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut tx = pool.begin().await?;
        let row = sqlx::query("SELECT is_deleted FROM forum_discussions WHERE id = ?")
            .bind(discussion_id)
            .fetch_optional(&mut *tx)
            .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("话题不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("话题不存在".into()));
        }
        let existed = sqlx::query(
            "SELECT 1 FROM forum_discussion_votes WHERE discussion_id = ? AND auth_user_id = ?",
        )
        .bind(discussion_id)
        .bind(auth_user_id)
        .fetch_optional(&mut *tx)
        .await?
        .is_some();
        if existed {
            sqlx::query(
                "DELETE FROM forum_discussion_votes WHERE discussion_id = ? AND auth_user_id = ?",
            )
            .bind(discussion_id)
            .bind(auth_user_id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                "UPDATE forum_discussions SET votes = CASE WHEN votes > 0 THEN votes - 1 ELSE 0 END WHERE id = ?",
            )
            .bind(discussion_id)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                "INSERT OR IGNORE INTO forum_discussion_votes (discussion_id, auth_user_id, created_at)
                 VALUES (?, ?, ?)",
            )
            .bind(discussion_id)
            .bind(auth_user_id)
            .bind(now_iso())
            .execute(&mut *tx)
            .await?;
            sqlx::query("UPDATE forum_discussions SET votes = votes + 1 WHERE id = ?")
                .bind(discussion_id)
                .execute(&mut *tx)
                .await?;
        }
        let votes: i64 = sqlx::query("SELECT votes FROM forum_discussions WHERE id = ?")
            .bind(discussion_id)
            .fetch_one(&mut *tx)
            .await?
            .try_get("votes")
            .unwrap_or(0);
        tx.commit().await?;
        Ok((!existed, votes))
    }

    pub async fn toggle_post_vote(
        &self,
        post_id: i64,
        auth_user_id: &str,
    ) -> Result<(bool, i64), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut tx = pool.begin().await?;
        let row = sqlx::query(
            "SELECT p.is_deleted, d.is_deleted AS d_deleted
             FROM forum_posts p JOIN forum_discussions d ON d.id = p.discussion_id
             WHERE p.id = ?",
        )
        .bind(post_id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("帖子不存在".into()));
        };
        if row.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0
            || row.try_get::<i64, _>("d_deleted").unwrap_or(0) != 0
        {
            return Err(WriteError::NotFound("帖子不存在".into()));
        }
        let existed =
            sqlx::query("SELECT 1 FROM forum_post_votes WHERE post_id = ? AND auth_user_id = ?")
                .bind(post_id)
                .bind(auth_user_id)
                .fetch_optional(&mut *tx)
                .await?
                .is_some();
        if existed {
            sqlx::query("DELETE FROM forum_post_votes WHERE post_id = ? AND auth_user_id = ?")
                .bind(post_id)
                .bind(auth_user_id)
                .execute(&mut *tx)
                .await?;
            sqlx::query(
                "UPDATE forum_posts SET votes = CASE WHEN votes > 0 THEN votes - 1 ELSE 0 END WHERE id = ?",
            )
            .bind(post_id)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                "INSERT OR IGNORE INTO forum_post_votes (post_id, auth_user_id, created_at)
                 VALUES (?, ?, ?)",
            )
            .bind(post_id)
            .bind(auth_user_id)
            .bind(now_iso())
            .execute(&mut *tx)
            .await?;
            sqlx::query("UPDATE forum_posts SET votes = votes + 1 WHERE id = ?")
                .bind(post_id)
                .execute(&mut *tx)
                .await?;
        }
        let votes: i64 = sqlx::query("SELECT votes FROM forum_posts WHERE id = ?")
            .bind(post_id)
            .fetch_one(&mut *tx)
            .await?
            .try_get("votes")
            .unwrap_or(0);
        tx.commit().await?;
        Ok((!existed, votes))
    }

    /* ---------------- 通知（P2） ---------------- */

    pub async fn notifications(
        &self,
        auth_user_id: &str,
        limit: i64,
    ) -> Result<(Vec<ForumNotification>, i64), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rid: Option<i64> = sqlx::query("SELECT id FROM forum_users WHERE auth_user_id = ? LIMIT 1")
            .bind(auth_user_id)
            .fetch_optional(pool)
            .await?
            .and_then(|r| r.try_get::<i64, _>("id").ok());
        let Some(recipient_id) = rid else {
            return Ok((Vec::new(), 0));
        };
        let unread: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_notifications WHERE user_id = ? AND is_read = 0",
        )
        .bind(recipient_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let rows = sqlx::query(
            "SELECT n.id, n.kind, n.discussion_id, n.post_id, n.message, n.is_read, n.created_at,
                    COALESCE(d.title, '') AS discussion_title,
                    a.id AS a_id, a.username AS a_username, a.display_name AS a_display_name,
                    a.avatar_url AS a_avatar_url, a.bio AS a_bio, a.points AS a_points,
                    a.level AS a_level, a.exp AS a_exp, a.catcoins AS a_catcoins
             FROM forum_notifications n
             LEFT JOIN forum_discussions d ON d.id = n.discussion_id
             LEFT JOIN forum_users a ON a.id = n.actor_user_id
             WHERE n.user_id = ?
             ORDER BY n.created_at_ts DESC, n.id DESC
             LIMIT ?",
        )
        .bind(recipient_id)
        .bind(limit.clamp(1, 50))
        .fetch_all(pool)
        .await?;
        let items = rows
            .iter()
            .map(|row| ForumNotification {
                id: row.try_get("id").unwrap_or(0),
                kind: row.try_get("kind").unwrap_or_default(),
                discussion_id: row.try_get("discussion_id").ok().flatten(),
                post_id: row.try_get("post_id").ok().flatten(),
                message: row.try_get("message").unwrap_or_default(),
                is_read: row.try_get::<i64, _>("is_read").unwrap_or(0) != 0,
                created_at: row.try_get("created_at").unwrap_or_default(),
                discussion_title: row.try_get("discussion_title").unwrap_or_default(),
                actor: row_to_user(row, "a"),
            })
            .collect();
        Ok((items, unread))
    }

    pub async fn mark_notification_read(
        &self,
        auth_user_id: &str,
        notification_id: i64,
    ) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rid: Option<i64> = sqlx::query("SELECT id FROM forum_users WHERE auth_user_id = ? LIMIT 1")
            .bind(auth_user_id)
            .fetch_optional(pool)
            .await?
            .and_then(|r| r.try_get::<i64, _>("id").ok());
        let Some(recipient_id) = rid else {
            return Err(WriteError::NotFound("通知不存在".into()));
        };
        let res = sqlx::query(
            "UPDATE forum_notifications SET is_read = 1 WHERE id = ? AND user_id = ?",
        )
        .bind(notification_id)
        .bind(recipient_id)
        .execute(pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(WriteError::NotFound("通知不存在".into()));
        }
        Ok(())
    }

    pub async fn mark_all_notifications_read(&self, auth_user_id: &str) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        sqlx::query(
            "UPDATE forum_notifications SET is_read = 1
             WHERE user_id = (SELECT id FROM forum_users WHERE auth_user_id = ? LIMIT 1)",
        )
        .bind(auth_user_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    /* ---------------- 举报 / 审核队列（P2） ---------------- */

    pub async fn create_report(
        &self,
        reporter_user_id: i64,
        target_type: &str,
        target_id: i64,
        reason: &str,
        detail: &str,
    ) -> Result<i64, WriteError> {
        if target_type != "discussion" && target_type != "post" {
            return Err(WriteError::BadRequest("举报对象类型不正确".into()));
        }
        let reason = reason.trim();
        if reason.is_empty() {
            return Err(WriteError::BadRequest("请选择举报原因".into()));
        }
        if reason.chars().count() > 40 {
            return Err(WriteError::BadRequest("举报原因过长".into()));
        }
        let detail = detail.trim();
        if detail.chars().count() > 500 {
            return Err(WriteError::BadRequest("补充说明最多 500 字".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let exists = if target_type == "discussion" {
            sqlx::query("SELECT 1 FROM forum_discussions WHERE id = ? AND is_deleted = 0")
                .bind(target_id)
                .fetch_optional(pool)
                .await?
                .is_some()
        } else {
            sqlx::query(
                "SELECT 1 FROM forum_posts p JOIN forum_discussions d ON d.id = p.discussion_id
                 WHERE p.id = ? AND p.is_deleted = 0 AND d.is_deleted = 0",
            )
            .bind(target_id)
            .fetch_optional(pool)
            .await?
            .is_some()
        };
        if !exists {
            return Err(WriteError::NotFound("被举报内容不存在".into()));
        }
        let dup = sqlx::query(
            "SELECT 1 FROM forum_reports
             WHERE reporter_user_id = ? AND target_type = ? AND target_id = ? AND status = 'open'",
        )
        .bind(reporter_user_id)
        .bind(target_type)
        .bind(target_id)
        .fetch_optional(pool)
        .await?
        .is_some();
        if dup {
            return Err(WriteError::Conflict("你已举报过该内容，正在等待处理".into()));
        }
        let now = chrono::Utc::now();
        let res = sqlx::query(
            "INSERT INTO forum_reports
             (target_type, target_id, reporter_user_id, reason, detail, status, created_at, created_at_ts)
             VALUES (?, ?, ?, ?, ?, 'open', ?, ?)",
        )
        .bind(target_type)
        .bind(target_id)
        .bind(reporter_user_id)
        .bind(reason)
        .bind(detail)
        .bind(now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
        .bind(now.timestamp())
        .execute(pool)
        .await?;
        Ok(res.last_insert_rowid())
    }

    pub async fn reports(&self, limit: i64) -> Result<Vec<ForumReport>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT r.id, r.target_type, r.target_id, r.reason, r.detail, r.status, r.created_at,
                    CASE WHEN r.target_type = 'discussion' THEN r.target_id
                         ELSE (SELECT p.discussion_id FROM forum_posts p WHERE p.id = r.target_id)
                    END AS discussion_id,
                    CASE WHEN r.target_type = 'discussion'
                         THEN COALESCE((SELECT d.title FROM forum_discussions d WHERE d.id = r.target_id), '')
                         ELSE COALESCE((SELECT d.title FROM forum_posts p JOIN forum_discussions d ON d.id = p.discussion_id WHERE p.id = r.target_id), '')
                    END AS target_title,
                    CASE WHEN r.target_type = 'discussion'
                         THEN COALESCE((SELECT d.excerpt FROM forum_discussions d WHERE d.id = r.target_id), '')
                         ELSE COALESCE((SELECT p.content_text FROM forum_posts p WHERE p.id = r.target_id), '')
                    END AS target_excerpt,
                    u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins
             FROM forum_reports r
             LEFT JOIN forum_users u ON u.id = r.reporter_user_id
             WHERE r.status = 'open'
             ORDER BY r.created_at_ts DESC, r.id DESC
             LIMIT ?",
        )
        .bind(limit.clamp(1, 200))
        .fetch_all(pool)
        .await?;
        let items = rows
            .iter()
            .map(|row| {
                let excerpt: String = row.try_get("target_excerpt").unwrap_or_default();
                ForumReport {
                    id: row.try_get("id").unwrap_or(0),
                    target_type: row.try_get("target_type").unwrap_or_default(),
                    target_id: row.try_get("target_id").unwrap_or(0),
                    discussion_id: row.try_get("discussion_id").ok().flatten(),
                    reason: row.try_get("reason").unwrap_or_default(),
                    detail: row.try_get("detail").unwrap_or_default(),
                    status: row.try_get("status").unwrap_or_default(),
                    created_at: row.try_get("created_at").unwrap_or_default(),
                    target_title: row.try_get("target_title").unwrap_or_default(),
                    target_excerpt: truncate_for_summary(&excerpt, 120),
                    reporter: row_to_user(row, "u"),
                }
            })
            .collect();
        Ok(items)
    }

    pub async fn resolve_report(
        &self,
        report_id: i64,
        moderator_user_id: i64,
        action: &str,
        delete_target: bool,
    ) -> Result<(), WriteError> {
        if action != "resolved" && action != "dismissed" {
            return Err(WriteError::BadRequest("处理动作不正确".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut tx = pool.begin().await?;
        let row = sqlx::query(
            "SELECT target_type, target_id, status FROM forum_reports WHERE id = ?",
        )
        .bind(report_id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("举报记录不存在".into()));
        };
        if row.try_get::<String, _>("status").unwrap_or_default() != "open" {
            return Err(WriteError::BadRequest("该举报已处理".into()));
        }
        let target_type: String = row.try_get("target_type").unwrap_or_default();
        let target_id: i64 = row.try_get("target_id").unwrap_or(0);
        let iso = now_iso();
        if delete_target {
            if target_type == "discussion" {
                sqlx::query("UPDATE forum_discussions SET is_deleted = 1 WHERE id = ?")
                    .bind(target_id)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query("UPDATE forum_posts SET is_deleted = 1 WHERE discussion_id = ?")
                    .bind(target_id)
                    .execute(&mut *tx)
                    .await?;
            } else {
                let target = sqlx::query(
                    "SELECT is_first, discussion_id FROM forum_posts WHERE id = ? AND is_deleted = 0",
                )
                .bind(target_id)
                .fetch_optional(&mut *tx)
                .await?;
                if let Some(t) = target {
                    let is_first = t.try_get::<i64, _>("is_first").unwrap_or(0) != 0;
                    let discussion_id: i64 = t.try_get("discussion_id").unwrap_or(0);
                    if is_first {
                        sqlx::query("UPDATE forum_discussions SET is_deleted = 1 WHERE id = ?")
                            .bind(discussion_id)
                            .execute(&mut *tx)
                            .await?;
                        sqlx::query("UPDATE forum_posts SET is_deleted = 1 WHERE discussion_id = ?")
                            .bind(discussion_id)
                            .execute(&mut *tx)
                            .await?;
                    } else {
                        sqlx::query("UPDATE forum_posts SET is_deleted = 1 WHERE id = ?")
                            .bind(target_id)
                            .execute(&mut *tx)
                            .await?;
                        recompute_discussion_reply_state(&mut tx, discussion_id).await?;
                    }
                }
            }
            sqlx::query(
                "UPDATE forum_reports
                    SET status = 'resolved', resolved_by_user_id = ?, resolved_at = ?
                  WHERE target_type = ? AND target_id = ? AND status = 'open'",
            )
            .bind(moderator_user_id)
            .bind(&iso)
            .bind(&target_type)
            .bind(target_id)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                "UPDATE forum_reports
                    SET status = ?, resolved_by_user_id = ?, resolved_at = ?
                  WHERE id = ?",
            )
            .bind(action)
            .bind(moderator_user_id)
            .bind(&iso)
            .bind(report_id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// 把历史 Flarum 作者（forum_users.id = flarum_id）绑定到引擎账号。
    /// - 作者尚未绑定：直接绑定并补全资料；
    /// - 引擎账号已经以新身份在论坛发过言（存在另一个 auth 绑定行）：把新身份的
    ///   内容并回历史作者行并删除重复身份行，历史作者 id 保持不变（刷新快照仍可恢复绑定）；
    /// - 作者已绑定其他账号：拒绝，避免抢号；
    /// - 作者不在 forum_users（没有公开发言）：按原 id 建一条论坛身份，登录后即认领。
    pub async fn bind_imported_identity(
        &self,
        flarum_id: i64,
        auth_user_id: &str,
        profile: Option<&ImportedForumProfile>,
    ) -> Result<BindOutcome, WriteError> {
        if flarum_id <= 0 || auth_user_id.trim().is_empty() {
            return Err(WriteError::BadRequest("作者 id 或账号无效".to_string()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut tx = pool.begin().await?;

        let existing: Option<(i64, Option<String>)> = sqlx::query_as(
            "SELECT id, auth_user_id FROM forum_users WHERE id = ?",
        )
        .bind(flarum_id)
        .fetch_optional(&mut *tx)
        .await?;
        let bound_other: Option<i64> =
            sqlx::query_scalar("SELECT id FROM forum_users WHERE auth_user_id = ? LIMIT 1")
                .bind(auth_user_id)
                .fetch_optional(&mut *tx)
                .await?;

        let apply_profile = |profile: Option<&ImportedForumProfile>| profile.cloned().unwrap_or_default();

        let outcome = match existing {
            Some((fid, Some(owner))) => {
                if owner == auth_user_id {
                    if let Some(p) = profile {
                        update_forum_profile(&mut tx, fid, p).await?;
                    }
                    BindOutcome::AlreadyBound
                } else {
                    return Err(WriteError::Conflict(
                        "该历史作者已被其他账号认领".to_string(),
                    ));
                }
            }
            Some((fid, None)) => {
                if let Some(rid) = bound_other.filter(|rid| *rid != fid) {
                    // 把当前账号新论坛身份的内容并回历史作者行，保留 Flarum 原用户 id：
                    // 这样后续刷新公开快照时，绑定按原 id 仍能自动恢复。
                    for sql in [
                        "UPDATE forum_posts SET user_id = ? WHERE user_id = ?",
                        "UPDATE forum_discussions SET user_id = ? WHERE user_id = ?",
                        "UPDATE forum_discussions SET last_posted_user_id = ? WHERE last_posted_user_id = ?",
                        "UPDATE forum_notifications SET user_id = ? WHERE user_id = ?",
                        "UPDATE forum_notifications SET actor_user_id = ? WHERE actor_user_id = ?",
                        "UPDATE forum_reports SET reporter_user_id = ? WHERE reporter_user_id = ?",
                        "UPDATE forum_reports SET resolved_by_user_id = ? WHERE resolved_by_user_id = ?",
                    ] {
                        sqlx::query(sql)
                            .bind(fid)
                            .bind(rid)
                            .execute(&mut *tx)
                            .await?;
                    }
                    // 先释放唯一 auth_user_id，再绑定到历史行，避免唯一索引冲突。
                    sqlx::query("UPDATE forum_users SET auth_user_id = NULL WHERE id = ?")
                        .bind(rid)
                        .execute(&mut *tx)
                        .await?;
                    if let Some(p) = profile {
                        update_forum_profile(&mut tx, fid, p).await?;
                    }
                    sqlx::query("UPDATE forum_users SET auth_user_id = ? WHERE id = ?")
                        .bind(auth_user_id)
                        .bind(fid)
                        .execute(&mut *tx)
                        .await?;
                    sqlx::query("DELETE FROM forum_users WHERE id = ?")
                        .bind(rid)
                        .execute(&mut *tx)
                        .await?;
                    BindOutcome::Merged
                } else {
                    sqlx::query("UPDATE forum_users SET auth_user_id = ? WHERE id = ?")
                        .bind(auth_user_id)
                        .bind(fid)
                        .execute(&mut *tx)
                        .await?;
                    if let Some(p) = profile {
                        update_forum_profile(&mut tx, fid, p).await?;
                    }
                    BindOutcome::Bound
                }
            }
            None => {
                if let Some(rid) = bound_other {
                    if let Some(p) = profile {
                        update_forum_profile(&mut tx, rid, p).await?;
                    }
                    BindOutcome::AlreadyBound
                } else {
                    let p = apply_profile(profile);
                    let base_raw: String = if p.username.trim().is_empty() {
                        format!("user{flarum_id}")
                    } else {
                        p.username.trim().chars().filter(|c| !c.is_control() && !c.is_whitespace()).collect()
                    };
                    let base: String = base_raw.chars().take(32).collect();
                    let mut candidate = if base.is_empty() { format!("user{flarum_id}") } else { base.clone() };
                    let mut n = 0;
                    loop {
                        let taken: Option<i64> = sqlx::query_scalar(
                            "SELECT id FROM forum_users WHERE username = ? AND id <> ? LIMIT 1",
                        )
                        .bind(&candidate)
                        .bind(flarum_id)
                        .fetch_optional(&mut *tx)
                        .await?;
                        if taken.is_none() {
                            break;
                        }
                        n += 1;
                        candidate = format!("{}_{}", if base.is_empty() { "user" } else { &base }, flarum_id + n);
                    }
                    let shown = if p.display_name.trim().is_empty() {
                        candidate.clone()
                    } else {
                        p.display_name.trim().to_string()
                    };
                    let join_time = if p.join_time.trim().is_empty() {
                        now_iso()
                    } else {
                        p.join_time.clone()
                    };
                    sqlx::query(
                        "INSERT INTO forum_users
                         (id, username, display_name, avatar_url, bio, points, level, exp, catcoins, join_time, auth_user_id)
                         VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)",
                    )
                    .bind(flarum_id)
                    .bind(&candidate)
                    .bind(&shown)
                    .bind(p.avatar_url.trim())
                    .bind(p.bio.trim())
                    .bind(&join_time)
                    .bind(auth_user_id)
                    .execute(&mut *tx)
                    .await?;
                    BindOutcome::Created
                }
            }
        };
        tx.commit().await?;
        Ok(outcome)
    }

    /// 用一轮导入的完整快照替换当前站点的论坛库（单事务）。
    pub async fn replace_snapshot(&self, snapshot: &ForumSnapshot) -> crate::Result<()> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut tx = pool.begin().await?;
        // 刷新公开快照不应丢掉已经认领的账号绑定，替换用户表后恢复同 id 的绑定。
        let claimed: Vec<(i64, String)> = sqlx::query_as(
            "SELECT id, auth_user_id FROM forum_users WHERE auth_user_id IS NOT NULL",
        )
        .fetch_all(&mut *tx)
        .await
        .unwrap_or_default();
        for table in [
            "forum_discussion_tags",
            "forum_discussion_votes",
            "forum_post_votes",
            "forum_notifications",
            "forum_reports",
            "forum_posts",
            "forum_discussions",
            "forum_tags",
            "forum_users",
        ] {
            sqlx::query(&format!("DELETE FROM {table}"))
                .execute(&mut *tx)
                .await?;
        }

        for tag in &snapshot.tags {
            sqlx::query(
                "INSERT INTO forum_tags
                 (id, name, slug, description, color, icon, parent_id, position, discussion_count)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(tag.id)
            .bind(&tag.name)
            .bind(&tag.slug)
            .bind(&tag.description)
            .bind(&tag.color)
            .bind(&tag.icon)
            .bind(tag.parent_id)
            .bind(tag.position)
            .bind(tag.discussion_count)
            .execute(&mut *tx)
            .await?;
        }
        for user in &snapshot.users {
            sqlx::query(
                "INSERT INTO forum_users
                 (id, username, display_name, avatar_url, bio, points, level, exp, catcoins, join_time)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(user.id)
            .bind(&user.username)
            .bind(&user.display_name)
            .bind(&user.avatar_url)
            .bind(&user.bio)
            .bind(user.points)
            .bind(user.level)
            .bind(user.exp)
            .bind(user.catcoins)
            .bind(&user.join_time)
            .execute(&mut *tx)
            .await?;
        }
        for (fid, auth_id) in &claimed {
            sqlx::query("UPDATE forum_users SET auth_user_id = ? WHERE id = ?")
                .bind(auth_id)
                .bind(fid)
                .execute(&mut *tx)
                .await?;
        }
        for d in &snapshot.discussions {
            sqlx::query(
                "INSERT INTO forum_discussions
                 (id, title, slug, excerpt, user_id, created_at, created_at_ts, last_posted_at,
                  last_posted_ts, last_posted_user_id, comment_count, votes, views, is_sticky,
                  tag_sticky, is_locked, has_best_answer)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(d.id)
            .bind(&d.title)
            .bind(&d.slug)
            .bind(&d.excerpt)
            .bind(d.user_id)
            .bind(&d.created_at)
            .bind(d.created_ts)
            .bind(&d.last_posted_at)
            .bind(d.last_posted_ts)
            .bind(d.last_posted_user_id)
            .bind(d.comment_count)
            .bind(d.votes)
            .bind(d.views)
            .bind(d.is_sticky as i64)
            .bind(d.tag_sticky as i64)
            .bind(d.is_locked as i64)
            .bind(d.has_best_answer as i64)
            .execute(&mut *tx)
            .await?;
        }
        for p in &snapshot.posts {
            sqlx::query(
                "INSERT INTO forum_posts
                 (id, discussion_id, number, user_id, content_html, content_text, created_at,
                  created_at_ts, votes, is_first)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(p.id)
            .bind(p.discussion_id)
            .bind(p.number)
            .bind(p.user_id)
            .bind(&p.content_html)
            .bind(&p.content_text)
            .bind(&p.created_at)
            .bind(p.created_ts)
            .bind(p.votes)
            .bind((p.number == 1) as i64)
            .execute(&mut *tx)
            .await?;
        }
        for (discussion_id, tag_id) in &snapshot.discussion_tags {
            sqlx::query(
                "INSERT OR IGNORE INTO forum_discussion_tags (discussion_id, tag_id) VALUES (?, ?)",
            )
            .bind(discussion_id)
            .bind(tag_id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}

async fn init_schema(pool: &SqlitePool) -> crate::Result<()> {
    let statements = [
        "CREATE TABLE IF NOT EXISTS forum_tags (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT '',
            parent_id INTEGER,
            position INTEGER NOT NULL DEFAULT 0,
            discussion_count INTEGER NOT NULL DEFAULT 0
        )",
        "CREATE TABLE IF NOT EXISTS forum_users (
            id INTEGER PRIMARY KEY,
            username TEXT NOT NULL,
            display_name TEXT NOT NULL DEFAULT '',
            avatar_url TEXT NOT NULL DEFAULT '',
            bio TEXT NOT NULL DEFAULT '',
            points INTEGER NOT NULL DEFAULT 0,
            level INTEGER NOT NULL DEFAULT 0,
            exp INTEGER NOT NULL DEFAULT 0,
            catcoins INTEGER NOT NULL DEFAULT 0,
            join_time TEXT NOT NULL DEFAULT '',
            auth_user_id TEXT
        )",
        "CREATE TABLE IF NOT EXISTS forum_discussions (
            id INTEGER PRIMARY KEY,
            title TEXT NOT NULL,
            slug TEXT NOT NULL DEFAULT '',
            excerpt TEXT NOT NULL DEFAULT '',
            user_id INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT '',
            created_at_ts INTEGER NOT NULL DEFAULT 0,
            last_posted_at TEXT NOT NULL DEFAULT '',
            last_posted_ts INTEGER NOT NULL DEFAULT 0,
            last_posted_user_id INTEGER NOT NULL DEFAULT 0,
            comment_count INTEGER NOT NULL DEFAULT 0,
            votes INTEGER NOT NULL DEFAULT 0,
            views INTEGER NOT NULL DEFAULT 0,
            is_sticky INTEGER NOT NULL DEFAULT 0,
            tag_sticky INTEGER NOT NULL DEFAULT 0,
            is_locked INTEGER NOT NULL DEFAULT 0,
            has_best_answer INTEGER NOT NULL DEFAULT 0,
            is_deleted INTEGER NOT NULL DEFAULT 0,
            post_type TEXT NOT NULL DEFAULT 'standard',
            meta_json TEXT NOT NULL DEFAULT '{}',
            review_subject_id INTEGER
        )",
        "CREATE TABLE IF NOT EXISTS forum_posts (
            id INTEGER PRIMARY KEY,
            discussion_id INTEGER NOT NULL,
            number INTEGER NOT NULL DEFAULT 1,
            user_id INTEGER NOT NULL DEFAULT 0,
            content_html TEXT NOT NULL DEFAULT '',
            content_text TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT '',
            created_at_ts INTEGER NOT NULL DEFAULT 0,
            votes INTEGER NOT NULL DEFAULT 0,
            is_first INTEGER NOT NULL DEFAULT 0,
            content_source TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT '',
            is_pinned INTEGER NOT NULL DEFAULT 0,
            pinned_at TEXT NOT NULL DEFAULT '',
            is_deleted INTEGER NOT NULL DEFAULT 0,
            post_kind TEXT NOT NULL DEFAULT 'reply',
            meta_json TEXT NOT NULL DEFAULT '{}'
        )",
        "CREATE TABLE IF NOT EXISTS forum_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL DEFAULT ''
        )",
        "CREATE TABLE IF NOT EXISTS forum_discussion_tags (
            discussion_id INTEGER NOT NULL,
            tag_id INTEGER NOT NULL,
            PRIMARY KEY (discussion_id, tag_id)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_discussions_last_posted ON forum_discussions(last_posted_ts DESC)",
        "CREATE INDEX IF NOT EXISTS idx_forum_discussions_created ON forum_discussions(created_at_ts DESC)",
        "CREATE INDEX IF NOT EXISTS idx_forum_posts_discussion ON forum_posts(discussion_id, number)",
        "CREATE INDEX IF NOT EXISTS idx_forum_discussion_tags_tag ON forum_discussion_tags(tag_id, discussion_id)",
        "CREATE TABLE IF NOT EXISTS forum_discussion_votes (
            discussion_id INTEGER NOT NULL,
            auth_user_id TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (discussion_id, auth_user_id)
        )",
        "CREATE TABLE IF NOT EXISTS forum_post_votes (
            post_id INTEGER NOT NULL,
            auth_user_id TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (post_id, auth_user_id)
        )",
        "CREATE TABLE IF NOT EXISTS forum_notifications (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            actor_user_id INTEGER NOT NULL,
            kind TEXT NOT NULL DEFAULT 'mention',
            discussion_id INTEGER,
            post_id INTEGER,
            message TEXT NOT NULL DEFAULT '',
            is_read INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT '',
            created_at_ts INTEGER NOT NULL DEFAULT 0
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_notifications_user ON forum_notifications(user_id, is_read, created_at_ts DESC)",
        "CREATE TABLE IF NOT EXISTS forum_reports (
            id INTEGER PRIMARY KEY,
            target_type TEXT NOT NULL,
            target_id INTEGER NOT NULL,
            reporter_user_id INTEGER NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            detail TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT NOT NULL DEFAULT '',
            created_at_ts INTEGER NOT NULL DEFAULT 0,
            resolved_by_user_id INTEGER,
            resolved_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_reports_status ON forum_reports(status, created_at_ts DESC)",
        "CREATE INDEX IF NOT EXISTS idx_forum_reports_target ON forum_reports(target_type, target_id, status)",
        "CREATE TABLE IF NOT EXISTS forum_email_notices (
            email TEXT NOT NULL,
            notice TEXT NOT NULL,
            status TEXT NOT NULL,
            error TEXT NOT NULL DEFAULT '',
            attempts INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (email, notice)
        )",
    ];
    for sql in statements {
        sqlx::query(sql).execute(pool).await?;
    }
    // 旧库（P0 只读版）平滑升级：只加列，不丢已有导入数据。
    ensure_column(pool, "forum_users", "auth_user_id", "TEXT").await?;
    ensure_column(pool, "forum_discussions", "is_deleted", "INTEGER NOT NULL DEFAULT 0").await?;
    ensure_column(pool, "forum_discussions", "tag_sticky", "INTEGER NOT NULL DEFAULT 0").await?;
    ensure_column(pool, "forum_posts", "content_source", "TEXT NOT NULL DEFAULT ''").await?;
    ensure_column(pool, "forum_posts", "updated_at", "TEXT NOT NULL DEFAULT ''").await?;
    ensure_column(pool, "forum_posts", "is_pinned", "INTEGER NOT NULL DEFAULT 0").await?;
    ensure_column(pool, "forum_posts", "pinned_at", "TEXT NOT NULL DEFAULT ''").await?;
    ensure_column(pool, "forum_posts", "is_deleted", "INTEGER NOT NULL DEFAULT 0").await?;
    ensure_column(pool, "forum_discussions", "post_type", "TEXT NOT NULL DEFAULT 'standard'").await?;
    ensure_column(pool, "forum_discussions", "meta_json", "TEXT NOT NULL DEFAULT '{}'").await?;
    ensure_column(pool, "forum_discussions", "review_subject_id", "INTEGER").await?;
    ensure_column(pool, "forum_posts", "post_kind", "TEXT NOT NULL DEFAULT 'reply'").await?;
    ensure_column(pool, "forum_posts", "meta_json", "TEXT NOT NULL DEFAULT '{}'").await?;
    sqlx::query(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_forum_users_auth
         ON forum_users(auth_user_id) WHERE auth_user_id IS NOT NULL",
    )
    .execute(pool)
    .await?;
    economy::init_economy_schema(pool).await?;
    social::init_social_schema(pool).await?;
    chat::init_chat_schema(pool).await?;
    Ok(())
}

async fn ensure_column(pool: &SqlitePool, table: &str, column: &str, ddl: &str) -> crate::Result<()> {
    let rows = sqlx::query(&format!("PRAGMA table_info({table})"))
        .fetch_all(pool)
        .await?;
    let exists = rows
        .iter()
        .any(|r| r.try_get::<String, _>("name").map(|n| n == column).unwrap_or(false));
    if !exists {
        sqlx::query(&format!("ALTER TABLE {table} ADD COLUMN {column} {ddl}"))
            .execute(pool)
            .await?;
    }
    Ok(())
}

async fn recompute_discussion_reply_state(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    discussion_id: i64,
) -> Result<(), sqlx::Error> {
    let count: i64 = sqlx::query(
        "SELECT COUNT(*) AS n FROM forum_posts WHERE discussion_id = ? AND is_deleted = 0",
    )
    .bind(discussion_id)
    .fetch_one(&mut **tx)
    .await?
    .try_get("n")
    .unwrap_or(0);
    let last = sqlx::query(
        "SELECT user_id, created_at, created_at_ts FROM forum_posts
         WHERE discussion_id = ? AND is_deleted = 0
         ORDER BY number DESC, id DESC LIMIT 1",
    )
    .bind(discussion_id)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(row) = last {
        let last_user: i64 = row.try_get("user_id").unwrap_or(0);
        let last_at: String = row.try_get("created_at").unwrap_or_default();
        let last_ts: i64 = row.try_get("created_at_ts").unwrap_or(0);
        sqlx::query(
            "UPDATE forum_discussions
                SET comment_count = ?, last_posted_at = ?, last_posted_ts = ?, last_posted_user_id = ?
              WHERE id = ?",
        )
        .bind(count)
        .bind(last_at)
        .bind(last_ts)
        .bind(last_user)
        .bind(discussion_id)
        .execute(&mut **tx)
        .await?;
    } else {
        sqlx::query("UPDATE forum_discussions SET comment_count = 0 WHERE id = ?")
            .bind(discussion_id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

fn validate_tag_name(name: &str) -> Result<(), WriteError> {
    let n = name.chars().count();
    if n == 0 || n > 30 {
        return Err(WriteError::BadRequest("版块名需为 1-30 个字符".into()));
    }
    if name.chars().any(|c| "<>{}|[]@#".contains(c)) {
        return Err(WriteError::BadRequest("版块名不能包含 < > { } | [ ] @ # 等字符".into()));
    }
    Ok(())
}

fn tag_slug_base(name: &str) -> String {
    let mut out = String::new();
    for ch in name.trim().chars() {
        if ch.is_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch.to_lowercase().next().unwrap_or(ch));
        } else if ch.is_whitespace() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    let clipped: String = trimmed.chars().take(40).collect();
    if clipped.is_empty() { "tag".to_string() } else { clipped }
}

async fn unique_tag_slug(
    pool: &SqlitePool,
    base: &str,
    exclude_id: Option<i64>,
) -> crate::Result<String> {
    let mut candidate = base.to_string();
    let mut n = 2;
    loop {
        let exists = sqlx::query("SELECT 1 FROM forum_tags WHERE slug = ? AND id <> ? LIMIT 1")
            .bind(&candidate)
            .bind(exclude_id.unwrap_or(0))
            .fetch_optional(pool)
            .await?
            .is_some();
        if !exists {
            return Ok(candidate);
        }
        candidate = format!("{base}-{n}");
        n += 1;
    }
}

fn validate_title(title: &str) -> Result<String, WriteError> {
    let t = title.trim();
    let n = t.chars().count();
    if n < 2 {
        return Err(WriteError::BadRequest("标题至少需要 2 个字".into()));
    }
    if n > 100 {
        return Err(WriteError::BadRequest("标题不能超过 100 个字".into()));
    }
    if t.chars().any(|c| c.is_control()) {
        return Err(WriteError::BadRequest("标题包含不可用字符".into()));
    }
    Ok(t.to_string())
}

fn validate_content(content: &str) -> Result<String, WriteError> {
    let c = content.trim();
    if c.is_empty() {
        return Err(WriteError::BadRequest("正文不能为空".into()));
    }
    if c.chars().count() > 30000 {
        return Err(WriteError::BadRequest("正文过长（最多 30000 字）".into()));
    }
    Ok(c.to_string())
}

async fn validate_leaf_tags(pool: &SqlitePool, tag_ids: &[i64]) -> Result<Vec<i64>, WriteError> {
    let mut out: Vec<i64> = Vec::new();
    for id in tag_ids {
        if !out.contains(id) {
            out.push(*id);
        }
    }
    if out.is_empty() {
        return Err(WriteError::BadRequest("请至少选择一个版块".into()));
    }
    if out.len() > 5 {
        return Err(WriteError::BadRequest("最多选择 5 个版块".into()));
    }
    for id in &out {
        let n: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_tags t
              WHERE t.id = ?
                AND NOT EXISTS (SELECT 1 FROM forum_tags c WHERE c.parent_id = t.id)",
        )
        .bind(*id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if n == 0 {
            return Err(WriteError::BadRequest("所选版块不存在或不是具体版块".into()));
        }
    }
    Ok(out)
}

fn normalize_post_type(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "article" => "article",
        "serial" => "serial",
        "gallery" => "gallery",
        "review" => "review",
        _ => "standard",
    }
}

fn clean_meta_url(raw: &str) -> String {
    let s = raw.trim();
    if s.is_empty() || s.len() > 500 || s.contains(char::is_whitespace) {
        return String::new();
    }
    let ok = s.starts_with("https://")
        || s.starts_with("http://")
        || s.starts_with("/forum-images/")
        || s.starts_with("/uploads/")
        || s.starts_with("/collection-images/")
        || s.starts_with("/gallery-uploads/")
        || (s.starts_with('/') && !s.starts_with("//") && !s.contains(".."));
    if ok { s.to_string() } else { String::new() }
}

fn meta_text(meta: &serde_json::Value, key: &str, max: usize, label: &str) -> Result<String, WriteError> {
    let s = meta
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if s.chars().count() > max {
        return Err(WriteError::BadRequest(format!("{label}最多 {max} 字")));
    }
    Ok(s)
}

fn meta_list(meta: &serde_json::Value, key: &str, max_items: usize, max_len: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let raw_items: Vec<String> = match meta.get(key) {
        Some(serde_json::Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
            .collect(),
        Some(serde_json::Value::String(s)) => s
            .lines()
            .map(|line| line.trim().trim_start_matches(['-', '*', '•']).trim().to_string())
            .collect(),
        _ => Vec::new(),
    };
    for item in raw_items {
        if item.is_empty() {
            continue;
        }
        let clipped: String = item.chars().take(max_len).collect();
        out.push(clipped);
        if out.len() >= max_items {
            break;
        }
    }
    out
}

/// 清洗并限制帖子类型专属配置，返回只含白名单字段的对象。
fn sanitize_discussion_meta(
    post_type: &str,
    meta: &serde_json::Value,
) -> Result<serde_json::Value, WriteError> {
    if !meta.is_object() {
        return Err(WriteError::BadRequest("帖子配置格式不正确".into()));
    }
    let clean = match post_type {
        "article" => serde_json::json!({
            "subtitle": meta_text(meta, "subtitle", 120, "副标题")?,
            "summary": meta_text(meta, "summary", 500, "文章摘要")?,
            "cover": clean_meta_url(meta.get("cover").and_then(|v| v.as_str()).unwrap_or("")),
        }),
        "serial" => {
            let work_kind = match meta.get("work_kind").and_then(|v| v.as_str()).unwrap_or("article") {
                "comic" => "comic",
                "novel" => "novel",
                _ => "article",
            };
            let status = match meta.get("status").and_then(|v| v.as_str()).unwrap_or("ongoing") {
                "completed" => "completed",
                "paused" => "paused",
                _ => "ongoing",
            };
            let chapter_title = {
                let s = meta_text(meta, "chapter_title", 100, "第一章标题")?;
                if s.is_empty() { "第 1 章".to_string() } else { s }
            };
            serde_json::json!({
                "work_kind": work_kind,
                "status": status,
                "summary": meta_text(meta, "summary", 1000, "作品简介")?,
                "schedule": meta_text(meta, "schedule", 80, "更新节奏")?,
                "cover": clean_meta_url(meta.get("cover").and_then(|v| v.as_str()).unwrap_or("")),
                "chapter_title": chapter_title,
            })
        }
        "gallery" => {
            let layout = match meta.get("layout").and_then(|v| v.as_str()).unwrap_or("grid") {
                "masonry" => "masonry",
                "single" => "single",
                _ => "grid",
            };
            let mut images: Vec<serde_json::Value> = Vec::new();
            if let Some(arr) = meta.get("images").and_then(|v| v.as_array()) {
                for item in arr {
                    if images.len() >= 40 {
                        break;
                    }
                    let (url_raw, caption) = if let Some(s) = item.as_str() {
                        (s.to_string(), String::new())
                    } else {
                        (
                            item.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                            item.get("caption")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .trim()
                                .chars()
                                .take(160)
                                .collect::<String>(),
                        )
                    };
                    let url = clean_meta_url(&url_raw);
                    if url.is_empty() {
                        continue;
                    }
                    images.push(serde_json::json!({ "url": url, "caption": caption }));
                }
            }
            if images.is_empty() {
                return Err(WriteError::BadRequest("图集至少需要上传一张图片".into()));
            }
            serde_json::json!({ "layout": layout, "images": images })
        }
        "review" => serde_json::json!({
            "summary": meta_text(meta, "summary", 240, "一句话结论")?,
            "pros": meta_list(meta, "pros", 8, 80),
            "cons": meta_list(meta, "cons", 8, 80),
            "recommend": meta_text(meta, "recommend", 120, "适合人群")?,
        }),
        _ => serde_json::json!({}),
    };
    if clean.to_string().chars().count() > 60_000 {
        return Err(WriteError::BadRequest("帖子配置内容过多".into()));
    }
    Ok(clean)
}

fn excerpt_from_text(text: &str) -> String {
    // 内嵌投票在正文中是 [poll=ID] 标记，摘要里去掉标记、折叠空白，避免列表页露出原始标记
    static POLL_MARK_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[poll=\d+\]").unwrap());
    let stripped = POLL_MARK_RE.replace_all(text, " ");
    let clean = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() <= 160 {
        return clean;
    }
    let mut out: String = clean.chars().take(160).collect();
    out.push('…');
    out
}

fn truncate_for_summary(text: &str, max_chars: usize) -> String {
    let clean = text.trim().replace(char::is_whitespace, " ");
    if clean.chars().count() <= max_chars {
        return clean;
    }
    let mut out: String = clean.chars().take(max_chars).collect();
    out.push('…');
    out
}

static MENTION_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"@([A-Za-z0-9_\-\p{Han}]+)").unwrap());

/// 从 Markdown 原文中解析 @提及 的用户名（去重、不区分大小写）。
fn extract_mentions(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for cap in MENTION_RE.captures_iter(text) {
        let name = cap[1].trim_matches('-').trim();
        if name.is_empty() {
            continue;
        }
        if !out.iter().any(|x| x.eq_ignore_ascii_case(name)) {
            out.push(name.to_string());
        }
    }
    out
}

/// 发帖/回复成功后写入通知：@提及优先，回复话题时再补一条给话题作者（已被 @ 则不重复）。
#[allow(clippy::too_many_arguments)]
async fn create_post_notifications(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    actor_user_id: i64,
    discussion_id: i64,
    post_id: i64,
    discussion_title: &str,
    content: &str,
    topic_author_id: Option<i64>,
    iso: &str,
    ts: i64,
) -> Result<(), sqlx::Error> {
    let mut recipients: Vec<i64> = Vec::new();
    for name in extract_mentions(content) {
        let row = sqlx::query(
            "SELECT id FROM forum_users
              WHERE auth_user_id IS NOT NULL AND TRIM(auth_user_id) <> '' AND id <> ?
                AND (username = ? COLLATE NOCASE OR display_name = ? COLLATE NOCASE)
              ORDER BY CASE WHEN username = ? COLLATE NOCASE THEN 0 ELSE 1 END, id ASC
              LIMIT 1",
        )
        .bind(actor_user_id)
        .bind(&name)
        .bind(&name)
        .bind(&name)
        .fetch_optional(&mut **tx)
        .await?;
        if let Some(r) = row {
            if let Ok(uid) = r.try_get::<i64, _>("id") {
                if !recipients.contains(&uid) {
                    recipients.push(uid);
                }
            }
        }
    }
    let short = truncate_for_summary(discussion_title, 40);
    for uid in &recipients {
        let message = format!("在《{short}》中提到了你");
        insert_notification(tx, *uid, actor_user_id, "mention", discussion_id, post_id, &message, iso, ts)
            .await?;
    }
    if let Some(owner) = topic_author_id {
        if owner != actor_user_id && !recipients.contains(&owner) {
            let linked: bool = sqlx::query(
                "SELECT CASE WHEN auth_user_id IS NOT NULL AND TRIM(auth_user_id) <> '' THEN 1 ELSE 0 END AS linked
                   FROM forum_users WHERE id = ?",
            )
            .bind(owner)
            .fetch_optional(&mut **tx)
            .await?
            .and_then(|r| r.try_get::<i64, _>("linked").ok())
            .unwrap_or(0)
                != 0;
            if linked {
                let message = format!("回复了你的话题《{short}》");
                insert_notification(tx, owner, actor_user_id, "reply", discussion_id, post_id, &message, iso, ts)
                    .await?;
            }
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn insert_notification(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    user_id: i64,
    actor_user_id: i64,
    kind: &str,
    discussion_id: i64,
    post_id: i64,
    message: &str,
    iso: &str,
    ts: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO forum_notifications
         (user_id, actor_user_id, kind, discussion_id, post_id, message, is_read, created_at, created_at_ts)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)",
    )
    .bind(user_id)
    .bind(actor_user_id)
    .bind(kind)
    .bind(discussion_id)
    .bind(post_id)
    .bind(message)
    .bind(iso)
    .bind(ts)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

static BAD_HREF_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?i)href="\s*(?:javascript|data|vbscript):[^"]*""#).unwrap());
static BAD_SRC_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?i)src="\s*(?:javascript|data|vbscript):[^"]*""#).unwrap());

/// 安全的 Markdown 渲染：先转义原始 HTML（关闭内嵌 HTML 执行），再渲染，
/// 最后过滤危险链接协议。返回 (safe_html, plain_text)。
pub fn markdown_to_safe_html(input: &str) -> (String, String) {
    use pulldown_cmark::{html, Options, Parser};
    // 先按 HTML 文本转义，保证原文里的 <script> 等只会被当作普通文字显示。
    let escaped = input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    let parser = Parser::new_ext(&escaped, options);
    let mut rendered = String::new();
    html::push_html(&mut rendered, parser);
    // pulldown-cmark 对链接/图片协议不做白名单过滤，这里兜底拦截 JS/Data 协议。
    let safe = BAD_HREF_RE.replace_all(&rendered, "href=\"#\"").to_string();
    let safe = BAD_SRC_RE.replace_all(&safe, "src=\"\"").to_string();
    let text = flarum::html_to_text(&safe);
    (safe, text)
}

enum Bind {
    Int(i64),
    Text(String),
}

fn build_discussion_filter(
    tag_ids: &[i64],
    keyword: Option<&str>,
    followed_tag_ids: Option<&[i64]>,
) -> (String, Vec<Bind>) {
    let mut clauses: Vec<String> = vec!["1=1".to_string()];
    let mut binds = Vec::new();
    if !tag_ids.is_empty() {
        let placeholders = vec!["?"; tag_ids.len()].join(",");
        clauses.push(format!(
            "EXISTS (SELECT 1 FROM forum_discussion_tags dt
                     WHERE dt.discussion_id = d.id AND dt.tag_id IN ({placeholders}))"
        ));
        for id in tag_ids {
            binds.push(Bind::Int(*id));
        }
    }
    if let Some(fids) = followed_tag_ids {
        if fids.is_empty() {
            clauses.push("0=1".to_string());
        } else {
            let placeholders = vec!["?"; fids.len()].join(",");
            clauses.push(format!(
                "EXISTS (SELECT 1 FROM forum_discussion_tags dt
                          WHERE dt.discussion_id = d.id AND dt.tag_id IN ({placeholders}))"
            ));
            for id in fids {
                binds.push(Bind::Int(*id));
            }
        }
    }
    if let Some(q) = keyword {
        let like = format!("%{}%", q.replace('%', "\\%").replace('_', "\\_"));
        clauses.push(
            "(d.title LIKE ? ESCAPE '\\' OR d.excerpt LIKE ? ESCAPE '\\'
              OR EXISTS (SELECT 1 FROM forum_posts p
                         WHERE p.discussion_id = d.id AND p.content_text LIKE ? ESCAPE '\\'))"
                .to_string(),
        );
        binds.push(Bind::Text(like.clone()));
        binds.push(Bind::Text(like.clone()));
        binds.push(Bind::Text(like));
    }
    (clauses.join(" AND "), binds)
}

fn row_to_tag(row: &sqlx::sqlite::SqliteRow) -> ForumTag {
    ForumTag {
        id: row.try_get("id").unwrap_or(0),
        name: row.try_get("name").unwrap_or_default(),
        slug: row.try_get("slug").unwrap_or_default(),
        description: row.try_get("description").unwrap_or_default(),
        color: row.try_get("color").unwrap_or_default(),
        icon: row.try_get("icon").unwrap_or_default(),
        parent_id: row.try_get("parent_id").ok().flatten(),
        position: row.try_get("position").unwrap_or(0),
        discussion_count: row.try_get("discussion_count").unwrap_or(0),
        children: Vec::new(),
    }
}

fn plain_user_from_row(row: &sqlx::sqlite::SqliteRow) -> ForumUser {
    ForumUser {
        id: row.try_get("id").unwrap_or(0),
        username: row.try_get("username").unwrap_or_default(),
        display_name: row.try_get("display_name").unwrap_or_default(),
        avatar_url: row.try_get("avatar_url").unwrap_or_default(),
        bio: row.try_get("bio").unwrap_or_default(),
        points: row.try_get("points").unwrap_or(0),
        level: row.try_get("level").unwrap_or(0),
        exp: row.try_get("exp").unwrap_or(0),
        catcoins: row.try_get("catcoins").unwrap_or(0),
        join_time: row.try_get("join_time").unwrap_or_default(),
        equipped: HashMap::new(),
        legacy_title: String::new(),
        badges: Vec::new(),
    }
}

fn row_to_user(row: &sqlx::sqlite::SqliteRow, prefix: &str) -> ForumUser {
    let get_str = |name: &str| -> String {
        row.try_get(format!("{prefix}_{name}").as_str())
            .unwrap_or_default()
    };
    let get_i64 = |name: &str| -> i64 {
        row.try_get(format!("{prefix}_{name}").as_str())
            .unwrap_or(0)
    };
    let id = row
        .try_get::<Option<i64>, _>(format!("{prefix}_id").as_str())
        .ok()
        .flatten()
        .unwrap_or(0);
    let username = get_str("username");
    let display_name = {
        let n = get_str("display_name");
        if n.trim().is_empty() { username.clone() } else { n }
    };
    ForumUser {
        id,
        username: if username.trim().is_empty() {
            "unknown".to_string()
        } else {
            username
        },
        display_name: if display_name.trim().is_empty() {
            "未知用户".to_string()
        } else {
            display_name
        },
        avatar_url: get_str("avatar_url"),
        bio: get_str("bio"),
        points: get_i64("points"),
        level: get_i64("level"),
        exp: get_i64("exp"),
        catcoins: get_i64("catcoins"),
        join_time: String::new(),
        equipped: HashMap::new(),
        legacy_title: String::new(),
        badges: Vec::new(),
    }
}

fn build_tag_tree(flat: Vec<ForumTag>) -> Vec<ForumTag> {
    let mut by_parent: HashMap<Option<i64>, Vec<ForumTag>> = HashMap::new();
    for tag in flat {
        by_parent.entry(tag.parent_id).or_default().push(tag);
    }
    fn attach(id: Option<i64>, by_parent: &mut HashMap<Option<i64>, Vec<ForumTag>>) -> Vec<ForumTag> {
        let mut list = by_parent.remove(&id).unwrap_or_default();
        list.sort_by_key(|t| (t.position, t.id));
        for tag in &mut list {
            tag.children = attach(Some(tag.id), by_parent);
        }
        list
    }
    attach(None, &mut by_parent)
}

/// 站点级论坛存储（按 Host 解析站点，懒加载 SQLite）。
#[derive(Clone)]
pub struct ForumStores {
    stores: HashMap<String, Arc<ForumStore>>,
    fallback: Arc<ForumStore>,
}

impl ForumStores {
    pub fn new(stores: HashMap<String, Arc<ForumStore>>) -> Self {
        let fallback = stores
            .values()
            .next()
            .cloned()
            .unwrap_or_else(|| Arc::new(ForumStore::new(Path::new("data"))));
        Self { stores, fallback }
    }

    pub fn get(&self, site_id: &str) -> Arc<ForumStore> {
        self.stores.get(site_id).cloned().unwrap_or_else(|| self.fallback.clone())
    }

    /// 返回全部站点的论坛存储（用于账号资料跨站同步等需要遍历所有站点的场景）。
    pub fn all(&self) -> Vec<Arc<ForumStore>> {
        let mut out: Vec<Arc<ForumStore>> = self.stores.values().cloned().collect();
        if !self.stores.values().any(|s| Arc::ptr_eq(s, &self.fallback)) {
            out.push(self.fallback.clone());
        }
        out
    }

    /// 关闭全部站点论坛数据库连接池（用于整实例恢复前释放文件句柄）。
    pub async fn close_all(&self) {
        for store in self.stores.values() {
            store.close_db().await;
        }
        self.fallback.close_db().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_tag_tree_and_escapes_like() {
        let tags = vec![
            ForumTag { id: 1, name: "AI".into(), parent_id: None, ..Default::default() },
            ForumTag { id: 2, name: "Maya".into(), parent_id: Some(1), ..Default::default() },
        ];
        let tree = build_tag_tree(tags);
        assert_eq!(tree.len(), 1);
        assert_eq!(tree[0].children.len(), 1);
        assert_eq!(tree[0].children[0].name, "Maya");

        let (sql, binds) = build_discussion_filter(&[1, 2], Some("50%_x"), None);
        assert!(sql.contains("IN (?,?)"));
        assert_eq!(binds.len(), 5);
        match &binds[2] {
            Bind::Text(t) => assert_eq!(t, "%50\\%\\_x%"),
            _ => panic!("expected text bind"),
        }
    }

    #[test]
    fn markdown_renderer_blocks_raw_html_and_js_links() {
        let (html, text) = markdown_to_safe_html(
            "**你好**\n\n<script>alert(1)</script>\n\n[点我](javascript:alert(1))\n\n![x](data:image/svg+xml,<svg onload=alert(1)>)\n\n![y](data:image/png;base64,AAAA)",
        );
        assert!(html.contains("<strong>你好</strong>"), "{html}");
        assert!(!html.to_lowercase().contains("<script"), "{html}");
        assert!(!html.to_lowercase().contains("javascript:"), "{html}");
        assert!(!html.to_lowercase().contains("src=\"data:"), "dangerous image src should be dropped: {html}");
        assert!(!html.to_lowercase().contains("src=\"javascript:"), "{html}");
        assert!(text.contains("你好"));
    }

    #[tokio::test]
    async fn forum_write_lifecycle_and_moderation() {
        let dir = std::env::temp_dir().join(format!(
            "molecule-forum-p1-{}-{}",
            std::process::id(),
            rand::random::<u32>()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = ForumStore::new(&dir);
        let __pool = store.pool().await.unwrap();
        let pool = &__pool;
        sqlx::query("INSERT INTO forum_tags (id, name, slug, parent_id, position) VALUES (99, '分类', 'cat', NULL, 1)")
            .execute(pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO forum_tags (id, name, slug, parent_id, position) VALUES (100, '测试版块', 'test', 99, 1)")
            .execute(pool)
            .await
            .unwrap();

        let alice = store
            .ensure_engine_user("u1", "alice", "Alice", "")
            .await
            .unwrap();
        let bob = store
            .ensure_engine_user("u2", "bob", "Bob", "")
            .await
            .unwrap();
        // 同一账号重复解析必须复用同一论坛身份
        let alice_again = store
            .ensure_engine_user("u1", "alice", "Alice", "")
            .await
            .unwrap();
        assert_eq!(alice.id, alice_again.id);

        // 父分类不是具体版块，不能拿来发帖
        assert!(store.create_discussion(alice.id, "测试主题", "正文", &[99]).await.is_err());
        let id = store
            .create_discussion(
                alice.id,
                "测试主题",
                "**你好** <script>alert(1)</script> [x](javascript:alert(1))",
                &[100],
            )
            .await
            .unwrap();
        let detail = store.discussion(id).await.unwrap().unwrap();
        assert_eq!(detail.discussion.comment_count, 1);
        assert!(detail.discussion.tags.iter().any(|t| t.id == 100));
        assert!(!detail.posts[0].content_html.contains("<script"));
        assert!(!detail.posts[0].content_html.contains("javascript:"));

        let (post_id, number) = store.create_reply(id, bob.id, "第一条回复", false).await.unwrap();
        assert_eq!(number, 2);
        assert!(store.delete_post(post_id, alice.id, false).await.is_err());
        assert!(store.edit_post(post_id, alice.id, false, "越权编辑").await.is_err());
        assert_eq!(store.edit_post(post_id, bob.id, false, "改过的回复").await.unwrap(), id);
        store.delete_post(post_id, bob.id, false).await.unwrap();
        let d2 = store.discussion(id).await.unwrap().unwrap();
        assert_eq!(d2.discussion.comment_count, 1);
        assert_eq!(d2.posts.len(), 1);

        store.moderate_discussion(id, Some(true), Some(true), Some(true)).await.unwrap();
        assert!(matches!(
            store.create_reply(id, alice.id, "锁定后回复", false).await,
            Err(WriteError::Locked)
        ));
        // 版主可绕过锁定
        let (mod_post, _) = store.create_reply(id, alice.id, "版主回复", true).await.unwrap();
        assert!(mod_post > 0);
        store.edit_discussion(id, alice.id, false, Some("锁定后改标题"), None).await.unwrap_err();

        store.delete_discussion(id, alice.id, false).await.unwrap();
        assert!(store.discussion(id).await.unwrap().is_none());
        let stats = store.stats().await.unwrap();
        assert_eq!(stats.discussions, 0);
        assert_eq!(stats.posts, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn forum_p2_votes_notifications_reports() {
        let dir = std::env::temp_dir().join(format!(
            "molecule-forum-p2-{}-{}",
            std::process::id(),
            rand::random::<u32>()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = ForumStore::new(&dir);
        let __pool = store.pool().await.unwrap();
        let pool = &__pool;
        sqlx::query("INSERT INTO forum_tags (id, name, slug, parent_id, position) VALUES (99, '分类', 'cat', NULL, 1)")
            .execute(pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO forum_tags (id, name, slug, parent_id, position) VALUES (100, '测试版块', 'test', 99, 1)")
            .execute(pool)
            .await
            .unwrap();
        let alice = store
            .ensure_engine_user("u1", "alice", "Alice", "")
            .await
            .unwrap();
        let bob = store
            .ensure_engine_user("u2", "bob", "Bob", "")
            .await
            .unwrap();

        // 发帖 @bob -> bob 收到提及通知
        let did = store
            .create_discussion(alice.id, "通知测试", "hello @bob 看这里", &[100])
            .await
            .unwrap();
        let first_post_id = store.discussion(did).await.unwrap().unwrap().posts[0].id;
        let (bob_items, bob_unread) = store.notifications("u2", 20).await.unwrap();
        assert_eq!(bob_unread, 1);
        assert_eq!(bob_items[0].kind, "mention");
        assert_eq!(bob_items[0].discussion_id, Some(did));
        assert!(bob_items[0].message.contains("提到了你"));
        store
            .mark_notification_read("u2", bob_items[0].id)
            .await
            .unwrap();
        assert_eq!(store.notifications("u2", 20).await.unwrap().1, 0);
        // 不能标记别人的通知
        assert!(store.mark_notification_read("u2", 999_999).await.is_err());

        // 回复里 @alice：只发提及通知，不重复发“回复了你的话题”
        let (reply_id, _) = store
            .create_reply(did, bob.id, "@alice 收到啦", false)
            .await
            .unwrap();
        assert!(reply_id > 0);
        let (alice_items, alice_unread) = store.notifications("u1", 20).await.unwrap();
        assert_eq!(alice_unread, 1);
        assert_eq!(alice_items[0].kind, "mention");
        assert!(alice_items[0].message.contains("提到了你"));

        // 不带 @ 的回复：通知话题作者
        let (reply2_id, _) = store
            .create_reply(did, bob.id, "再回一条", false)
            .await
            .unwrap();
        let (alice_items2, alice_unread2) = store.notifications("u1", 20).await.unwrap();
        assert_eq!(alice_unread2, 2);
        assert_eq!(alice_items2[0].kind, "reply");
        assert!(alice_items2[0].message.contains("回复了你的话题"));
        // 自己回复自己的话题不通知
        store.create_reply(did, alice.id, "自己补充一句", false).await.unwrap();
        assert_eq!(store.notifications("u1", 20).await.unwrap().1, 2);
        store.mark_all_notifications_read("u1").await.unwrap();
        assert_eq!(store.notifications("u1", 20).await.unwrap().1, 0);

        // 主题与楼层点赞 toggle，详情按查看者回填 voted
        assert_eq!(store.toggle_discussion_vote(did, "u1").await.unwrap(), (true, 1));
        assert_eq!(store.toggle_discussion_vote(did, "u1").await.unwrap(), (false, 0));
        assert_eq!(store.toggle_discussion_vote(did, "u2").await.unwrap(), (true, 1));
        let bob_view = store.discussion_for(did, Some("u2")).await.unwrap().unwrap();
        assert!(bob_view.discussion.voted);
        let guest_view = store.discussion(did).await.unwrap().unwrap();
        assert!(!guest_view.discussion.voted);

        assert_eq!(store.toggle_post_vote(first_post_id, "u1").await.unwrap(), (true, 1));
        let alice_view = store.discussion_for(did, Some("u1")).await.unwrap().unwrap();
        assert!(alice_view.posts[0].voted);
        assert_eq!(store.toggle_post_vote(first_post_id, "u1").await.unwrap(), (false, 0));
        assert_eq!(store.toggle_post_vote(first_post_id, "u2").await.unwrap(), (true, 1));
        assert_eq!(store.toggle_post_vote(first_post_id, "u2").await.unwrap(), (false, 0));
        assert!(!store.discussion_for(did, Some("u2")).await.unwrap().unwrap().posts[0].voted);

        // 举报去重 + 版主删除被举报楼层
        let rid = store
            .create_report(bob.id, "post", reply2_id, "垃圾广告", "看起来像广告")
            .await
            .unwrap();
        assert!(matches!(
            store
                .create_report(bob.id, "post", reply2_id, "垃圾广告", "")
                .await,
            Err(WriteError::Conflict(_))
        ));
        assert!(store.create_report(bob.id, "post", 999_999, "其他", "").await.is_err());
        assert_eq!(store.reports(50).await.unwrap().len(), 1);
        store
            .resolve_report(rid, alice.id, "resolved", true)
            .await
            .unwrap();
        assert_eq!(store.reports(50).await.unwrap().len(), 0);
        let after = store.discussion_for(did, Some("u1")).await.unwrap().unwrap();
        assert!(after.posts.iter().all(|p| p.id != reply2_id));
        assert_eq!(after.discussion.comment_count, after.posts.len() as i64);

        // 被举报的是首楼时删除整个话题
        let did2 = store
            .create_discussion(alice.id, "被举报的话题", "正文", &[100])
            .await
            .unwrap();
        let rid2 = store
            .create_report(bob.id, "discussion", did2, "侵权抄袭", "")
            .await
            .unwrap();
        store
            .resolve_report(rid2, alice.id, "resolved", true)
            .await
            .unwrap();
        assert!(store.discussion(did2).await.unwrap().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn flarum_author_identity_bind_merge_and_snapshot_preserve() {
        let dir = std::env::temp_dir().join(format!(
            "molecule-forum-claim-{}-{}",
            std::process::id(),
            rand::random::<u32>()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = ForumStore::new(&dir);
        let __pool = store.pool().await.unwrap();
        let pool = &__pool;
        sqlx::query("INSERT INTO forum_tags (id, name, slug, parent_id, position) VALUES (99, '分类', 'cat', NULL, 1)")
            .execute(pool).await.unwrap();
        sqlx::query("INSERT INTO forum_tags (id, name, slug, parent_id, position) VALUES (100, '测试版块', 'test', 99, 1)")
            .execute(pool).await.unwrap();

        // 历史作者 7：有话题，尚未绑定引擎账号
        sqlx::query("INSERT INTO forum_users (id, username, display_name, join_time) VALUES (7, 'oldalice', '老 Alice', '2025-01-01T00:00:00Z')")
            .execute(pool).await.unwrap();
        let d7 = store.create_discussion(7, "历史话题", "旧帖子", &[100]).await.unwrap();
        let profile = ImportedForumProfile {
            username: "oldalice".into(),
            display_name: "Alice 原站昵称".into(),
            avatar_url: "https://example.com/a.png".into(),
            bio: "原站简介".into(),
            join_time: "2025-01-01T00:00:00Z".into(),
        };
        assert_eq!(
            store.bind_imported_identity(7, "flarum-7", Some(&profile)).await.unwrap(),
            BindOutcome::Bound
        );
        let detail = store.discussion(d7).await.unwrap().unwrap();
        assert_eq!(detail.discussion.user.id, 7);
        assert_eq!(detail.discussion.user.display_name, "Alice 原站昵称");
        assert_eq!(detail.discussion.user.avatar_url, "https://example.com/a.png");
        assert_eq!(
            store.bind_imported_identity(7, "flarum-7", None).await.unwrap(),
            BindOutcome::AlreadyBound
        );
        assert!(matches!(
            store.bind_imported_identity(7, "u-other", None).await,
            Err(WriteError::Conflict(_))
        ));

        // 历史作者 8：未绑定；引擎账号 u99 已在新论坛发过帖 -> 认领时把新内容并回历史作者行 8
        sqlx::query("INSERT INTO forum_users (id, username, display_name) VALUES (8, 'oldbob', '老 Bob')")
            .execute(pool).await.unwrap();
        let d8 = store.create_discussion(8, "Bob 历史话题", "旧帖", &[100]).await.unwrap();
        let newbob = store.ensure_engine_user("u99", "newbob", "新 Bob", "").await.unwrap();
        let d_new = store.create_discussion(newbob.id, "Bob 新话题", "新帖", &[100]).await.unwrap();
        assert_eq!(
            store.bind_imported_identity(8, "u99", Some(&ImportedForumProfile {
                username: "oldbob".into(),
                display_name: "Bob 原站昵称".into(),
                ..Default::default()
            })).await.unwrap(),
            BindOutcome::Merged
        );
        let merged_old = store.discussion(d8).await.unwrap().unwrap();
        let merged_new = store.discussion(d_new).await.unwrap().unwrap();
        assert_eq!(merged_old.discussion.user.id, 8, "历史作者 id 应保持不变");
        assert_eq!(merged_new.discussion.user.id, 8, "新帖归属应并回历史作者行");
        let remaining_rid: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM forum_users WHERE id = ?")
            .bind(newbob.id).fetch_one(pool).await.unwrap();
        assert_eq!(remaining_rid, 0, "重复的本地论坛身份行应被移除");
        let rebound = store.ensure_engine_user("u99", "newbob", "新 Bob", "").await.unwrap();
        assert_eq!(rebound.id, 8, "登录应直接命中保留的历史作者行");

        // 历史作者 10：原公开快照里没出现过（无发帖） -> 新建论坛身份并绑定
        // （id 9 已被上面 ensure_engine_user 自动分配，避免复用）
        assert_eq!(
            store.bind_imported_identity(10, "flarum-10", Some(&ImportedForumProfile {
                username: "charlie".into(),
                display_name: "Charlie".into(),
                ..Default::default()
            })).await.unwrap(),
            BindOutcome::Created
        );
        let c = store.ensure_engine_user("flarum-10", "charlie", "Charlie", "").await.unwrap();
        assert_eq!(c.id, 10, "登录后应直接命中已绑定身份");

        // 刷新公开快照后，已有绑定关系不能丢失
        let mut snap = ForumSnapshot::default();
        snap.tags.push(ForumTag { id: 100, name: "测试版块".into(), slug: "test".into(), parent_id: Some(99), ..Default::default() });
        snap.users.push(ForumUser { id: 7, username: "oldalice".into(), display_name: "Alice".into(), ..Default::default() });
        snap.discussions.push(SnapshotDiscussion {
            id: 500, title: "刷新后历史话题".into(), user_id: 7, last_posted_user_id: 7,
            comment_count: 1, ..Default::default()
        });
        snap.posts.push(SnapshotPost { id: 501, discussion_id: 500, number: 1, user_id: 7, ..Default::default() });
        snap.discussion_tags.push((500, 100));
        store.replace_snapshot(&snap).await.unwrap();
        let auth: Option<String> = sqlx::query_scalar("SELECT auth_user_id FROM forum_users WHERE id = 7")
            .fetch_one(pool).await.unwrap();
        assert_eq!(auth.as_deref(), Some("flarum-7"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}