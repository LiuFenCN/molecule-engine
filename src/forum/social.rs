//! 社区扩展（P2-5）：收藏 / 合集 / 浏览历史 / 关注 / 学习中心 / 评价中心 /
//! 商品评价 / 内嵌投票 / 自定义聊天表情 / 旧版荣誉徽章与资历称号 / 楼中楼回复。
//!
//! 这些能力吸收自原站 `cathi-shop`、`cathi-review` 与旧 `fcl/quest/ranks` 扩展，
//! 但表结构、接口与交互全部按分子引擎的 Rust + SQLite 架构重新设计，
//! 不照搬 PHP 旧实现，也不为旧任务/旧经验另建一套重复体系。
use super::{now_iso, ForumStore, ForumUser, WriteError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;

pub const MAX_COLLECTIONS_PER_USER: i64 = 20;
pub const MAX_COLLECTION_ITEMS: i64 = 200;
pub const MAX_COLLECTION_TITLE_CHARS: usize = 40;
pub const MAX_SHOP_REVIEW_CHARS: usize = 500;
pub const MAX_POLL_OPTIONS: usize = 20;
pub const MAX_POLL_QUESTION_CHARS: usize = 200;
pub const MAX_POLL_OPTION_CHARS: usize = 80;
pub const MAX_EMOJI_BYTES: usize = 1024 * 1024;
pub const MAX_EMOJI_PER_USER: i64 = 80;

pub const REVIEW_TYPE_KEYS: &[&str] = &["game", "movie", "company", "hardware", "software", "course"];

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

fn j_str(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

fn j_i64(v: &Value, key: &str) -> i64 {
    match v.get(key) {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(0),
        Some(Value::Bool(b)) => *b as i64,
        _ => 0,
    }
}

fn j_opt_i64(v: &Value, key: &str) -> Option<i64> {
    match v.get(key) {
        Some(Value::Null) | None => None,
        Some(Value::Number(n)) => n.as_i64(),
        Some(Value::String(s)) => s.trim().parse().ok(),
        _ => None,
    }
}

fn j_f64(v: &Value, key: &str) -> f64 {
    match v.get(key) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn parse_json_array(s: &str) -> Vec<Value> {
    serde_json::from_str::<Value>(s)
        .ok()
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

fn parse_steps(s: &str) -> Vec<String> {
    parse_json_array(s)
        .into_iter()
        .map(|v| match v {
            Value::String(s) => s,
            other => other.to_string(),
        })
        .filter(|s| !s.trim().is_empty())
        .collect()
}

fn steps_to_json(steps: &[String]) -> String {
    serde_json::to_string(steps).unwrap_or_else(|_| "[]".to_string())
}

fn parse_i64_list(s: &str) -> Vec<i64> {
    parse_json_array(s)
        .into_iter()
        .filter_map(|v| v.as_i64().or_else(|| v.as_str()?.trim().parse().ok()))
        .collect()
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/* ------------------------------------------------------------------ */
/* 结构体                                                               */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Badge {
    pub id: i64,
    pub name: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default, rename = "kind")]
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LegacyLevel {
    pub id: i64,
    pub name: String,
    pub min_exp_required: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UserIdentity {
    pub legacy_title: String,
    pub legacy_exp: i64,
    pub badges: Vec<Badge>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UserProfile {
    pub user: ForumUser,
    pub badges: Vec<Badge>,
    pub legacy_title: String,
    pub legacy_exp: i64,
    pub followers: i64,
    pub following: i64,
    pub topics: i64,
    pub posts: i64,
    #[serde(default)]
    pub bookmarks: i64,
    #[serde(default)]
    pub likes_received: i64,
    pub is_following: bool,
    pub is_self: bool,
    pub followed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SavedDiscussion {
    pub discussion_id: i64,
    pub title: String,
    pub slug: String,
    #[serde(default)]
    pub excerpt: String,
    pub comment_count: i64,
    pub votes: i64,
    pub author_name: String,
    pub created_at: String,
    pub saved_at: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Collection {
    pub id: i64,
    pub user_id: i64,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub is_public: bool,
    #[serde(default)]
    pub kind: String,
    pub item_count: i64,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub owner_name: String,
    #[serde(default)]
    pub is_owner: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<SavedDiscussion>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Tutorial {
    pub id: i64,
    pub title: String,
    #[serde(default)]
    pub cat: String,
    #[serde(default)]
    pub level: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub steps: Vec<String>,
    #[serde(default)]
    pub minutes: i64,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub topic_id: Option<i64>,
    #[serde(default)]
    pub sort: i64,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub steps_done: Vec<i64>,
    #[serde(default)]
    pub percent: i64,
    #[serde(default)]
    pub completed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LearnProgress {
    pub tutorial_id: i64,
    pub steps_done: Vec<i64>,
    pub percent: i64,
    pub completed: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ReviewSubject {
    pub id: i64,
    #[serde(rename = "type")]
    pub type_: String,
    pub title: String,
    pub slug: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub cover_pos: String,
    #[serde(default)]
    pub meta: Option<Value>,
    pub rating_count: i64,
    pub rating_sum: f64,
    pub score: f64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ReviewRating {
    pub id: i64,
    pub subject_id: i64,
    pub user_id: i64,
    #[serde(default)]
    pub user: ForumUser,
    #[serde(default)]
    pub scores: HashMap<String, i64>,
    pub overall: i64,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub region: String,
    #[serde(default)]
    pub age_band: String,
    #[serde(default)]
    pub gender: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ReviewSubjectDetail {
    pub subject: ReviewSubject,
    pub ratings: Vec<ReviewRating>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub my_rating: Option<ReviewRating>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ShopReview {
    pub id: i64,
    pub order_id: i64,
    #[serde(default)]
    pub order_no: String,
    pub product_id: i64,
    #[serde(default)]
    pub product_name: String,
    #[serde(default)]
    pub user: ForumUser,
    pub rating: i64,
    #[serde(default)]
    pub content: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ShopReviewSummary {
    pub items: Vec<ShopReview>,
    pub total: i64,
    pub avg: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Poll {
    pub id: i64,
    pub user_id: i64,
    pub question: String,
    pub options: Vec<String>,
    pub counts: Vec<i64>,
    pub total: i64,
    #[serde(default)]
    pub my_vote: Option<i64>,
    pub created_at: String,
    #[serde(default)]
    pub discussion_id: Option<i64>,
    #[serde(default)]
    pub discussion_title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChatEmoji {
    pub id: i64,
    pub user_id: i64,
    pub name: String,
    pub hash: String,
    pub ext: String,
    pub url: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SocialImportSummary {
    pub tutorials: usize,
    pub subjects: usize,
    pub ratings: usize,
    pub badges: usize,
    pub badge_users: usize,
    pub legacy_profiles: usize,
    pub reply_parents: usize,
}

/* ------------------------------------------------------------------ */
/* 扩展表                                                               */
/* ------------------------------------------------------------------ */

pub async fn init_social_schema(pool: &SqlitePool) -> crate::Result<()> {
    let statements = [
        "CREATE TABLE IF NOT EXISTS forum_bookmarks (
            user_id INTEGER NOT NULL,
            discussion_id INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (user_id, discussion_id)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_bookmarks_user ON forum_bookmarks(user_id, created_at DESC)",
        "CREATE TABLE IF NOT EXISTS forum_view_history (
            user_id INTEGER NOT NULL,
            discussion_id INTEGER NOT NULL,
            viewed_at TEXT NOT NULL DEFAULT '',
            viewed_ts INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, discussion_id)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_view_history_user ON forum_view_history(user_id, viewed_ts DESC)",
        "CREATE TABLE IF NOT EXISTS forum_collections (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            is_public INTEGER NOT NULL DEFAULT 0,
            kind TEXT NOT NULL DEFAULT 'fav',
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_collections_user ON forum_collections(user_id, updated_at DESC)",
        "CREATE TABLE IF NOT EXISTS forum_collection_items (
            collection_id INTEGER NOT NULL,
            discussion_id INTEGER NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (collection_id, discussion_id)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_collection_items_disc ON forum_collection_items(discussion_id)",
        "CREATE TABLE IF NOT EXISTS forum_follows (
            follower_id INTEGER NOT NULL,
            followee_id INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (follower_id, followee_id)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_follows_followee ON forum_follows(followee_id, created_at DESC)",
        "CREATE TABLE IF NOT EXISTS forum_tag_follows (
            user_id INTEGER NOT NULL,
            tag_id INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (user_id, tag_id)
        )",
        "CREATE TABLE IF NOT EXISTS forum_learn_tutorials (
            id INTEGER PRIMARY KEY,
            title TEXT NOT NULL DEFAULT '',
            cat TEXT NOT NULL DEFAULT '',
            level TEXT NOT NULL DEFAULT '',
            summary TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL DEFAULT '',
            steps TEXT NOT NULL DEFAULT '[]',
            minutes INTEGER NOT NULL DEFAULT 0,
            author TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT '',
            topic_id INTEGER,
            sort INTEGER NOT NULL DEFAULT 0,
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_learn_tutorials_sort ON forum_learn_tutorials(active, sort, id)",
        "CREATE TABLE IF NOT EXISTS forum_learn_progress (
            user_id INTEGER NOT NULL,
            tutorial_id INTEGER NOT NULL,
            steps_done TEXT NOT NULL DEFAULT '[]',
            percent INTEGER NOT NULL DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (user_id, tutorial_id)
        )",
        "CREATE TABLE IF NOT EXISTS forum_review_subjects (
            id INTEGER PRIMARY KEY,
            type TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            slug TEXT NOT NULL UNIQUE,
            subtitle TEXT NOT NULL DEFAULT '',
            cover TEXT NOT NULL DEFAULT '',
            cover_pos TEXT NOT NULL DEFAULT '50% 50%',
            external_id TEXT,
            meta TEXT,
            rating_count INTEGER NOT NULL DEFAULT 0,
            rating_sum REAL NOT NULL DEFAULT 0,
            score REAL NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_review_subjects_type ON forum_review_subjects(type, score DESC, id)",
        "CREATE TABLE IF NOT EXISTS forum_review_ratings (
            id INTEGER PRIMARY KEY,
            subject_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            scores TEXT NOT NULL DEFAULT '{}',
            overall INTEGER NOT NULL DEFAULT 0,
            content TEXT NOT NULL DEFAULT '',
            region TEXT NOT NULL DEFAULT '',
            age_band TEXT NOT NULL DEFAULT '',
            gender TEXT NOT NULL DEFAULT '',
            status INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT '',
            UNIQUE(subject_id, user_id)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_review_ratings_subject ON forum_review_ratings(subject_id, status, id DESC)",
        "CREATE TABLE IF NOT EXISTS forum_shop_reviews (
            id INTEGER PRIMARY KEY,
            order_id INTEGER NOT NULL,
            order_no TEXT NOT NULL DEFAULT '',
            user_id INTEGER NOT NULL,
            product_id INTEGER NOT NULL,
            rating INTEGER NOT NULL DEFAULT 0,
            content TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT '',
            UNIQUE(order_id, product_id)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_shop_reviews_product ON forum_shop_reviews(product_id, id DESC)",
        "CREATE TABLE IF NOT EXISTS forum_inline_polls (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            discussion_id INTEGER,
            post_id INTEGER,
            question TEXT NOT NULL DEFAULT '',
            options TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE TABLE IF NOT EXISTS forum_inline_poll_votes (
            poll_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            option_idx INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (poll_id, user_id)
        )",
        "CREATE TABLE IF NOT EXISTS forum_chat_emojis (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            hash TEXT NOT NULL DEFAULT '',
            ext TEXT NOT NULL DEFAULT 'png',
            created_at TEXT NOT NULL DEFAULT '',
            UNIQUE(user_id, hash)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_chat_emojis_hash ON forum_chat_emojis(hash)",
        "CREATE TABLE IF NOT EXISTS forum_badges (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT '#58d6a6',
            description TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL DEFAULT 'rank',
            sort INTEGER NOT NULL DEFAULT 0
        )",
        "CREATE TABLE IF NOT EXISTS forum_user_badges (
            user_id INTEGER NOT NULL,
            badge_id INTEGER NOT NULL,
            awarded_at TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (user_id, badge_id)
        )",
        "CREATE TABLE IF NOT EXISTS forum_legacy_levels (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL DEFAULT '',
            min_exp_required INTEGER NOT NULL DEFAULT 0
        )",
        "CREATE TABLE IF NOT EXISTS forum_legacy_profiles (
            user_id INTEGER PRIMARY KEY,
            exp INTEGER NOT NULL DEFAULT 0,
            level_name TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE TABLE IF NOT EXISTS forum_post_parents (
            post_id INTEGER PRIMARY KEY,
            parent_post_id INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_post_parents_parent ON forum_post_parents(parent_post_id)",
    ];
    for sql in statements {
        sqlx::query(sql).execute(pool).await?;
    }
    Ok(())
}

/* ------------------------------------------------------------------ */
/* 导入                                                                 */
/* ------------------------------------------------------------------ */

pub async fn import_social_json(
    store: &ForumStore,
    root: &Value,
) -> Result<SocialImportSummary, WriteError> {
    let __pool = store.pool().await.map_err(|e| WriteError::Internal(e.to_string()))?;
    let pool = &__pool;
    let mut summary = SocialImportSummary::default();

    for t in root.get("tutorials").and_then(|v| v.as_array()).into_iter().flatten() {
        let steps = match t.get("steps") {
            Some(Value::String(s)) => parse_steps(s),
            Some(Value::Array(arr)) => arr
                .iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect(),
            _ => Vec::new(),
        };
        let id = j_i64(t, "id");
        if id <= 0 {
            continue;
        }
        sqlx::query(
            "INSERT INTO forum_learn_tutorials
             (id, title, cat, level, summary, content, steps, minutes, author, icon, topic_id, sort, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               title=excluded.title, cat=excluded.cat, level=excluded.level, summary=excluded.summary,
               content=excluded.content, steps=excluded.steps, minutes=excluded.minutes,
               author=excluded.author, icon=excluded.icon, topic_id=excluded.topic_id,
               sort=excluded.sort, active=excluded.active, updated_at=excluded.updated_at",
        )
        .bind(id)
        .bind(j_str(t, "title"))
        .bind(j_str(t, "cat"))
        .bind(j_str(t, "level"))
        .bind(j_str(t, "summary"))
        .bind(j_str(t, "content"))
        .bind(steps_to_json(&steps))
        .bind(j_i64(t, "minutes"))
        .bind(j_str(t, "author"))
        .bind(j_str(t, "icon"))
        .bind(j_opt_i64(t, "topic_id"))
        .bind(j_i64(t, "sort"))
        .bind(if j_i64(t, "active") == 0 { 0 } else { 1 })
        .bind(norm_ts(t.get("created_at")))
        .bind(norm_ts(t.get("updated_at")))
        .execute(pool)
        .await?;
        summary.tutorials += 1;
    }

    for s in root.get("subjects").and_then(|v| v.as_array()).into_iter().flatten() {
        let id = j_i64(s, "id");
        let slug = j_str(s, "slug");
        if id <= 0 || slug.trim().is_empty() {
            continue;
        }
        let meta = match s.get("meta") {
            Some(Value::String(v)) if !v.trim().is_empty() => Some(v.clone()),
            Some(Value::Object(_)) | Some(Value::Array(_)) => Some(s.get("meta").unwrap().to_string()),
            _ => None,
        };
        let external_id = match s.get("external_id") {
            Some(Value::String(v)) if !v.trim().is_empty() => Some(v.clone()),
            Some(Value::Number(n)) => Some(n.to_string()),
            _ => None,
        };
        sqlx::query(
            "INSERT INTO forum_review_subjects
             (id, type, title, slug, subtitle, cover, cover_pos, external_id, meta, rating_count, rating_sum, score, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               type=excluded.type, title=excluded.title, slug=excluded.slug, subtitle=excluded.subtitle,
               cover=excluded.cover, cover_pos=excluded.cover_pos, external_id=excluded.external_id,
               meta=excluded.meta, updated_at=excluded.updated_at",
        )
        .bind(id)
        .bind(j_str(s, "type"))
        .bind(j_str(s, "title"))
        .bind(slug)
        .bind(j_str(s, "subtitle"))
        .bind(j_str(s, "cover"))
        .bind(if j_str(s, "cover_pos").is_empty() { "50% 50%".to_string() } else { j_str(s, "cover_pos") })
        .bind(external_id)
        .bind(meta)
        .bind(j_i64(s, "rating_count"))
        .bind(j_f64(s, "rating_sum"))
        .bind(j_f64(s, "score"))
        .bind(norm_ts(s.get("created_at")))
        .bind(norm_ts(s.get("updated_at")))
        .execute(pool)
        .await?;
        summary.subjects += 1;
    }

    for r in root.get("ratings").and_then(|v| v.as_array()).into_iter().flatten() {
        let subject_id = j_i64(r, "subject_id");
        let user_id = j_i64(r, "user_id");
        let id = j_i64(r, "id");
        if subject_id <= 0 || user_id <= 0 {
            continue;
        }
        let scores = match r.get("scores") {
            Some(Value::String(s)) => serde_json::from_str::<Value>(s)
                .ok()
                .and_then(|v| v.as_object().cloned())
                .map(Value::Object)
                .unwrap_or_else(|| json!({})),
            Some(Value::Object(o)) => Value::Object(o.clone()),
            _ => json!({}),
        };
        let scores_text = scores.to_string();
        let created = norm_ts(r.get("created_at"));
        let updated = norm_ts(r.get("updated_at"));
        sqlx::query("DELETE FROM forum_review_ratings WHERE subject_id = ? AND user_id = ? AND id <> ?")
            .bind(subject_id)
            .bind(user_id)
            .bind(id)
            .execute(pool)
            .await?;
        sqlx::query(
            "INSERT INTO forum_review_ratings
             (id, subject_id, user_id, scores, overall, content, region, age_band, gender, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               subject_id=excluded.subject_id, user_id=excluded.user_id, scores=excluded.scores,
               overall=excluded.overall, content=excluded.content, region=excluded.region,
               age_band=excluded.age_band, gender=excluded.gender, status=excluded.status,
               updated_at=excluded.updated_at",
        )
        .bind(id)
        .bind(subject_id)
        .bind(user_id)
        .bind(scores_text)
        .bind(j_i64(r, "overall"))
        .bind(j_str(r, "content"))
        .bind(j_str(r, "region"))
        .bind(j_str(r, "age_band"))
        .bind(j_str(r, "gender"))
        .bind(if j_i64(r, "status") == 0 { 0 } else { 1 })
        .bind(created)
        .bind(updated)
        .execute(pool)
        .await?;
        summary.ratings += 1;
    }
    recompute_all_subject_scores(pool).await?;

    let mut levels: Vec<LegacyLevel> = Vec::new();
    if let Some(legacy) = root.get("legacy") {
        for l in legacy.get("levels").and_then(|v| v.as_array()).into_iter().flatten() {
            let lv = LegacyLevel {
                id: j_i64(l, "id"),
                name: j_str(l, "name"),
                min_exp_required: j_i64(l, "min_exp_required"),
            };
            if lv.id <= 0 {
                continue;
            }
            sqlx::query(
                "INSERT INTO forum_legacy_levels (id, name, min_exp_required) VALUES (?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET name=excluded.name, min_exp_required=excluded.min_exp_required",
            )
            .bind(lv.id)
            .bind(&lv.name)
            .bind(lv.min_exp_required)
            .execute(pool)
            .await?;
            levels.push(lv);
        }
        levels.sort_by_key(|l| l.min_exp_required);

        let mut now = norm_ts(Some(&json!(now_iso())));
        if now.is_empty() {
            now = now_iso();
        }
        for e in legacy.get("exp").and_then(|v| v.as_array()).into_iter().flatten() {
            let uid = j_i64(e, "user_id");
            if uid <= 0 {
                continue;
            }
            let total = j_i64(e, "total").max(j_i64(e, "exp"));
            let title = levels
                .iter()
                .filter(|l| l.min_exp_required <= total)
                .max_by_key(|l| l.min_exp_required)
                .map(|l| l.name.clone())
                .unwrap_or_else(|| levels.first().map(|l| l.name.clone()).unwrap_or_default());
            sqlx::query(
                "INSERT INTO forum_legacy_profiles (user_id, exp, level_name, updated_at) VALUES (?, ?, ?, ?)
                 ON CONFLICT(user_id) DO UPDATE SET exp=excluded.exp, level_name=excluded.level_name, updated_at=excluded.updated_at",
            )
            .bind(uid)
            .bind(total)
            .bind(&title)
            .bind(&now)
            .execute(pool)
            .await?;
            summary.legacy_profiles += 1;
        }

        for b in legacy.get("badges").and_then(|v| v.as_array()).into_iter().flatten() {
            let id = j_i64(b, "id");
            if id <= 0 {
                continue;
            }
            let color = {
                let c = j_str(b, "color");
                if c.trim().is_empty() { "#58d6a6".to_string() } else { c }
            };
            sqlx::query(
                "INSERT INTO forum_badges (id, name, color, description, icon, kind, sort) VALUES (?, ?, ?, ?, ?, 'rank', ?)
                 ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, description=excluded.description, icon=excluded.icon",
            )
            .bind(id)
            .bind(j_str(b, "name"))
            .bind(&color)
            .bind("旧版社区荣誉徽章")
            .bind("🤝")
            .bind(j_i64(b, "points"))
            .execute(pool)
            .await?;
            summary.badges += 1;
        }
        for bu in legacy.get("badge_users").and_then(|v| v.as_array()).into_iter().flatten() {
            let uid = j_i64(bu, "user_id");
            let bid = j_i64(bu, "rank_id").max(j_i64(bu, "badge_id"));
            if uid <= 0 || bid <= 0 {
                continue;
            }
            let exists: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_badges WHERE id = ?")
                .bind(bid)
                .fetch_one(pool)
                .await?
                .try_get("n")
                .unwrap_or(0);
            if exists == 0 {
                continue;
            }
            sqlx::query(
                "INSERT OR IGNORE INTO forum_user_badges (user_id, badge_id, awarded_at) VALUES (?, ?, ?)",
            )
            .bind(uid)
            .bind(bid)
            .bind(now_iso())
            .execute(pool)
            .await?;
            summary.badge_users += 1;
        }
    }

    for rp in root.get("reply_parents").and_then(|v| v.as_array()).into_iter().flatten() {
        let post_id = j_i64(rp, "post_id");
        let parent_id = j_i64(rp, "parent_id");
        if post_id <= 0 || parent_id <= 0 || post_id == parent_id {
            continue;
        }
        let ok: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_posts p
              JOIN forum_posts q ON q.id = ?
              JOIN forum_discussions d1 ON d1.id = p.discussion_id
              JOIN forum_discussions d2 ON d2.id = q.discussion_id
             WHERE p.id = ? AND p.discussion_id = q.discussion_id AND d1.is_deleted = 0 AND d2.is_deleted = 0",
        )
        .bind(parent_id)
        .bind(post_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if ok == 0 {
            continue;
        }
        sqlx::query(
            "INSERT INTO forum_post_parents (post_id, parent_post_id, created_at) VALUES (?, ?, ?)
             ON CONFLICT(post_id) DO UPDATE SET parent_post_id=excluded.parent_post_id",
        )
        .bind(post_id)
        .bind(parent_id)
        .bind(norm_ts(rp.get("created_at")))
        .execute(pool)
        .await?;
        summary.reply_parents += 1;
    }

    Ok(summary)
}

async fn recompute_all_subject_scores(pool: &SqlitePool) -> Result<(), WriteError> {
    let subjects = sqlx::query("SELECT id FROM forum_review_subjects")
        .fetch_all(pool)
        .await?;
    for row in subjects {
        let id: i64 = row.try_get("id").unwrap_or(0);
        recompute_subject_score(pool, id).await?;
    }
    Ok(())
}

async fn recompute_subject_score(pool: &SqlitePool, subject_id: i64) -> Result<(), WriteError> {
    let row = sqlx::query(
        "SELECT COUNT(*) AS n, CAST(COALESCE(SUM(overall), 0) AS REAL) AS s FROM forum_review_ratings WHERE subject_id = ? AND status = 1",
    )
    .bind(subject_id)
    .fetch_one(pool)
    .await?;
    let n: i64 = row.try_get("n").unwrap_or(0);
    let s: f64 = row.try_get("s").unwrap_or(0.0);
    let score = if n > 0 { round2(s / n as f64) } else { 0.0 };
    sqlx::query("UPDATE forum_review_subjects SET rating_count = ?, rating_sum = ?, score = ? WHERE id = ?")
        .bind(n)
        .bind(round2(s))
        .bind(score)
        .bind(subject_id)
        .execute(pool)
        .await?;
    Ok(())
}

/* ------------------------------------------------------------------ */
/* 用户身份：徽章 / 旧资历                                               */
/* ------------------------------------------------------------------ */

pub async fn identity_map(
    pool: &SqlitePool,
    user_ids: &[i64],
) -> Result<HashMap<i64, UserIdentity>, WriteError> {
    let mut out: HashMap<i64, UserIdentity> = HashMap::new();
    let mut ids: Vec<i64> = user_ids.iter().copied().filter(|id| *id > 0).collect();
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        return Ok(out);
    }
    for id in &ids {
        out.insert(
            *id,
            UserIdentity {
                legacy_title: String::new(),
                legacy_exp: 0,
                badges: Vec::new(),
            },
        );
    }
    let ph = vec!["?"; ids.len()].join(",");
    let sql = format!(
        "SELECT user_id, exp, level_name FROM forum_legacy_profiles WHERE user_id IN ({ph})"
    );
    let mut q = sqlx::query(&sql);
    for id in &ids {
        q = q.bind(*id);
    }
    for row in q.fetch_all(pool).await? {
        let uid: i64 = row.try_get("user_id").unwrap_or(0);
        if let Some(it) = out.get_mut(&uid) {
            it.legacy_title = row.try_get("level_name").unwrap_or_default();
            it.legacy_exp = row.try_get("exp").unwrap_or(0);
        }
    }
    let sql = format!(
        "SELECT ub.user_id, b.id, b.name, b.color, b.description, b.icon, b.kind
           FROM forum_user_badges ub
           JOIN forum_badges b ON b.id = ub.badge_id
          WHERE ub.user_id IN ({ph})
          ORDER BY b.sort ASC, b.id ASC"
    );
    let mut q = sqlx::query(&sql);
    for id in &ids {
        q = q.bind(*id);
    }
    for row in q.fetch_all(pool).await? {
        let uid: i64 = row.try_get("user_id").unwrap_or(0);
        if let Some(it) = out.get_mut(&uid) {
            it.badges.push(Badge {
                id: row.try_get("id").unwrap_or(0),
                name: row.try_get("name").unwrap_or_default(),
                color: row.try_get("color").unwrap_or_default(),
                description: row.try_get("description").unwrap_or_default(),
                icon: row.try_get("icon").unwrap_or_default(),
                kind: row.try_get("kind").unwrap_or_default(),
            });
        }
    }
    Ok(out)
}

impl ForumStore {
    pub async fn badge_catalog(&self) -> Result<Vec<Badge>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT id, name, color, description, icon, kind FROM forum_badges ORDER BY sort ASC, id ASC",
        )
        .fetch_all(pool)
        .await?;
        Ok(rows
            .iter()
            .map(|r| Badge {
                id: r.try_get("id").unwrap_or(0),
                name: r.try_get("name").unwrap_or_default(),
                color: r.try_get("color").unwrap_or_default(),
                description: r.try_get("description").unwrap_or_default(),
                icon: r.try_get("icon").unwrap_or_default(),
                kind: r.try_get("kind").unwrap_or_default(),
            })
            .collect())
    }

    pub async fn legacy_levels(&self) -> Result<Vec<LegacyLevel>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query("SELECT id, name, min_exp_required FROM forum_legacy_levels ORDER BY min_exp_required ASC, id ASC")
            .fetch_all(pool)
            .await?;
        Ok(rows
            .iter()
            .map(|r| LegacyLevel {
                id: r.try_get("id").unwrap_or(0),
                name: r.try_get("name").unwrap_or_default(),
                min_exp_required: r.try_get("min_exp_required").unwrap_or(0),
            })
            .collect())
    }

    /* ---------------------------- 收藏 / 历史 / 合集 ---------------------------- */

    pub async fn toggle_bookmark(&self, user_id: i64, discussion_id: i64) -> Result<bool, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let exists: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_discussions WHERE id = ? AND is_deleted = 0",
        )
        .bind(discussion_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if exists == 0 {
            return Err(WriteError::NotFound("话题不存在".into()));
        }
        let marked: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_bookmarks WHERE user_id = ? AND discussion_id = ?",
        )
        .bind(user_id)
        .bind(discussion_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if marked > 0 {
            sqlx::query("DELETE FROM forum_bookmarks WHERE user_id = ? AND discussion_id = ?")
                .bind(user_id)
                .bind(discussion_id)
                .execute(pool)
                .await?;
            Ok(false)
        } else {
            sqlx::query(
                "INSERT OR IGNORE INTO forum_bookmarks (user_id, discussion_id, created_at) VALUES (?, ?, ?)",
            )
            .bind(user_id)
            .bind(discussion_id)
            .bind(now_iso())
            .execute(pool)
            .await?;
            Ok(true)
        }
    }

    pub async fn list_bookmarks(
        &self,
        user_id: i64,
        page: i64,
        page_size: i64,
    ) -> Result<(Vec<SavedDiscussion>, i64), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let total: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_bookmarks b
               JOIN forum_discussions d ON d.id = b.discussion_id
              WHERE b.user_id = ? AND d.is_deleted = 0",
        )
        .bind(user_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let limit = page_size.clamp(1, 50);
        let offset = (page.max(1) - 1) * limit;
        let rows = sqlx::query(
            "SELECT d.id AS discussion_id, d.title, d.slug, d.excerpt, d.comment_count, d.votes, d.created_at,
                    COALESCE(NULLIF(u.display_name, ''), u.username, '匿名同好') AS author_name,
                    b.created_at AS saved_at, '' AS note, '' AS category
               FROM forum_bookmarks b
               JOIN forum_discussions d ON d.id = b.discussion_id
               LEFT JOIN forum_users u ON u.id = d.user_id
              WHERE b.user_id = ? AND d.is_deleted = 0
              ORDER BY b.created_at DESC, d.id DESC
              LIMIT ? OFFSET ?",
        )
        .bind(user_id)
        .bind(limit)
        .bind(offset)
        .fetch_all(pool)
        .await?;
        Ok((rows.iter().map(saved_row).collect(), total))
    }

    pub async fn record_view(&self, user_id: i64, discussion_id: i64) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let exists: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_discussions WHERE id = ? AND is_deleted = 0",
        )
        .bind(discussion_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if exists == 0 {
            return Ok(());
        }
        let now = chrono::Utc::now();
        sqlx::query(
            "INSERT INTO forum_view_history (user_id, discussion_id, viewed_at, viewed_ts)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, discussion_id) DO UPDATE SET
               viewed_at = excluded.viewed_at, viewed_ts = excluded.viewed_ts",
        )
        .bind(user_id)
        .bind(discussion_id)
        .bind(now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
        .bind(now.timestamp())
        .execute(pool)
        .await?;
        sqlx::query(
            "DELETE FROM forum_view_history
              WHERE user_id = ? AND discussion_id NOT IN (
                SELECT discussion_id FROM forum_view_history
                 WHERE user_id = ? ORDER BY viewed_ts DESC LIMIT 200
              )",
        )
        .bind(user_id)
        .bind(user_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub async fn list_history(
        &self,
        user_id: i64,
        limit: i64,
    ) -> Result<Vec<SavedDiscussion>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT d.id AS discussion_id, d.title, d.slug, d.excerpt, d.comment_count, d.votes, d.created_at,
                    COALESCE(NULLIF(u.display_name, ''), u.username, '匿名同好') AS author_name,
                    h.viewed_at AS saved_at, '' AS note, '' AS category
               FROM forum_view_history h
               JOIN forum_discussions d ON d.id = h.discussion_id
               LEFT JOIN forum_users u ON u.id = d.user_id
              WHERE h.user_id = ? AND d.is_deleted = 0
              ORDER BY h.viewed_ts DESC
              LIMIT ?",
        )
        .bind(user_id)
        .bind(limit.clamp(1, 100))
        .fetch_all(pool)
        .await?;
        Ok(rows.iter().map(saved_row).collect())
    }

    pub async fn clear_history(&self, user_id: i64) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        sqlx::query("DELETE FROM forum_view_history WHERE user_id = ?")
            .bind(user_id)
            .execute(pool)
            .await?;
        Ok(())
    }

    pub async fn create_collection(
        &self,
        user_id: i64,
        title: &str,
        description: &str,
        is_public: bool,
        kind: &str,
    ) -> Result<Collection, WriteError> {
        let title = validate_collection_title(title)?;
        let desc = validate_short_text(description, 200, "合集简介最多 200 字")?;
        let kind = validate_collection_kind(kind)?;
        let __pool = self.pool().await?;
        let pool = &__pool;
        let count: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_collections WHERE user_id = ?")
            .bind(user_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        if count >= MAX_COLLECTIONS_PER_USER {
            return Err(WriteError::BadRequest(format!(
                "每位用户最多创建 {MAX_COLLECTIONS_PER_USER} 个合集"
            )));
        }
        let now = now_iso();
        let res = sqlx::query(
            "INSERT INTO forum_collections (user_id, title, description, is_public, kind, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(user_id)
        .bind(&title)
        .bind(&desc)
        .bind(is_public as i64)
        .bind(&kind)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?;
        self.collection_by_id(user_id, res.last_insert_rowid(), false).await
    }

    pub async fn update_collection(
        &self,
        user_id: i64,
        collection_id: i64,
        title: &str,
        description: &str,
        is_public: bool,
    ) -> Result<Collection, WriteError> {
        let title = validate_collection_title(title)?;
        let desc = validate_short_text(description, 200, "合集简介最多 200 字")?;
        let __pool = self.pool().await?;
        let pool = &__pool;
        ensure_collection_owner(pool, user_id, collection_id).await?;
        sqlx::query(
            "UPDATE forum_collections SET title = ?, description = ?, is_public = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&title)
        .bind(&desc)
        .bind(is_public as i64)
        .bind(now_iso())
        .bind(collection_id)
        .execute(pool)
        .await?;
        self.collection_by_id(user_id, collection_id, false).await
    }

    pub async fn delete_collection(&self, user_id: i64, collection_id: i64) -> Result<(), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        ensure_collection_owner(pool, user_id, collection_id).await?;
        let mut tx = pool.begin().await?;
        sqlx::query("DELETE FROM forum_collection_items WHERE collection_id = ?")
            .bind(collection_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM forum_collections WHERE id = ?")
            .bind(collection_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn list_collections(
        &self,
        owner_id: i64,
        viewer_id: Option<i64>,
    ) -> Result<Vec<Collection>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let own = viewer_id == Some(owner_id);
        let sql = if own {
            "SELECT c.*, COALESCE(NULLIF(u.display_name, ''), u.username, '同好') AS owner_name,
                    (SELECT COUNT(*) FROM forum_collection_items ci
                       JOIN forum_discussions d ON d.id = ci.discussion_id AND d.is_deleted = 0
                      WHERE ci.collection_id = c.id) AS item_count
               FROM forum_collections c
               LEFT JOIN forum_users u ON u.id = c.user_id
              WHERE c.user_id = ? ORDER BY c.updated_at DESC, c.id DESC"
        } else {
            "SELECT c.*, COALESCE(NULLIF(u.display_name, ''), u.username, '同好') AS owner_name,
                    (SELECT COUNT(*) FROM forum_collection_items ci
                       JOIN forum_discussions d ON d.id = ci.discussion_id AND d.is_deleted = 0
                      WHERE ci.collection_id = c.id) AS item_count
               FROM forum_collections c
               LEFT JOIN forum_users u ON u.id = c.user_id
              WHERE c.user_id = ? AND c.is_public = 1 ORDER BY c.updated_at DESC, c.id DESC"
        };
        let rows = sqlx::query(sql).bind(owner_id).fetch_all(pool).await?;
        Ok(rows.iter().map(|r| collection_row(r, own, None)).collect())
    }

    pub async fn collection_detail(
        &self,
        viewer_id: Option<i64>,
        collection_id: i64,
    ) -> Result<Collection, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT c.*, COALESCE(NULLIF(u.display_name, ''), u.username, '同好') AS owner_name,
                    (SELECT COUNT(*) FROM forum_collection_items ci
                       JOIN forum_discussions d ON d.id = ci.discussion_id AND d.is_deleted = 0
                      WHERE ci.collection_id = c.id) AS item_count
               FROM forum_collections c
               LEFT JOIN forum_users u ON u.id = c.user_id
              WHERE c.id = ?",
        )
        .bind(collection_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("合集不存在".into()));
        };
        let owner_id: i64 = row.try_get("user_id").unwrap_or(0);
        let public: bool = row.try_get::<i64, _>("is_public").unwrap_or(0) != 0;
        let own = viewer_id == Some(owner_id);
        if !public && !own {
            return Err(WriteError::Forbidden("这个合集是私密的".into()));
        }
        let item_rows = sqlx::query(
            "SELECT d.id AS discussion_id, d.title, d.slug, d.excerpt, d.comment_count, d.votes, d.created_at,
                    COALESCE(NULLIF(u.display_name, ''), u.username, '匿名同好') AS author_name,
                    ci.created_at AS saved_at, ci.note AS note, '' AS category
               FROM forum_collection_items ci
               JOIN forum_discussions d ON d.id = ci.discussion_id
               LEFT JOIN forum_users u ON u.id = d.user_id
              WHERE ci.collection_id = ? AND d.is_deleted = 0
              ORDER BY ci.created_at DESC, d.id DESC",
        )
        .bind(collection_id)
        .fetch_all(pool)
        .await?;
        let items: Vec<SavedDiscussion> = item_rows.iter().map(saved_row).collect();
        Ok(collection_row(&row, own, Some(items)))
    }

    async fn collection_by_id(
        &self,
        viewer_id: i64,
        collection_id: i64,
        with_items: bool,
    ) -> Result<Collection, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT c.*, COALESCE(NULLIF(u.display_name, ''), u.username, '同好') AS owner_name,
                    (SELECT COUNT(*) FROM forum_collection_items ci
                       JOIN forum_discussions d ON d.id = ci.discussion_id AND d.is_deleted = 0
                      WHERE ci.collection_id = c.id) AS item_count
               FROM forum_collections c
               LEFT JOIN forum_users u ON u.id = c.user_id
              WHERE c.id = ?",
        )
        .bind(collection_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("合集不存在".into()));
        };
        let owner_id: i64 = row.try_get("user_id").unwrap_or(0);
        let own = viewer_id == owner_id;
        let items = if with_items {
            let item_rows = sqlx::query(
                "SELECT d.id AS discussion_id, d.title, d.slug, d.excerpt, d.comment_count, d.votes, d.created_at,
                        COALESCE(NULLIF(u.display_name, ''), u.username, '匿名同好') AS author_name,
                        ci.created_at AS saved_at, ci.note AS note, '' AS category
                   FROM forum_collection_items ci
                   JOIN forum_discussions d ON d.id = ci.discussion_id
                   LEFT JOIN forum_users u ON u.id = d.user_id
                  WHERE ci.collection_id = ? AND d.is_deleted = 0
                  ORDER BY ci.created_at DESC, d.id DESC",
            )
            .bind(collection_id)
            .fetch_all(pool)
            .await?;
            Some(item_rows.iter().map(saved_row).collect())
        } else {
            None
        };
        Ok(collection_row(&row, own, items))
    }

    pub async fn add_collection_item(
        &self,
        user_id: i64,
        collection_id: i64,
        discussion_id: i64,
        note: &str,
    ) -> Result<Collection, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        ensure_collection_owner(pool, user_id, collection_id).await?;
        let note = validate_short_text(note, 120, "条目备注最多 120 字")?;
        let exists: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_discussions WHERE id = ? AND is_deleted = 0",
        )
        .bind(discussion_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if exists == 0 {
            return Err(WriteError::NotFound("话题不存在".into()));
        }
        let count: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_collection_items WHERE collection_id = ?")
            .bind(collection_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        let already: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_collection_items WHERE collection_id = ? AND discussion_id = ?",
        )
        .bind(collection_id)
        .bind(discussion_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if already == 0 && count >= MAX_COLLECTION_ITEMS {
            return Err(WriteError::BadRequest(format!(
                "单个合集最多收藏 {MAX_COLLECTION_ITEMS} 条讨论"
            )));
        }
        let now = now_iso();
        sqlx::query(
            "INSERT INTO forum_collection_items (collection_id, discussion_id, note, created_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(collection_id, discussion_id) DO UPDATE SET note = excluded.note",
        )
        .bind(collection_id)
        .bind(discussion_id)
        .bind(&note)
        .bind(&now)
        .execute(pool)
        .await?;
        sqlx::query("UPDATE forum_collections SET updated_at = ? WHERE id = ?")
            .bind(&now)
            .bind(collection_id)
            .execute(pool)
            .await?;
        self.collection_by_id(user_id, collection_id, true).await
    }

    pub async fn remove_collection_item(
        &self,
        user_id: i64,
        collection_id: i64,
        discussion_id: i64,
    ) -> Result<Collection, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        ensure_collection_owner(pool, user_id, collection_id).await?;
        sqlx::query("DELETE FROM forum_collection_items WHERE collection_id = ? AND discussion_id = ?")
            .bind(collection_id)
            .bind(discussion_id)
            .execute(pool)
            .await?;
        sqlx::query("UPDATE forum_collections SET updated_at = ? WHERE id = ?")
            .bind(now_iso())
            .bind(collection_id)
            .execute(pool)
            .await?;
        self.collection_by_id(user_id, collection_id, true).await
    }

    /* ---------------------------- 关注 / 资料卡 ---------------------------- */

    pub async fn toggle_follow(
        &self,
        follower_id: i64,
        followee_id: i64,
    ) -> Result<(bool, i64), WriteError> {
        if follower_id == followee_id {
            return Err(WriteError::BadRequest("不能关注自己".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let exists: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_users WHERE id = ?")
            .bind(followee_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        if exists == 0 {
            return Err(WriteError::NotFound("用户不存在".into()));
        }
        let now = now_iso();
        let already: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_follows WHERE follower_id = ? AND followee_id = ?",
        )
        .bind(follower_id)
        .bind(followee_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let following = if already > 0 {
            sqlx::query("DELETE FROM forum_follows WHERE follower_id = ? AND followee_id = ?")
                .bind(follower_id)
                .bind(followee_id)
                .execute(pool)
                .await?;
            false
        } else {
            sqlx::query("INSERT OR IGNORE INTO forum_follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)")
                .bind(follower_id)
                .bind(followee_id)
                .bind(&now)
                .execute(pool)
                .await?;
            let ts = chrono::Utc::now().timestamp();
            sqlx::query(
                "INSERT INTO forum_notifications
                 (user_id, actor_user_id, kind, discussion_id, post_id, message, is_read, created_at, created_at_ts)
                 VALUES (?, ?, 'follow', NULL, NULL, ?, 0, ?, ?)",
            )
            .bind(followee_id)
            .bind(follower_id)
            .bind("关注了你")
            .bind(&now)
            .bind(ts)
            .execute(pool)
            .await?;
            true
        };
        let followers: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_follows WHERE followee_id = ?")
            .bind(followee_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        Ok((following, followers))
    }

    pub async fn toggle_tag_follow(&self, user_id: i64, tag_id: i64) -> Result<(bool, i64), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let exists: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_tags WHERE id = ?")
            .bind(tag_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        if exists == 0 {
            return Err(WriteError::NotFound("版块不存在".into()));
        }
        let already: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_tag_follows WHERE user_id = ? AND tag_id = ?",
        )
        .bind(user_id)
        .bind(tag_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let following = if already > 0 {
            sqlx::query("DELETE FROM forum_tag_follows WHERE user_id = ? AND tag_id = ?")
                .bind(user_id)
                .bind(tag_id)
                .execute(pool)
                .await?;
            false
        } else {
            sqlx::query("INSERT OR IGNORE INTO forum_tag_follows (user_id, tag_id, created_at) VALUES (?, ?, ?)")
                .bind(user_id)
                .bind(tag_id)
                .bind(now_iso())
                .execute(pool)
                .await?;
            true
        };
        let count: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_tag_follows WHERE tag_id = ?")
            .bind(tag_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        Ok((following, count))
    }

    pub async fn user_followed_tag_ids(&self, user_id: i64) -> Result<Vec<i64>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query("SELECT tag_id FROM forum_tag_follows WHERE user_id = ? ORDER BY created_at DESC")
            .bind(user_id)
            .fetch_all(pool)
            .await?;
        Ok(rows.iter().map(|r| r.try_get("tag_id").unwrap_or(0)).collect())
    }

    /// 最近加入的成员（对应原站 /api/shop/recent-users 的公开字段）。
    pub async fn recent_users(&self, limit: i64) -> Result<Vec<ForumUser>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let limit = limit.clamp(1, 30);
        let rows = sqlx::query(
            "SELECT u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins, u.join_time AS u_join_time
               FROM forum_users u
              ORDER BY u.join_time DESC, u.id DESC LIMIT ?",
        )
        .bind(limit)
        .fetch_all(pool)
        .await?;
        let mut users: Vec<ForumUser> = rows.iter().map(|r| user_from_prefixed_row(r, "u")).collect();
        for u in &mut users {
            // 最近成员卡片只展示公开信息，不返回邮箱/账号绑定等敏感字段
            u.bio = u.bio.chars().take(80).collect();
        }
        let ids: Vec<i64> = users.iter().map(|u| u.id).collect();
        let eq = super::economy::equipped_map(pool, &ids).await.unwrap_or_default();
        let ident = identity_map(pool, &ids).await.unwrap_or_default();
        for u in &mut users {
            u.equipped = eq.get(&u.id).cloned().unwrap_or_default();
            if let Some(i) = ident.get(&u.id) {
                u.legacy_title = i.legacy_title.clone();
                u.badges = i.badges.clone();
            }
        }
        Ok(users)
    }

    /// 当前账号赞过的话题列表（个人中心「我赞过的」）。
    pub async fn list_liked_discussions(
        &self,
        auth_user_id: &str,
        page: i64,
        page_size: i64,
    ) -> Result<(Vec<SavedDiscussion>, i64), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let total: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_discussion_votes v
               JOIN forum_discussions d ON d.id = v.discussion_id
              WHERE v.auth_user_id = ? AND d.is_deleted = 0",
        )
        .bind(auth_user_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let limit = page_size.clamp(1, 50);
        let offset = (page.max(1) - 1) * limit;
        let rows = sqlx::query(
            "SELECT d.id AS discussion_id, d.title, d.slug, d.excerpt, d.comment_count, d.votes, d.created_at,
                    COALESCE(NULLIF(u.display_name, ''), u.username, '匿名同好') AS author_name,
                    v.created_at AS saved_at, '' AS note, 'likes' AS category
               FROM forum_discussion_votes v
               JOIN forum_discussions d ON d.id = v.discussion_id
               LEFT JOIN forum_users u ON u.id = d.user_id
              WHERE v.auth_user_id = ? AND d.is_deleted = 0
              ORDER BY v.created_at DESC, d.id DESC
              LIMIT ? OFFSET ?",
        )
        .bind(auth_user_id)
        .bind(limit)
        .bind(offset)
        .fetch_all(pool)
        .await?;
        Ok((rows.iter().map(saved_row).collect(), total))
    }

    pub async fn user_profile(
        &self,
        viewer_id: Option<i64>,
        target_id: i64,
    ) -> Result<UserProfile, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins,
                    u.join_time AS u_join_time
               FROM forum_users u WHERE u.id = ?",
        )
        .bind(target_id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("用户不存在".into()));
        };
        let mut user = user_from_prefixed_row(&row, "u");
        let eq = super::economy::equipped_map(pool, &[target_id]).await.unwrap_or_default();
        user.equipped = eq.get(&target_id).cloned().unwrap_or_default();
        let ident = identity_map(pool, &[target_id]).await?;
        let identity = ident.get(&target_id).cloned().unwrap_or_default();
        user.legacy_title = identity.legacy_title.clone();
        user.badges = identity.badges.clone();

        let followers: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_follows WHERE followee_id = ?")
            .bind(target_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        let following: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_follows WHERE follower_id = ?")
            .bind(target_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        let topics: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_discussions WHERE user_id = ? AND is_deleted = 0",
        )
        .bind(target_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let posts: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_posts p
               JOIN forum_discussions d ON d.id = p.discussion_id
              WHERE p.user_id = ? AND p.is_deleted = 0 AND d.is_deleted = 0 AND p.is_first = 0",
        )
        .bind(target_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let bookmarks: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_bookmarks WHERE user_id = ?")
            .bind(target_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        let likes_received: i64 = sqlx::query(
            "SELECT (SELECT COALESCE(SUM(votes), 0) FROM forum_posts WHERE user_id = ? AND is_deleted = 0)
                  + (SELECT COALESCE(SUM(votes), 0) FROM forum_discussions WHERE user_id = ? AND is_deleted = 0)",
        )
        .bind(target_id)
        .bind(target_id)
        .fetch_one(pool)
        .await?
        .try_get::<i64, _>(0)
        .unwrap_or(0);
        let (is_following, followed_at) = if let Some(vid) = viewer_id {
            let r = sqlx::query(
                "SELECT created_at FROM forum_follows WHERE follower_id = ? AND followee_id = ?",
            )
            .bind(vid)
            .bind(target_id)
            .fetch_optional(pool)
            .await?;
            match r {
                Some(r) => (true, r.try_get("created_at").unwrap_or_default()),
                None => (false, String::new()),
            }
        } else {
            (false, String::new())
        };
        Ok(UserProfile {
            user,
            badges: identity.badges,
            legacy_title: identity.legacy_title,
            legacy_exp: identity.legacy_exp,
            followers,
            following,
            topics,
            posts,
            bookmarks,
            likes_received,
            is_following,
            is_self: viewer_id == Some(target_id),
            followed_at,
        })
    }

    pub async fn user_connections(
        &self,
        target_id: i64,
        kind: &str,
    ) -> Result<Vec<ForumUser>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let sql = match kind {
            "followers" => {
                "SELECT u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                        u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                        u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins, u.join_time AS u_join_time
                   FROM forum_follows f JOIN forum_users u ON u.id = f.follower_id
                  WHERE f.followee_id = ? ORDER BY f.created_at DESC LIMIT 200"
            }
            "following" => {
                "SELECT u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                        u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                        u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins, u.join_time AS u_join_time
                   FROM forum_follows f JOIN forum_users u ON u.id = f.followee_id
                  WHERE f.follower_id = ? ORDER BY f.created_at DESC LIMIT 200"
            }
            _ => return Err(WriteError::BadRequest("type 只能是 followers 或 following".into())),
        };
        let rows = sqlx::query(sql).bind(target_id).fetch_all(pool).await?;
        let mut users: Vec<ForumUser> = rows.iter().map(|r| user_from_prefixed_row(r, "u")).collect();
        let ids: Vec<i64> = users.iter().map(|u| u.id).collect();
        let eq = super::economy::equipped_map(pool, &ids).await.unwrap_or_default();
        let ident = identity_map(pool, &ids).await.unwrap_or_default();
        for u in &mut users {
            u.equipped = eq.get(&u.id).cloned().unwrap_or_default();
            if let Some(i) = ident.get(&u.id) {
                u.legacy_title = i.legacy_title.clone();
                u.badges = i.badges.clone();
            }
        }
        Ok(users)
    }
}

fn saved_row(row: &sqlx::sqlite::SqliteRow) -> SavedDiscussion {
    SavedDiscussion {
        discussion_id: row.try_get("discussion_id").unwrap_or(0),
        title: row.try_get("title").unwrap_or_default(),
        slug: row.try_get("slug").unwrap_or_default(),
        excerpt: row.try_get("excerpt").unwrap_or_default(),
        comment_count: row.try_get("comment_count").unwrap_or(0),
        votes: row.try_get("votes").unwrap_or(0),
        author_name: row.try_get("author_name").unwrap_or_default(),
        created_at: row.try_get("created_at").unwrap_or_default(),
        saved_at: row.try_get("saved_at").unwrap_or_default(),
        note: row.try_get("note").unwrap_or_default(),
        category: row.try_get("category").unwrap_or_default(),
    }
}

fn collection_row(row: &sqlx::sqlite::SqliteRow, is_owner: bool, items: Option<Vec<SavedDiscussion>>) -> Collection {
    Collection {
        id: row.try_get("id").unwrap_or(0),
        user_id: row.try_get("user_id").unwrap_or(0),
        title: row.try_get("title").unwrap_or_default(),
        description: row.try_get("description").unwrap_or_default(),
        is_public: row.try_get::<i64, _>("is_public").unwrap_or(0) != 0,
        kind: row.try_get("kind").unwrap_or_default(),
        item_count: row.try_get("item_count").unwrap_or(0),
        created_at: row.try_get("created_at").unwrap_or_default(),
        updated_at: row.try_get("updated_at").unwrap_or_default(),
        owner_name: row.try_get("owner_name").unwrap_or_default(),
        is_owner,
        items,
    }
}

async fn ensure_collection_owner(
    pool: &SqlitePool,
    user_id: i64,
    collection_id: i64,
) -> Result<(), WriteError> {
    let row = sqlx::query("SELECT user_id FROM forum_collections WHERE id = ?")
        .bind(collection_id)
        .fetch_optional(pool)
        .await?;
    let Some(row) = row else {
        return Err(WriteError::NotFound("合集不存在".into()));
    };
    let owner: i64 = row.try_get("user_id").unwrap_or(0);
    if owner != user_id {
        return Err(WriteError::Forbidden("只能管理自己的合集".into()));
    }
    Ok(())
}

fn validate_collection_title(title: &str) -> Result<String, WriteError> {
    let t = title.trim();
    let n = t.chars().count();
    if n == 0 || n > MAX_COLLECTION_TITLE_CHARS {
        return Err(WriteError::BadRequest(format!(
            "合集标题需要 1-{MAX_COLLECTION_TITLE_CHARS} 个字"
        )));
    }
    Ok(t.to_string())
}

fn validate_short_text(s: &str, max: usize, msg: &str) -> Result<String, WriteError> {
    let t = s.trim();
    if t.chars().count() > max {
        return Err(WriteError::BadRequest(msg.to_string()));
    }
    Ok(t.to_string())
}

fn validate_collection_kind(kind: &str) -> Result<String, WriteError> {
    let k = kind.trim();
    if k.is_empty() || k == "fav" {
        return Ok("fav".to_string());
    }
    if k == "post" {
        return Ok("post".to_string());
    }
    Err(WriteError::BadRequest("合集类型只能是 fav 或 post".into()))
}

fn user_from_prefixed_row(row: &sqlx::sqlite::SqliteRow, prefix: &str) -> ForumUser {
    let get_str = |name: &str| -> String {
        row.try_get(format!("{prefix}_{name}").as_str()).unwrap_or_default()
    };
    let get_i64 = |name: &str| -> i64 {
        row.try_get(format!("{prefix}_{name}").as_str()).unwrap_or(0)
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
        username: if username.trim().is_empty() { "unknown".to_string() } else { username },
        display_name: if display_name.trim().is_empty() { "未知用户".to_string() } else { display_name },
        avatar_url: get_str("avatar_url"),
        bio: get_str("bio"),
        points: get_i64("points"),
        level: get_i64("level"),
        exp: get_i64("exp"),
        catcoins: get_i64("catcoins"),
        join_time: get_str("join_time"),
        equipped: HashMap::new(),
        legacy_title: String::new(),
        badges: Vec::new(),
    }
}

/* ------------------------------------------------------------------ */
/* 学习中心 / 评价中心 / 商品评价 / 投票 / 表情 / 楼中楼                   */
/* ------------------------------------------------------------------ */

impl ForumStore {
    /* ---------------------------- 学习中心 ---------------------------- */

    pub async fn learn_tutorials(
        &self,
        user_id: Option<i64>,
        cat: Option<&str>,
        q: Option<&str>,
    ) -> Result<Vec<Tutorial>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let has_user = user_id.is_some();
        let mut sql = String::from(
            "SELECT t.*, COALESCE(p.steps_done, '[]') AS steps_done, COALESCE(p.percent, 0) AS percent,
                    COALESCE(p.completed, 0) AS completed
               FROM forum_learn_tutorials t
               LEFT JOIN forum_learn_progress p ON p.tutorial_id = t.id AND p.user_id = ?",
        );
        let mut binds: Vec<String> = vec![user_id.unwrap_or(0).to_string()];
        sql.push_str(" WHERE t.active = 1");
        if let Some(c) = cat.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(" AND t.cat = ?");
            binds.push(c.to_string());
        }
        if let Some(k) = q.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(" AND (t.title LIKE ? OR t.summary LIKE ? OR t.cat LIKE ? OR t.content LIKE ?)");
            let like = format!("%{}%", k.replace('%', "\\%").replace('_', "\\_"));
            for _ in 0..4 {
                binds.push(like.clone());
            }
        }
        sql.push_str(" ORDER BY t.sort ASC, t.id ASC");
        let mut query = sqlx::query(&sql);
        for b in &binds {
            query = query.bind(b);
        }
        let rows = query.fetch_all(pool).await?;
        Ok(rows.iter().map(|r| tutorial_row(r, has_user)).collect())
    }

    pub async fn learn_tutorial(&self, user_id: Option<i64>, id: i64) -> Result<Tutorial, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT t.*,
                    CASE WHEN ? IS NULL THEN '[]' ELSE COALESCE(p.steps_done, '[]') END AS steps_done,
                    CASE WHEN ? IS NULL THEN 0 ELSE COALESCE(p.percent, 0) END AS percent,
                    CASE WHEN ? IS NULL THEN 0 ELSE COALESCE(p.completed, 0) END AS completed
               FROM forum_learn_tutorials t
               LEFT JOIN forum_learn_progress p ON p.tutorial_id = t.id AND p.user_id = ?
              WHERE t.id = ? AND t.active = 1",
        )
        .bind(user_id)
        .bind(user_id)
        .bind(user_id)
        .bind(user_id)
        .bind(id)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("教程不存在".into()));
        };
        Ok(tutorial_row(&row, user_id.is_some()))
    }

    pub async fn save_learn_progress(
        &self,
        user_id: i64,
        tutorial_id: i64,
        steps_done: &[i64],
    ) -> Result<LearnProgress, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query("SELECT steps FROM forum_learn_tutorials WHERE id = ? AND active = 1")
            .bind(tutorial_id)
            .fetch_optional(pool)
            .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("教程不存在".into()));
        };
        let steps_json: String = row.try_get("steps").unwrap_or_else(|_| "[]".to_string());
        let total = parse_steps(&steps_json).len() as i64;
        if steps_done.iter().any(|i| *i < 0 || *i >= total) {
            return Err(WriteError::BadRequest(format!(
                "步骤序号超出范围（有效范围 0-{}）",
                total.saturating_sub(1)
            )));
        }
        let mut cleaned: Vec<i64> = steps_done.to_vec();
        cleaned.sort_unstable();
        cleaned.dedup();
        let done = cleaned.len() as i64;
        let percent = if total > 0 { ((done * 100) / total).min(100) } else { 0 };
        let completed = total > 0 && done >= total;
        let now = now_iso();
        let list_json = serde_json::to_string(&cleaned).unwrap_or_else(|_| "[]".to_string());
        sqlx::query(
            "INSERT INTO forum_learn_progress (user_id, tutorial_id, steps_done, percent, completed, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id, tutorial_id) DO UPDATE SET
               steps_done = excluded.steps_done, percent = excluded.percent,
               completed = excluded.completed, updated_at = excluded.updated_at",
        )
        .bind(user_id)
        .bind(tutorial_id)
        .bind(&list_json)
        .bind(percent)
        .bind(completed as i64)
        .bind(&now)
        .execute(pool)
        .await?;
        Ok(LearnProgress {
            tutorial_id,
            steps_done: cleaned,
            percent,
            completed,
            updated_at: now,
        })
    }

    /* ---------------------------- 评价中心 ---------------------------- */

    pub async fn review_subjects(
        &self,
        review_type: Option<&str>,
        q: Option<&str>,
        sort: Option<&str>,
    ) -> Result<Vec<ReviewSubject>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut sql = String::from("SELECT * FROM forum_review_subjects WHERE 1=1");
        let mut binds: Vec<String> = Vec::new();
        if let Some(t) = review_type.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(" AND type = ?");
            binds.push(t.to_string());
        }
        if let Some(k) = q.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(" AND (title LIKE ? OR subtitle LIKE ?)");
            let like = format!("%{}%", k.replace('%', "\\%").replace('_', "\\_"));
            binds.push(like.clone());
            binds.push(like);
        }
        match sort.unwrap_or("") {
            "new" => sql.push_str(" ORDER BY created_at DESC, id DESC"),
            "count" => sql.push_str(" ORDER BY rating_count DESC, score DESC, id DESC"),
            _ => sql.push_str(" ORDER BY (rating_count > 0) DESC, score DESC, rating_count DESC, id ASC"),
        }
        let mut query = sqlx::query(&sql);
        for b in &binds {
            query = query.bind(b);
        }
        let rows = query.fetch_all(pool).await?;
        Ok(rows.iter().map(review_subject_row).collect())
    }

    pub async fn review_subject_detail(
        &self,
        viewer_id: Option<i64>,
        key: &str,
    ) -> Result<ReviewSubjectDetail, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = if let Ok(id) = key.trim().parse::<i64>() {
            sqlx::query("SELECT * FROM forum_review_subjects WHERE id = ?")
                .bind(id)
                .fetch_optional(pool)
                .await?
        } else {
            sqlx::query("SELECT * FROM forum_review_subjects WHERE slug = ?")
                .bind(key.trim())
                .fetch_optional(pool)
                .await?
        };
        let Some(row) = row else {
            return Err(WriteError::NotFound("评价条目不存在".into()));
        };
        let subject = review_subject_row(&row);
        let rating_rows = sqlx::query(
            "SELECT r.*, u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins, u.join_time AS u_join_time
               FROM forum_review_ratings r
               LEFT JOIN forum_users u ON u.id = r.user_id
              WHERE r.subject_id = ? AND r.status = 1
              ORDER BY r.id DESC",
        )
        .bind(subject.id)
        .fetch_all(pool)
        .await?;
        let mut ratings: Vec<ReviewRating> = rating_rows.iter().map(review_rating_row).collect();
        enrich_rating_users(pool, &mut ratings).await;
        let my_rating = viewer_id.and_then(|vid| ratings.iter().find(|r| r.user_id == vid).cloned());
        Ok(ReviewSubjectDetail { subject, ratings, my_rating })
    }

    pub async fn save_review_rating(
        &self,
        user_id: i64,
        subject_key: &str,
        overall: i64,
        scores: &HashMap<String, i64>,
        content: &str,
        region: &str,
        age_band: &str,
        gender: &str,
    ) -> Result<ReviewSubjectDetail, WriteError> {
        if !(1..=10).contains(&overall) {
            return Err(WriteError::BadRequest("总评需要是 1-10 的整数".into()));
        }
        if scores.len() > 12 {
            return Err(WriteError::BadRequest("评分维度过多".into()));
        }
        for (k, v) in scores {
            if k.is_empty() || k.chars().count() > 24 {
                return Err(WriteError::BadRequest("评分维度名称不合法".into()));
            }
            if !(1..=10).contains(v) {
                return Err(WriteError::BadRequest("单项评分需要是 1-10 的整数".into()));
            }
        }
        if content.chars().count() > 2000 {
            return Err(WriteError::BadRequest("评价内容最多 2000 字".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let subject_id: i64 = if let Ok(id) = subject_key.trim().parse::<i64>() {
            sqlx::query("SELECT id FROM forum_review_subjects WHERE id = ?")
                .bind(id)
                .fetch_optional(pool)
                .await?
                .map(|r| r.try_get("id").unwrap_or(0))
        } else {
            sqlx::query("SELECT id FROM forum_review_subjects WHERE slug = ?")
                .bind(subject_key.trim())
                .fetch_optional(pool)
                .await?
                .map(|r| r.try_get("id").unwrap_or(0))
        }
        .ok_or_else(|| WriteError::NotFound("评价条目不存在".into()))?;
        let scores_json = serde_json::to_string(scores).unwrap_or_else(|_| "{}".to_string());
        let now = now_iso();
        let mut tx = pool.begin().await?;
        let existing: Option<i64> = sqlx::query(
            "SELECT id FROM forum_review_ratings WHERE subject_id = ? AND user_id = ?",
        )
        .bind(subject_id)
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?
        .map(|r| r.try_get("id").unwrap_or(0));
        if let Some(id) = existing {
            sqlx::query(
                "UPDATE forum_review_ratings
                    SET scores = ?, overall = ?, content = ?, region = ?, age_band = ?, gender = ?, status = 1, updated_at = ?
                  WHERE id = ?",
            )
            .bind(&scores_json)
            .bind(overall)
            .bind(content.trim())
            .bind(region.trim())
            .bind(age_band.trim())
            .bind(gender.trim())
            .bind(&now)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                "INSERT INTO forum_review_ratings
                 (subject_id, user_id, scores, overall, content, region, age_band, gender, status, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
            )
            .bind(subject_id)
            .bind(user_id)
            .bind(&scores_json)
            .bind(overall)
            .bind(content.trim())
            .bind(region.trim())
            .bind(age_band.trim())
            .bind(gender.trim())
            .bind(&now)
            .bind(&now)
            .execute(&mut *tx)
            .await?;
        }
        let stat = sqlx::query(
            "SELECT COUNT(*) AS n, CAST(COALESCE(SUM(overall), 0) AS REAL) AS s FROM forum_review_ratings WHERE subject_id = ? AND status = 1",
        )
        .bind(subject_id)
        .fetch_one(&mut *tx)
        .await?;
        let n: i64 = stat.try_get("n").unwrap_or(0);
        let s: f64 = stat.try_get("s").unwrap_or(0.0);
        let score = if n > 0 { round2(s / n as f64) } else { 0.0 };
        sqlx::query(
            "UPDATE forum_review_subjects SET rating_count = ?, rating_sum = ?, score = ?, updated_at = ? WHERE id = ?",
        )
        .bind(n)
        .bind(round2(s))
        .bind(score)
        .bind(&now)
        .bind(subject_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.review_subject_detail(Some(user_id), &subject_id.to_string()).await
    }

    /* ---------------------------- 商品评价 ---------------------------- */

    pub async fn shop_reviews(
        &self,
        product_id: i64,
        viewer_id: Option<i64>,
    ) -> Result<ShopReviewSummary, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT r.*, COALESCE(oi.name_snapshot, '') AS product_name,
                    u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins, u.join_time AS u_join_time
               FROM forum_shop_reviews r
               LEFT JOIN forum_shop_order_items oi ON oi.order_id = r.order_id AND oi.product_id = r.product_id
               LEFT JOIN forum_users u ON u.id = r.user_id
              WHERE r.product_id = ?
              ORDER BY r.id DESC
              LIMIT 100",
        )
        .bind(product_id)
        .fetch_all(pool)
        .await?;
        let mut items: Vec<ShopReview> = rows.iter().map(shop_review_row).collect();
        enrich_shop_review_users(pool, &mut items, viewer_id).await;
        let stat = sqlx::query(
            "SELECT COUNT(*) AS n, COALESCE(AVG(rating), 0) AS a FROM forum_shop_reviews WHERE product_id = ?",
        )
        .bind(product_id)
        .fetch_one(pool)
        .await?;
        let total: i64 = stat.try_get("n").unwrap_or(0);
        let avg_raw: f64 = stat.try_get("a").unwrap_or(0.0);
        Ok(ShopReviewSummary {
            items,
            total,
            avg: round2(avg_raw),
        })
    }

    pub async fn save_shop_review(
        &self,
        user_id: i64,
        order_id: i64,
        product_id: i64,
        rating: i64,
        content: &str,
    ) -> Result<ShopReview, WriteError> {
        if !(1..=5).contains(&rating) {
            return Err(WriteError::BadRequest("评分需要是 1-5 星".into()));
        }
        if content.chars().count() > MAX_SHOP_REVIEW_CHARS {
            return Err(WriteError::BadRequest(format!(
                "评价内容最多 {MAX_SHOP_REVIEW_CHARS} 字"
            )));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let order = sqlx::query("SELECT id, order_no, user_id, status FROM forum_shop_orders WHERE id = ?")
            .bind(order_id)
            .fetch_optional(pool)
            .await?;
        let Some(order) = order else {
            return Err(WriteError::NotFound("订单不存在".into()));
        };
        let owner: Option<i64> = order.try_get("user_id").ok().flatten();
        if owner != Some(user_id) {
            return Err(WriteError::Forbidden("只能评价自己的订单".into()));
        }
        let status: String = order.try_get("status").unwrap_or_default();
        if status != "paid" && status != "shipped" {
            return Err(WriteError::BadRequest("订单付款或发货后才能评价".into()));
        }
        let order_no: String = order.try_get("order_no").unwrap_or_default();
        let in_order: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_shop_order_items WHERE order_id = ? AND product_id = ?",
        )
        .bind(order_id)
        .bind(product_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if in_order == 0 {
            return Err(WriteError::BadRequest("该商品不在此订单中".into()));
        }
        let existing: Option<i64> = sqlx::query(
            "SELECT id FROM forum_shop_reviews WHERE order_id = ? AND product_id = ?",
        )
        .bind(order_id)
        .bind(product_id)
        .fetch_optional(pool)
        .await?
        .map(|r| r.try_get("id").unwrap_or(0));
        if existing.is_some() {
            return Err(WriteError::Conflict("该订单的这件商品已经评价过了".into()));
        }
        let now = now_iso();
        let res = sqlx::query(
            "INSERT INTO forum_shop_reviews (order_id, order_no, user_id, product_id, rating, content, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(order_id)
        .bind(&order_no)
        .bind(user_id)
        .bind(product_id)
        .bind(rating)
        .bind(content.trim())
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?;
        let id = res.last_insert_rowid();
        let row = sqlx::query(
            "SELECT r.*, COALESCE(oi.name_snapshot, '') AS product_name,
                    u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins, u.join_time AS u_join_time
               FROM forum_shop_reviews r
               LEFT JOIN forum_shop_order_items oi ON oi.order_id = r.order_id AND oi.product_id = r.product_id
               LEFT JOIN forum_users u ON u.id = r.user_id
              WHERE r.id = ?",
        )
        .bind(id)
        .fetch_one(pool)
        .await?;
        let mut review = shop_review_row(&row);
        enrich_shop_review_users(pool, std::slice::from_mut(&mut review), Some(user_id)).await;
        Ok(review)
    }

    /* ---------------------------- 内嵌投票 ---------------------------- */

    pub async fn create_poll(
        &self,
        user_id: i64,
        question: &str,
        options: &[String],
    ) -> Result<Poll, WriteError> {
        let q = question.trim();
        if q.is_empty() || q.chars().count() > MAX_POLL_QUESTION_CHARS {
            return Err(WriteError::BadRequest(format!(
                "投票题目需要 1-{MAX_POLL_QUESTION_CHARS} 个字"
            )));
        }
        let mut cleaned: Vec<String> = Vec::new();
        for o in options {
            let t = o.trim();
            if t.is_empty() {
                continue;
            }
            if t.chars().count() > MAX_POLL_OPTION_CHARS {
                return Err(WriteError::BadRequest(format!(
                    "每个选项最多 {MAX_POLL_OPTION_CHARS} 个字"
                )));
            }
            cleaned.push(t.to_string());
        }
        if cleaned.len() < 2 || cleaned.len() > MAX_POLL_OPTIONS {
            return Err(WriteError::BadRequest(format!(
                "投票需要 2-{MAX_POLL_OPTIONS} 个选项"
            )));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let now = now_iso();
        let options_json = serde_json::to_string(&cleaned).unwrap_or_else(|_| "[]".to_string());
        let res = sqlx::query(
            "INSERT INTO forum_inline_polls (user_id, question, options, created_at) VALUES (?, ?, ?, ?)",
        )
        .bind(user_id)
        .bind(q)
        .bind(&options_json)
        .bind(&now)
        .execute(pool)
        .await?;
        let id = res.last_insert_rowid();
        Ok(Poll {
            id,
            user_id,
            question: q.to_string(),
            counts: vec![0; cleaned.len()],
            total: 0,
            options: cleaned,
            my_vote: None,
            created_at: now,
            discussion_id: None,
            discussion_title: String::new(),
        })
    }

    pub async fn get_poll(&self, viewer_id: Option<i64>, poll_id: i64) -> Result<Poll, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query("SELECT * FROM forum_inline_polls WHERE id = ?")
            .bind(poll_id)
            .fetch_optional(pool)
            .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("投票不存在".into()));
        };
        let question: String = row.try_get("question").unwrap_or_default();
        let options_json: String = row.try_get("options").unwrap_or_else(|_| "[]".to_string());
        let options = parse_steps(&options_json);
        let mut counts = vec![0i64; options.len()];
        let vote_rows = sqlx::query(
            "SELECT option_idx, COUNT(*) AS n FROM forum_inline_poll_votes WHERE poll_id = ? GROUP BY option_idx",
        )
        .bind(poll_id)
        .fetch_all(pool)
        .await?;
        for r in &vote_rows {
            let idx: i64 = r.try_get("option_idx").unwrap_or(-1);
            let n: i64 = r.try_get("n").unwrap_or(0);
            if idx >= 0 && (idx as usize) < counts.len() {
                counts[idx as usize] = n;
            }
        }
        let total: i64 = counts.iter().sum();
        let my_vote: Option<i64> = if let Some(uid) = viewer_id {
            sqlx::query("SELECT option_idx FROM forum_inline_poll_votes WHERE poll_id = ? AND user_id = ?")
                .bind(poll_id)
                .bind(uid)
                .fetch_optional(pool)
                .await?
                .map(|r| r.try_get("option_idx").unwrap_or(0))
        } else {
            None
        };
        Ok(Poll {
            id: poll_id,
            user_id: row.try_get("user_id").unwrap_or(0),
            question,
            options,
            counts,
            total,
            my_vote,
            created_at: row.try_get("created_at").unwrap_or_default(),
            discussion_id: None,
            discussion_title: String::new(),
        })
    }

    pub async fn vote_poll(
        &self,
        user_id: i64,
        poll_id: i64,
        option_idx: i64,
    ) -> Result<Poll, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query("SELECT options FROM forum_inline_polls WHERE id = ?")
            .bind(poll_id)
            .fetch_optional(pool)
            .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("投票不存在".into()));
        };
        let options = parse_steps(&row.try_get::<String, _>("options").unwrap_or_else(|_| "[]".to_string()));
        if option_idx < 0 || option_idx as usize >= options.len() {
            return Err(WriteError::BadRequest("选项不存在".into()));
        }
        sqlx::query(
            "INSERT INTO forum_inline_poll_votes (poll_id, user_id, option_idx, created_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(poll_id, user_id) DO UPDATE SET option_idx = excluded.option_idx, created_at = excluded.created_at",
        )
        .bind(poll_id)
        .bind(user_id)
        .bind(option_idx)
        .bind(now_iso())
        .execute(pool)
        .await?;
        self.get_poll(Some(user_id), poll_id).await
    }

    /* ---------------------------- 自定义表情 ---------------------------- */

    pub async fn list_chat_emojis(&self, user_id: i64) -> Result<Vec<ChatEmoji>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT id, user_id, name, hash, ext, created_at FROM forum_chat_emojis
              WHERE user_id = ? ORDER BY id DESC",
        )
        .bind(user_id)
        .fetch_all(pool)
        .await?;
        Ok(rows.iter().map(emoji_row).collect())
    }

    pub async fn add_chat_emoji(
        &self,
        user_id: i64,
        name: &str,
        hash: &str,
        ext: &str,
    ) -> Result<ChatEmoji, WriteError> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 32 {
            return Err(WriteError::BadRequest("表情名称需要 1-32 个字".into()));
        }
        if !matches!(ext, "png" | "jpg" | "gif" | "webp") {
            return Err(WriteError::BadRequest("只支持 PNG/JPG/GIF/WebP 表情".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let existing = sqlx::query("SELECT * FROM forum_chat_emojis WHERE user_id = ? AND hash = ?")
            .bind(user_id)
            .bind(hash)
            .fetch_optional(pool)
            .await?;
        if let Some(row) = existing {
            sqlx::query("UPDATE forum_chat_emojis SET name = ? WHERE id = ?")
                .bind(name)
                .bind(row.try_get::<i64, _>("id").unwrap_or(0))
                .execute(pool)
                .await?;
            let row = sqlx::query("SELECT * FROM forum_chat_emojis WHERE user_id = ? AND hash = ?")
                .bind(user_id)
                .bind(hash)
                .fetch_one(pool)
                .await?;
            return Ok(emoji_row(&row));
        }
        let count: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_chat_emojis WHERE user_id = ?")
            .bind(user_id)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        if count >= MAX_EMOJI_PER_USER {
            return Err(WriteError::BadRequest(format!(
                "每位用户最多收藏 {MAX_EMOJI_PER_USER} 个自定义表情"
            )));
        }
        sqlx::query(
            "INSERT INTO forum_chat_emojis (user_id, name, hash, ext, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(user_id)
        .bind(name)
        .bind(hash)
        .bind(ext)
        .bind(now_iso())
        .execute(pool)
        .await?;
        let row = sqlx::query("SELECT * FROM forum_chat_emojis WHERE user_id = ? AND hash = ?")
            .bind(user_id)
            .bind(hash)
            .fetch_one(pool)
            .await?;
        Ok(emoji_row(&row))
    }

    pub async fn delete_chat_emoji(
        &self,
        user_id: i64,
        emoji_id: i64,
    ) -> Result<Option<String>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query("SELECT hash, ext FROM forum_chat_emojis WHERE id = ? AND user_id = ?")
            .bind(emoji_id)
            .bind(user_id)
            .fetch_optional(pool)
            .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("表情不存在".into()));
        };
        let hash: String = row.try_get("hash").unwrap_or_default();
        let ext: String = row.try_get("ext").unwrap_or_else(|_| "png".to_string());
        sqlx::query("DELETE FROM forum_chat_emojis WHERE id = ? AND user_id = ?")
            .bind(emoji_id)
            .bind(user_id)
            .execute(pool)
            .await?;
        let remaining: i64 = sqlx::query("SELECT COUNT(*) AS n FROM forum_chat_emojis WHERE hash = ?")
            .bind(&hash)
            .fetch_one(pool)
            .await?
            .try_get("n")
            .unwrap_or(0);
        let used_in_posts: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_posts WHERE is_deleted = 0 AND content_html LIKE ?",
        )
        .bind(format!("%/forum-emojis/{hash}.%"))
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        Ok(if remaining == 0 && used_in_posts == 0 {
            Some(format!("{hash}.{ext}"))
        } else {
            None
        })
    }

    /* ---------------------------- 楼中楼回复 ---------------------------- */

    pub async fn set_post_parent(
        &self,
        post_id: i64,
        parent_post_id: i64,
        discussion_id: i64,
    ) -> Result<(), WriteError> {
        if post_id == parent_post_id {
            return Err(WriteError::BadRequest("不能回复自己".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let ok: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_posts WHERE id = ? AND discussion_id = ? AND is_deleted = 0",
        )
        .bind(parent_post_id)
        .bind(discussion_id)
        .fetch_one(&*pool)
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
        .bind(parent_post_id)
        .bind(now_iso())
        .execute(&*pool)
        .await?;
        Ok(())
    }

    pub async fn post_parents_map(
        &self,
        pool: &SqlitePool,
        post_ids: &[i64],
    ) -> Result<HashMap<i64, (i64, i64, String)>, WriteError> {
        let mut out: HashMap<i64, (i64, i64, String)> = HashMap::new();
        if post_ids.is_empty() {
            return Ok(out);
        }
        let ph = vec!["?"; post_ids.len()].join(",");
        let sql = format!(
            "SELECT pp.post_id, pp.parent_post_id, p.number AS parent_number,
                    COALESCE(NULLIF(u.display_name, ''), u.username, '匿名同好') AS parent_author
               FROM forum_post_parents pp
               LEFT JOIN forum_posts p ON p.id = pp.parent_post_id
               LEFT JOIN forum_users u ON u.id = p.user_id
              WHERE pp.post_id IN ({ph})"
        );
        let mut q = sqlx::query(&sql);
        for id in post_ids {
            q = q.bind(*id);
        }
        for r in q.fetch_all(pool).await? {
            let post_id: i64 = r.try_get("post_id").unwrap_or(0);
            let parent_post_id: i64 = r.try_get("parent_post_id").unwrap_or(0);
            let parent_number: i64 = r.try_get("parent_number").unwrap_or(0);
            let parent_author: String = r.try_get("parent_author").unwrap_or_default();
            out.insert(post_id, (parent_post_id, parent_number, parent_author));
        }
        Ok(out)
    }
}

fn tutorial_row(row: &sqlx::sqlite::SqliteRow, has_user: bool) -> Tutorial {
    let steps_json: String = row.try_get("steps").unwrap_or_else(|_| "[]".to_string());
    let steps = parse_steps(&steps_json);
    let steps_done = if has_user {
        let s: String = row.try_get("steps_done").unwrap_or_else(|_| "[]".to_string());
        let mut v: Vec<i64> = parse_i64_list(&s)
            .into_iter()
            .filter(|i| *i >= 0 && (*i as usize) < steps.len())
            .collect();
        v.sort_unstable();
        v.dedup();
        v
    } else {
        Vec::new()
    };
    let percent: i64 = if has_user { row.try_get("percent").unwrap_or(0) } else { 0 };
    Tutorial {
        id: row.try_get("id").unwrap_or(0),
        title: row.try_get("title").unwrap_or_default(),
        cat: row.try_get("cat").unwrap_or_default(),
        level: row.try_get("level").unwrap_or_default(),
        summary: row.try_get("summary").unwrap_or_default(),
        content: row.try_get("content").unwrap_or_default(),
        steps,
        minutes: row.try_get("minutes").unwrap_or(0),
        author: row.try_get("author").unwrap_or_default(),
        icon: row.try_get("icon").unwrap_or_default(),
        topic_id: row.try_get("topic_id").ok().flatten(),
        sort: row.try_get("sort").unwrap_or(0),
        active: row.try_get::<i64, _>("active").unwrap_or(1) != 0,
        created_at: row.try_get("created_at").unwrap_or_default(),
        updated_at: row.try_get("updated_at").unwrap_or_default(),
        steps_done,
        percent,
        completed: has_user && row.try_get::<i64, _>("completed").unwrap_or(0) != 0,
    }
}

fn review_subject_row(row: &sqlx::sqlite::SqliteRow) -> ReviewSubject {
    let meta_raw: Option<String> = row.try_get("meta").ok().flatten();
    let meta = meta_raw.and_then(|s| {
        let t = s.trim();
        if t.is_empty() {
            None
        } else {
            Some(serde_json::from_str::<Value>(t).unwrap_or(Value::String(t.to_string())))
        }
    });
    ReviewSubject {
        id: row.try_get("id").unwrap_or(0),
        type_: row.try_get("type").unwrap_or_default(),
        title: row.try_get("title").unwrap_or_default(),
        slug: row.try_get("slug").unwrap_or_default(),
        subtitle: row.try_get("subtitle").unwrap_or_default(),
        cover: row.try_get("cover").unwrap_or_default(),
        cover_pos: row.try_get("cover_pos").unwrap_or_default(),
        meta,
        rating_count: row.try_get("rating_count").unwrap_or(0),
        rating_sum: row.try_get("rating_sum").unwrap_or(0.0),
        score: row.try_get("score").unwrap_or(0.0),
        created_at: row.try_get("created_at").unwrap_or_default(),
        updated_at: row.try_get("updated_at").unwrap_or_default(),
    }
}

fn review_rating_row(row: &sqlx::sqlite::SqliteRow) -> ReviewRating {
    let scores_raw: String = row.try_get("scores").unwrap_or_else(|_| "{}".to_string());
    let mut scores: HashMap<String, i64> = HashMap::new();
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&scores_raw) {
        for (k, v) in map {
            let n = v.as_i64().or_else(|| v.as_f64().map(|f| f.round() as i64)).unwrap_or(0);
            if n > 0 {
                scores.insert(k, n);
            }
        }
    }
    ReviewRating {
        id: row.try_get("id").unwrap_or(0),
        subject_id: row.try_get("subject_id").unwrap_or(0),
        user_id: row.try_get("user_id").unwrap_or(0),
        user: user_from_prefixed_row(row, "u"),
        scores,
        overall: row.try_get("overall").unwrap_or(0),
        content: row.try_get("content").unwrap_or_default(),
        region: row.try_get("region").unwrap_or_default(),
        age_band: row.try_get("age_band").unwrap_or_default(),
        gender: row.try_get("gender").unwrap_or_default(),
        created_at: row.try_get("created_at").unwrap_or_default(),
        updated_at: row.try_get("updated_at").unwrap_or_default(),
    }
}

async fn enrich_rating_users(pool: &SqlitePool, ratings: &mut [ReviewRating]) {
    let ids: Vec<i64> = ratings.iter().map(|r| r.user_id).collect();
    let eq = super::economy::equipped_map(pool, &ids).await.unwrap_or_default();
    let ident = identity_map(pool, &ids).await.unwrap_or_default();
    for r in ratings.iter_mut() {
        r.user.equipped = eq.get(&r.user_id).cloned().unwrap_or_default();
        if let Some(i) = ident.get(&r.user_id) {
            r.user.legacy_title = i.legacy_title.clone();
            r.user.badges = i.badges.clone();
        }
    }
}

fn shop_review_row(row: &sqlx::sqlite::SqliteRow) -> ShopReview {
    ShopReview {
        id: row.try_get("id").unwrap_or(0),
        order_id: row.try_get("order_id").unwrap_or(0),
        order_no: row.try_get("order_no").unwrap_or_default(),
        product_id: row.try_get("product_id").unwrap_or(0),
        product_name: row.try_get("product_name").unwrap_or_default(),
        user: user_from_prefixed_row(row, "u"),
        rating: row.try_get("rating").unwrap_or(0),
        content: row.try_get("content").unwrap_or_default(),
        created_at: row.try_get("created_at").unwrap_or_default(),
        updated_at: row.try_get("updated_at").unwrap_or_default(),
    }
}

async fn enrich_shop_review_users(
    pool: &SqlitePool,
    items: &mut [ShopReview],
    _viewer_id: Option<i64>,
) {
    let ids: Vec<i64> = items.iter().map(|r| r.user.id).collect();
    let eq = super::economy::equipped_map(pool, &ids).await.unwrap_or_default();
    let ident = identity_map(pool, &ids).await.unwrap_or_default();
    for r in items.iter_mut() {
        r.user.equipped = eq.get(&r.user.id).cloned().unwrap_or_default();
        if let Some(i) = ident.get(&r.user.id) {
            r.user.legacy_title = i.legacy_title.clone();
            r.user.badges = i.badges.clone();
        }
    }
}

fn emoji_row(row: &sqlx::sqlite::SqliteRow) -> ChatEmoji {
    let hash: String = row.try_get("hash").unwrap_or_default();
    let ext: String = row.try_get("ext").unwrap_or_else(|_| "png".to_string());
    ChatEmoji {
        id: row.try_get("id").unwrap_or(0),
        user_id: row.try_get("user_id").unwrap_or(0),
        name: row.try_get("name").unwrap_or_default(),
        url: format!("/forum-emojis/{hash}.{ext}"),
        hash,
        ext,
        created_at: row.try_get("created_at").unwrap_or_default(),
    }
}

/// 校验自定义表情图片：只接受 PNG/JPG/GIF/WebP，返回 (扩展名, SHA-256 十六进制)。
pub fn validate_emoji_image(data: &[u8]) -> Result<(&'static str, String), &'static str> {
    if data.is_empty() {
        return Err("图片为空");
    }
    if data.len() > MAX_EMOJI_BYTES {
        return Err("表情图片不能超过 1MB");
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
    if image::load_from_memory(data).is_err() {
        return Err("图片内容损坏或无法识别");
    }
    let mut hasher = Sha256::new();
    hasher.update(data);
    let hash = hex::encode(hasher.finalize());
    Ok((ext, hash))
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AdminSubjectRating {
    pub id: i64,
    pub subject_id: i64,
    pub subject_title: String,
    pub subject_type: String,
    pub user_id: i64,
    pub username: String,
    pub display_name: String,
    pub overall: i64,
    pub scores: HashMap<String, i64>,
    pub content: String,
    pub region: String,
    pub age_band: String,
    pub gender: String,
    pub created_at: String,
}

impl ForumStore {
    pub async fn admin_shop_reviews(
        &self,
        limit: i64,
    ) -> Result<Vec<ShopReview>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let limit = limit.clamp(1, 1000);
        let rows = sqlx::query(
            "SELECT r.*, COALESCE(oi.name_snapshot, '') AS product_name,
                    u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                    u.avatar_url AS u_avatar_url, u.bio AS u_bio, u.points AS u_points,
                    u.level AS u_level, u.exp AS u_exp, u.catcoins AS u_catcoins, u.join_time AS u_join_time
               FROM forum_shop_reviews r
               LEFT JOIN forum_shop_order_items oi ON oi.order_id = r.order_id AND oi.product_id = r.product_id
               LEFT JOIN forum_users u ON u.id = r.user_id
              ORDER BY r.id DESC
              LIMIT ?",
        )
        .bind(limit)
        .fetch_all(pool)
        .await?;
        Ok(rows.iter().map(shop_review_row).collect())
    }

    pub async fn delete_shop_review(&self, id: i64) -> Result<(), WriteError> {
        if id <= 0 {
            return Err(WriteError::BadRequest("评价 ID 不合法".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let res = sqlx::query("DELETE FROM forum_shop_reviews WHERE id = ?")
            .bind(id)
            .execute(pool)
            .await?;
        if res.rows_affected() == 0 {
            return Err(WriteError::NotFound("评价不存在".into()));
        }
        Ok(())
    }

    pub async fn admin_review_ratings(
        &self,
        limit: i64,
    ) -> Result<Vec<AdminSubjectRating>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let limit = limit.clamp(1, 1000);
        let rows = sqlx::query(
            "SELECT r.id, r.subject_id, COALESCE(s.title, '') AS subject_title,
                    COALESCE(s.type, '') AS subject_type, r.user_id,
                    COALESCE(u.username, '') AS username,
                    COALESCE(NULLIF(u.display_name, ''), u.username, '') AS display_name,
                    r.overall, r.scores, r.content, r.region, r.age_band, r.gender, r.created_at
               FROM forum_review_ratings r
               LEFT JOIN forum_review_subjects s ON s.id = r.subject_id
               LEFT JOIN forum_users u ON u.id = r.user_id
              ORDER BY r.id DESC
              LIMIT ?",
        )
        .bind(limit)
        .fetch_all(pool)
        .await?;
        Ok(rows
            .iter()
            .map(|row| {
                let scores_raw: String = row.try_get("scores").unwrap_or_default();
                let scores: HashMap<String, i64> =
                    serde_json::from_str(&scores_raw).unwrap_or_default();
                AdminSubjectRating {
                    id: row.try_get("id").unwrap_or(0),
                    subject_id: row.try_get("subject_id").unwrap_or(0),
                    subject_title: row.try_get("subject_title").unwrap_or_default(),
                    subject_type: row.try_get("subject_type").unwrap_or_default(),
                    user_id: row.try_get("user_id").unwrap_or(0),
                    username: row.try_get("username").unwrap_or_default(),
                    display_name: row.try_get("display_name").unwrap_or_default(),
                    overall: row.try_get("overall").unwrap_or(0),
                    scores,
                    content: row.try_get("content").unwrap_or_default(),
                    region: row.try_get("region").unwrap_or_default(),
                    age_band: row.try_get("age_band").unwrap_or_default(),
                    gender: row.try_get("gender").unwrap_or_default(),
                    created_at: row.try_get("created_at").unwrap_or_default(),
                }
            })
            .collect())
    }

    pub async fn delete_review_rating(&self, id: i64) -> Result<(), WriteError> {
        if id <= 0 {
            return Err(WriteError::BadRequest("评分 ID 不合法".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query("SELECT subject_id FROM forum_review_ratings WHERE id = ?")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| WriteError::NotFound("评分不存在".into()))?;
        let subject_id: i64 = row.try_get("subject_id").unwrap_or(0);
        sqlx::query("DELETE FROM forum_review_ratings WHERE id = ?")
            .bind(id)
            .execute(pool)
            .await?;
        recompute_subject_score(pool, subject_id).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emoji_validation_accepts_png_and_rejects_text_and_oversize() {
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            24,
            24,
            image::Rgba([30, 180, 120, 255]),
        ));
        let mut buf = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
            .unwrap();
        let (ext, hash) = validate_emoji_image(&buf).expect("png should pass");
        assert_eq!(ext, "png");
        assert_eq!(hash.len(), 64);
        assert!(validate_emoji_image(b"<svg onload=alert(1)>").is_err());
        assert!(validate_emoji_image(&vec![0u8; MAX_EMOJI_BYTES + 1]).is_err());
    }

    #[test]
    fn steps_parser_and_score_rounding_are_stable() {
        assert_eq!(parse_steps(r#"["a","b",""]"#), vec!["a".to_string(), "b".to_string()]);
        assert_eq!(round2(7.005), 7.01);
        assert_eq!(round2(10.0 / 3.0), 3.33);
    }
}