//! 论坛经济系统（P2-4）：猫猫币 / 经验等级 / 每日任务 / 装扮 / 商城 / 投币。
//!
//! 复刻原站 `cathi-linkage` 与 `cathi-shop` 的公开业务规则：
//! - 发帖 / 回复奖励经验与猫猫币（默认 10 EXP + 5 猫猫币），等级只升不降；
//! - 每日任务（签到 / 发帖 / 回复 / 点赞）领取猫猫币；
//! - 装饰商城用猫猫币购买装扮，支持头像框 / 头饰 / 名片三个槽位；
//! - 猫猫币商城（商品、下单、标记付款、管理员发货）、帖子投币与收支流水。
use super::{now_iso, ForumStore, WriteError};
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;

pub const EXP_PER_POST: i64 = 10;
pub const POINTS_PER_POST: i64 = 5;

pub fn exp_for_level(level: i64) -> i64 {
    if level <= 1 {
        return 0;
    }
    let k = level - 1;
    100 * k * (k + 1) / 2
}

pub fn level_from_exp(exp: i64) -> i64 {
    let mut level = 1i64;
    while level < 200 && exp_for_level(level + 1) <= exp {
        level += 1;
    }
    level
}

fn today_local() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn norm_ts(v: Option<&serde_json::Value>) -> String {
    let s = match v {
        Some(serde_json::Value::String(s)) => s.trim().to_string(),
        _ => String::new(),
    };
    if s.len() == 19 && s.as_bytes().get(10) == Some(&b' ') {
        format!("{}T{}", &s[..10], &s[11..])
    } else {
        s
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EconomyStats {
    pub exp: i64,
    pub level: i64,
    pub points: i64,
    pub exp_to_next: i64,
}

impl EconomyStats {
    fn from_parts(exp: i64, level: i64, points: i64) -> Self {
        let level = level.max(1);
        Self {
            exp,
            level,
            points,
            exp_to_next: (level * 100).max(1),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EconomyMe {
    pub stats: EconomyStats,
    pub owned_decorations: Vec<i64>,
    pub equipped: HashMap<String, i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Decoration {
    pub id: i64,
    pub name: String,
    pub description: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub cost: i64,
    pub asset: String,
    pub rarity: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BuyResult {
    pub bought: bool,
    pub already_owned: bool,
    pub item_id: i64,
    pub item_name: String,
    pub cost: i64,
    pub coins: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EquipResult {
    pub equipped: HashMap<String, i64>,
    pub coins: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DailyQuests {
    pub checkin: bool,
    pub post: i64,
    pub reply: i64,
    pub like: i64,
    pub checkin_claimed: bool,
    pub post_claimed: bool,
    pub reply_claimed: bool,
    pub like_claimed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ClaimResult {
    pub claimed: bool,
    pub quest_key: String,
    pub reward: i64,
    pub already: bool,
    pub points: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AchievementQuest {
    pub id: i64,
    pub quest_type: String,
    pub title: String,
    pub description: String,
    pub requirement: i64,
    pub progress: i64,
    pub completed: bool,
    pub claimed: bool,
    pub exp_reward: i64,
    pub points_reward: i64,
    pub period: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct QuestCenter {
    pub daily: DailyQuests,
    pub achievements: Vec<AchievementQuest>,
    pub stats: EconomyStats,
    pub today: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ShopProduct {
    pub id: i64,
    pub name: String,
    pub cat: String,
    pub description: String,
    pub price: f64,
    pub fmt: String,
    pub size: String,
    pub lic: String,
    pub author: String,
    pub icon: String,
    pub features: Vec<String>,
    pub spec: serde_json::Map<String, serde_json::Value>,
    pub cover: String,
    pub sales: i64,
    pub sort: i64,
    #[serde(default = "default_true")]
    pub active: bool,
    pub aspect: String,
    pub stock: i64,
    pub per_limit: i64,
    /// 商品评价（P2-5）
    #[serde(default)]
    pub rating_count: i64,
    #[serde(default)]
    pub rating_avg: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ShopOrderItem {
    pub product_id: i64,
    pub name_snapshot: String,
    pub price_snapshot: f64,
    pub qty: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_link: Option<String>,
    /// 当前订单的这件商品是否已评价（P2-5）。
    #[serde(default)]
    pub reviewed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ShopOrder {
    pub id: i64,
    pub order_no: String,
    pub user_id: Option<i64>,
    pub total: f64,
    pub status: String,
    pub pay_channel: String,
    pub paid_at: String,
    pub shipped_at: String,
    pub ship_note: String,
    pub contact: String,
    pub buyer_note: String,
    pub created_at: String,
    pub updated_at: String,
    pub buyer: String,
    pub items: Vec<ShopOrderItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TipResult {
    pub amount: i64,
    pub left: i64,
    pub total: i64,
    pub to_points: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LedgerEntry {
    pub id: i64,
    #[serde(rename = "type")]
    pub type_: String,
    pub amount: i64,
    pub note: String,
    pub discussion_id: Option<i64>,
    pub discussion_title: String,
    pub created_at: String,
}

pub async fn init_economy_schema(pool: &SqlitePool) -> crate::Result<()> {
    let statements = [
        "CREATE TABLE IF NOT EXISTS forum_user_stats (
            user_id INTEGER PRIMARY KEY,
            exp INTEGER NOT NULL DEFAULT 0,
            level INTEGER NOT NULL DEFAULT 1,
            points INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE TABLE IF NOT EXISTS forum_quests (
            id INTEGER PRIMARY KEY,
            quest_type TEXT NOT NULL DEFAULT 'post',
            title TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            requirement INTEGER NOT NULL DEFAULT 1,
            exp_reward INTEGER NOT NULL DEFAULT 0,
            points_reward INTEGER NOT NULL DEFAULT 0,
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE TABLE IF NOT EXISTS forum_user_quests (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            quest_id INTEGER NOT NULL,
            progress INTEGER NOT NULL DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            claimed INTEGER NOT NULL DEFAULT 0,
            period TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT '',
            UNIQUE(user_id, quest_id, period)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_user_quests_period ON forum_user_quests(user_id, period)",
        "CREATE TABLE IF NOT EXISTS forum_daily_claims (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            quest_key TEXT NOT NULL,
            claim_date TEXT NOT NULL,
            claimed_at TEXT NOT NULL DEFAULT '',
            UNIQUE(user_id, quest_key, claim_date)
        )",
        "CREATE TABLE IF NOT EXISTS forum_decorations (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            type TEXT NOT NULL DEFAULT '',
            cost INTEGER NOT NULL DEFAULT 0,
            asset TEXT NOT NULL DEFAULT '',
            rarity TEXT NOT NULL DEFAULT 'common',
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE TABLE IF NOT EXISTS forum_user_decorations (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            decoration_id INTEGER NOT NULL,
            acquired_at TEXT NOT NULL DEFAULT '',
            UNIQUE(user_id, decoration_id)
        )",
        "CREATE TABLE IF NOT EXISTS forum_user_equipped (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            slot TEXT NOT NULL,
            decoration_id INTEGER NOT NULL,
            UNIQUE(user_id, slot)
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_user_equipped_user ON forum_user_equipped(user_id)",
        "CREATE TABLE IF NOT EXISTS forum_tag_dress (
            id INTEGER PRIMARY KEY,
            tag_id INTEGER NOT NULL,
            decoration_id INTEGER NOT NULL
        )",
        "CREATE TABLE IF NOT EXISTS forum_shop_products (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            cat TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            price REAL NOT NULL DEFAULT 0,
            fmt TEXT NOT NULL DEFAULT '',
            size TEXT NOT NULL DEFAULT '',
            lic TEXT NOT NULL DEFAULT '',
            author TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT '',
            features TEXT NOT NULL DEFAULT '[]',
            file_link TEXT NOT NULL DEFAULT '',
            cover TEXT NOT NULL DEFAULT '',
            sales INTEGER NOT NULL DEFAULT 0,
            sort INTEGER NOT NULL DEFAULT 0,
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT '',
            spec TEXT NOT NULL DEFAULT '{}',
            aspect TEXT NOT NULL DEFAULT '4:5',
            stock INTEGER NOT NULL DEFAULT -1,
            per_limit INTEGER NOT NULL DEFAULT 0
        )",
        "CREATE TABLE IF NOT EXISTS forum_shop_orders (
            id INTEGER PRIMARY KEY,
            order_no TEXT NOT NULL UNIQUE,
            user_id INTEGER,
            total REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'pending',
            pay_channel TEXT NOT NULL DEFAULT 'alipay',
            pay_mode TEXT NOT NULL DEFAULT '',
            alipay_trade_no TEXT NOT NULL DEFAULT '',
            buyer_note TEXT NOT NULL DEFAULT '',
            contact TEXT NOT NULL DEFAULT '',
            paid_at TEXT NOT NULL DEFAULT '',
            shipped_at TEXT NOT NULL DEFAULT '',
            ship_note TEXT NOT NULL DEFAULT '',
            auto_shipped INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_shop_orders_user ON forum_shop_orders(user_id, id DESC)",
        "CREATE TABLE IF NOT EXISTS forum_shop_order_items (
            id INTEGER PRIMARY KEY,
            order_id INTEGER NOT NULL,
            product_id INTEGER NOT NULL,
            name_snapshot TEXT NOT NULL DEFAULT '',
            price_snapshot REAL NOT NULL DEFAULT 0,
            qty INTEGER NOT NULL DEFAULT 1
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_shop_order_items_order ON forum_shop_order_items(order_id)",
        "CREATE TABLE IF NOT EXISTS forum_shop_tips (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            discussion_id INTEGER NOT NULL,
            to_user_id INTEGER NOT NULL,
            amount INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_shop_tips_disc ON forum_shop_tips(discussion_id)",
        "CREATE TABLE IF NOT EXISTS forum_shop_coin_ledger (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            discussion_id INTEGER,
            type TEXT NOT NULL DEFAULT '',
            amount INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_shop_coin_ledger_user ON forum_shop_coin_ledger(user_id, id DESC)",
        // 原站 fcl_exp_logs 的经验变动历史（只增不改，供迁移与审计）
        "CREATE TABLE IF NOT EXISTS forum_exp_logs (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            exp INTEGER NOT NULL DEFAULT 0,
            old_exp INTEGER NOT NULL DEFAULT 0,
            new_exp INTEGER NOT NULL DEFAULT 0,
            type TEXT NOT NULL DEFAULT '',
            relationship TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE INDEX IF NOT EXISTS idx_forum_exp_logs_user ON forum_exp_logs(user_id, id DESC)",
        "CREATE TABLE IF NOT EXISTS forum_shop_history (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            discussion_id INTEGER NOT NULL,
            viewed_at TEXT NOT NULL DEFAULT ''
        )",
        "CREATE TABLE IF NOT EXISTS forum_shop_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL DEFAULT ''
        )",
    ];
    for sql in statements {
        sqlx::query(sql).execute(pool).await?;
    }
    Ok(())
}

/* ---------------- 事务内奖励 / 任务进度 ---------------- */

pub(super) async fn ensure_stats_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    user_id: i64,
    iso: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT OR IGNORE INTO forum_user_stats (user_id, exp, level, points, created_at, updated_at)
         VALUES (?, 0, 1, 0, ?, ?)",
    )
    .bind(user_id)
    .bind(iso)
    .bind(iso)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub(super) async fn award_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    user_id: i64,
    exp: i64,
    points: i64,
    iso: &str,
) -> Result<EconomyStats, sqlx::Error> {
    ensure_stats_tx(tx, user_id, iso).await?;
    let row = sqlx::query("SELECT exp, level, points FROM forum_user_stats WHERE user_id = ?")
        .bind(user_id)
        .fetch_one(&mut **tx)
        .await?;
    let old_exp: i64 = row.try_get("exp").unwrap_or(0);
    let old_level: i64 = row.try_get("level").unwrap_or(1);
    let old_points: i64 = row.try_get("points").unwrap_or(0);
    let exp = (old_exp + exp.max(0)).max(0);
    let points = (old_points + points.max(0)).max(0);
    let level = old_level.max(level_from_exp(exp)).max(1);
    sqlx::query(
        "UPDATE forum_user_stats SET exp = ?, level = ?, points = ?, updated_at = ? WHERE user_id = ?",
    )
    .bind(exp)
    .bind(level)
    .bind(points)
    .bind(iso)
    .bind(user_id)
    .execute(&mut **tx)
    .await?;
    sqlx::query("UPDATE forum_users SET exp = ?, level = ?, catcoins = ? WHERE id = ?")
        .bind(exp)
        .bind(level)
        .bind(points)
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    Ok(EconomyStats::from_parts(exp, level, points))
}

/// 发帖/回复后的奖励与「发帖」成长任务进度推进。
pub(super) async fn award_post_activity_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    user_id: i64,
    iso: &str,
) -> Result<(), sqlx::Error> {
    award_tx(tx, user_id, EXP_PER_POST, POINTS_PER_POST, iso).await?;
    let period = today_local();
    let quests = sqlx::query(
        "SELECT id, requirement FROM forum_quests WHERE active = 1 AND quest_type = 'post'",
    )
    .fetch_all(&mut **tx)
    .await?;
    for q in quests {
        let qid: i64 = q.try_get("id").unwrap_or(0);
        let req: i64 = q.try_get("requirement").unwrap_or(1);
        sqlx::query(
            "INSERT OR IGNORE INTO forum_user_quests
             (user_id, quest_id, progress, completed, claimed, period, created_at, updated_at)
             VALUES (?, ?, 0, 0, 0, ?, ?, ?)",
        )
        .bind(user_id)
        .bind(qid)
        .bind(&period)
        .bind(iso)
        .bind(iso)
        .execute(&mut **tx)
        .await?;
        let cur: i64 = sqlx::query(
            "SELECT progress FROM forum_user_quests WHERE user_id = ? AND quest_id = ? AND period = ?",
        )
        .bind(user_id)
        .bind(qid)
        .bind(&period)
        .fetch_one(&mut **tx)
        .await?
        .try_get("progress")
        .unwrap_or(0);
        let next = cur + 1;
        sqlx::query(
            "UPDATE forum_user_quests
                SET progress = ?, completed = CASE WHEN ? >= ? THEN 1 ELSE completed END, updated_at = ?
              WHERE user_id = ? AND quest_id = ? AND period = ?",
        )
        .bind(next)
        .bind(next)
        .bind(req.max(1))
        .bind(iso)
        .bind(user_id)
        .bind(qid)
        .bind(&period)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// 新用户首次获得论坛身份时初始化 stats 并标记「注册」类成长任务完成。
pub(super) async fn register_new_user_state(
    pool: &SqlitePool,
    user_id: i64,
) -> Result<(), sqlx::Error> {
    let iso = now_iso();
    let period = today_local();
    let mut tx = pool.begin().await?;
    ensure_stats_tx(&mut tx, user_id, &iso).await?;
    let quests = sqlx::query(
        "SELECT id FROM forum_quests WHERE active = 1 AND quest_type = 'register'",
    )
    .fetch_all(&mut *tx)
    .await?;
    for q in quests {
        let qid: i64 = q.try_get("id").unwrap_or(0);
        sqlx::query(
            "INSERT OR IGNORE INTO forum_user_quests
             (user_id, quest_id, progress, completed, claimed, period, created_at, updated_at)
             VALUES (?, ?, 1, 1, 0, ?, ?, ?)",
        )
        .bind(user_id)
        .bind(qid)
        .bind(&period)
        .bind(&iso)
        .bind(&iso)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE forum_user_quests SET progress = MAX(progress, 1), completed = 1, updated_at = ?
              WHERE user_id = ? AND quest_id = ? AND period = ?",
        )
        .bind(&iso)
        .bind(user_id)
        .bind(qid)
        .bind(&period)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

pub(super) async fn equipped_map(
    pool: &SqlitePool,
    ids: &[i64],
) -> Result<HashMap<i64, HashMap<String, i64>>, sqlx::Error> {
    let mut out: HashMap<i64, HashMap<String, i64>> = HashMap::new();
    let mut uniq: Vec<i64> = ids.iter().copied().filter(|id| *id > 0).collect();
    uniq.sort_unstable();
    uniq.dedup();
    for uid in uniq {
        let rows = sqlx::query("SELECT slot, decoration_id FROM forum_user_equipped WHERE user_id = ?")
            .bind(uid)
            .fetch_all(pool)
            .await?;
        let mut map = HashMap::new();
        for r in rows {
            let slot: String = r.try_get("slot").unwrap_or_default();
            let did: i64 = r.try_get("decoration_id").unwrap_or(0);
            if !slot.is_empty() && did > 0 {
                map.insert(slot, did);
            }
        }
        if !map.is_empty() {
            out.insert(uid, map);
        }
    }
    Ok(out)
}

impl ForumStore {
    pub async fn economy_me(&self, forum_user_id: i64) -> Result<EconomyMe, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let iso = now_iso();
        sqlx::query(
            "INSERT OR IGNORE INTO forum_user_stats (user_id, exp, level, points, created_at, updated_at)
             VALUES (?, 0, 1, 0, ?, ?)",
        )
        .bind(forum_user_id)
        .bind(&iso)
        .bind(&iso)
        .execute(pool)
        .await?;
        let row = sqlx::query("SELECT exp, level, points FROM forum_user_stats WHERE user_id = ?")
            .bind(forum_user_id)
            .fetch_one(pool)
            .await?;
        let stats = EconomyStats::from_parts(
            row.try_get("exp").unwrap_or(0),
            row.try_get("level").unwrap_or(1),
            row.try_get("points").unwrap_or(0),
        );
        let owned = sqlx::query(
            "SELECT decoration_id FROM forum_user_decorations WHERE user_id = ? ORDER BY id ASC",
        )
        .bind(forum_user_id)
        .fetch_all(pool)
        .await?
        .iter()
        .filter_map(|r| r.try_get::<i64, _>("decoration_id").ok())
        .collect();
        let equipped = equipped_map(pool, &[forum_user_id])
            .await?
            .remove(&forum_user_id)
            .unwrap_or_default();
        Ok(EconomyMe {
            stats,
            owned_decorations: owned,
            equipped,
        })
    }

    pub async fn decorations(&self) -> Result<Vec<Decoration>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT id, name, description, type, cost, asset, rarity FROM forum_decorations ORDER BY id ASC",
        )
        .fetch_all(pool)
        .await?;
        Ok(rows
            .iter()
            .map(|r| Decoration {
                id: r.try_get("id").unwrap_or(0),
                name: r.try_get("name").unwrap_or_default(),
                description: r.try_get("description").unwrap_or_default(),
                kind: r.try_get("type").unwrap_or_default(),
                cost: r.try_get("cost").unwrap_or(0),
                asset: r.try_get("asset").unwrap_or_default(),
                rarity: r.try_get("rarity").unwrap_or_else(|_| "common".to_string()),
            })
            .collect())
    }

    pub async fn buy_decoration(
        &self,
        forum_user_id: i64,
        item_id: i64,
    ) -> Result<BuyResult, WriteError> {
        if item_id <= 0 {
            return Err(WriteError::BadRequest("item_id 必须为正整数".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let item = sqlx::query("SELECT id, name, cost FROM forum_decorations WHERE id = ?")
            .bind(item_id)
            .fetch_optional(pool)
            .await?;
        let Some(item) = item else {
            return Err(WriteError::NotFound("商品不存在".into()));
        };
        let item_name: String = item.try_get("name").unwrap_or_default();
        let cost: i64 = item.try_get("cost").unwrap_or(0);
        let iso = now_iso();
        let mut tx = pool.begin().await?;
        ensure_stats_tx(&mut tx, forum_user_id, &iso).await?;
        let owned = sqlx::query(
            "SELECT 1 FROM forum_user_decorations WHERE user_id = ? AND decoration_id = ?",
        )
        .bind(forum_user_id)
        .bind(item_id)
        .fetch_optional(&mut *tx)
        .await?
        .is_some();
        let coins: i64 = sqlx::query("SELECT points FROM forum_user_stats WHERE user_id = ?")
            .bind(forum_user_id)
            .fetch_one(&mut *tx)
            .await?
            .try_get("points")
            .unwrap_or(0);
        if owned {
            tx.commit().await?;
            return Ok(BuyResult {
                bought: false,
                already_owned: true,
                item_id,
                item_name,
                cost,
                coins,
            });
        }
        if coins < cost {
            return Err(WriteError::BadRequest(format!(
                "猫猫币不足，需要 {cost}，当前 {coins}"
            )));
        }
        let left = coins - cost;
        sqlx::query(
            "UPDATE forum_user_stats SET points = ?, updated_at = ? WHERE user_id = ?",
        )
        .bind(left)
        .bind(&iso)
        .bind(forum_user_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE forum_users SET catcoins = ? WHERE id = ?")
            .bind(left)
            .bind(forum_user_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO forum_user_decorations (user_id, decoration_id, acquired_at) VALUES (?, ?, ?)",
        )
        .bind(forum_user_id)
        .bind(item_id)
        .bind(&iso)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(BuyResult {
            bought: true,
            already_owned: false,
            item_id,
            item_name,
            cost,
            coins: left,
        })
    }

    pub async fn equip_decoration(
        &self,
        forum_user_id: i64,
        item_id: i64,
        slot: &str,
    ) -> Result<EquipResult, WriteError> {
        if item_id <= 0 {
            return Err(WriteError::BadRequest("item_id 必须为正整数".into()));
        }
        let slot = slot.trim();
        if slot.is_empty() {
            return Err(WriteError::BadRequest(
                "type 不能为空（avatar_frame / head_accessory / name_card）".into(),
            ));
        }
        if !matches!(slot, "avatar_frame" | "head_accessory" | "name_card") {
            return Err(WriteError::BadRequest("不支持的装饰槽位".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let item = sqlx::query("SELECT id, type FROM forum_decorations WHERE id = ?")
            .bind(item_id)
            .fetch_optional(pool)
            .await?;
        let Some(item) = item else {
            return Err(WriteError::NotFound("商品不存在".into()));
        };
        let kind: String = item.try_get("type").unwrap_or_default();
        if kind != slot {
            return Err(WriteError::BadRequest("装饰类型与槽位不匹配".into()));
        }
        let owned = sqlx::query(
            "SELECT 1 FROM forum_user_decorations WHERE user_id = ? AND decoration_id = ?",
        )
        .bind(forum_user_id)
        .bind(item_id)
        .fetch_optional(pool)
        .await?
        .is_some();
        if !owned {
            return Err(WriteError::Forbidden("你还没有这个装饰，请先购买".into()));
        }
        let current: Option<i64> = sqlx::query(
            "SELECT decoration_id FROM forum_user_equipped WHERE user_id = ? AND slot = ?",
        )
        .bind(forum_user_id)
        .bind(slot)
        .fetch_optional(pool)
        .await?
        .and_then(|r| r.try_get::<i64, _>("decoration_id").ok());
        if current == Some(item_id) {
            sqlx::query("DELETE FROM forum_user_equipped WHERE user_id = ? AND slot = ?")
                .bind(forum_user_id)
                .bind(slot)
                .execute(pool)
                .await?;
        } else {
            sqlx::query(
                "INSERT INTO forum_user_equipped (user_id, slot, decoration_id) VALUES (?, ?, ?)
                 ON CONFLICT(user_id, slot) DO UPDATE SET decoration_id = excluded.decoration_id",
            )
            .bind(forum_user_id)
            .bind(slot)
            .bind(item_id)
            .execute(pool)
            .await?;
        }
        let equipped = equipped_map(pool, &[forum_user_id])
            .await?
            .remove(&forum_user_id)
            .unwrap_or_default();
        let coins: i64 = sqlx::query("SELECT points FROM forum_user_stats WHERE user_id = ?")
            .bind(forum_user_id)
            .fetch_optional(pool)
            .await?
            .and_then(|r| r.try_get::<i64, _>("points").ok())
            .unwrap_or(0);
        Ok(EquipResult { equipped, coins })
    }

    async fn daily_progress(
        &self,
        forum_user_id: i64,
        auth_user_id: Option<&str>,
        today: &str,
    ) -> Result<DailyQuests, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let discussion_count: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_discussions WHERE user_id = ? AND is_deleted = 0",
        )
        .bind(forum_user_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let comment_count: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_posts p
               JOIN forum_discussions d ON d.id = p.discussion_id
              WHERE p.user_id = ? AND p.is_deleted = 0 AND d.is_deleted = 0",
        )
        .bind(forum_user_id)
        .fetch_one(pool)
        .await?
        .try_get("n")
        .unwrap_or(0);
        let like_count: i64 = if let Some(auth_id) = auth_user_id {
            sqlx::query("SELECT COUNT(*) AS n FROM forum_post_votes WHERE auth_user_id = ?")
                .bind(auth_id)
                .fetch_one(pool)
                .await?
                .try_get("n")
                .unwrap_or(0)
        } else {
            0
        };
        let rows = sqlx::query(
            "SELECT quest_key FROM forum_daily_claims WHERE user_id = ? AND claim_date = ?",
        )
        .bind(forum_user_id)
        .bind(today)
        .fetch_all(pool)
        .await?;
        let mut claimed = HashMap::new();
        for r in rows {
            let k: String = r.try_get("quest_key").unwrap_or_default();
            claimed.insert(k, true);
        }
        Ok(DailyQuests {
            checkin: true,
            post: discussion_count,
            reply: comment_count,
            like: like_count,
            checkin_claimed: claimed.contains_key("checkin"),
            post_claimed: claimed.contains_key("post"),
            reply_claimed: claimed.contains_key("reply"),
            like_claimed: claimed.contains_key("like"),
        })
    }

    pub async fn quest_center(
        &self,
        forum_user_id: i64,
        auth_user_id: Option<&str>,
    ) -> Result<QuestCenter, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let today = today_local();
        let daily = self.daily_progress(forum_user_id, auth_user_id, &today).await?;
        let me = self.economy_me(forum_user_id).await?;
        let rows = sqlx::query(
            "SELECT id, quest_type, title, description, requirement, exp_reward, points_reward
               FROM forum_quests
              WHERE active = 1
              ORDER BY id ASC",
        )
        .fetch_all(pool)
        .await?;
        let mut achievements = Vec::with_capacity(rows.len());
        for r in &rows {
            let id: i64 = r.try_get("id").unwrap_or(0);
            let quest_type: String = r.try_get("quest_type").unwrap_or_default();
            let requirement: i64 = r.try_get("requirement").unwrap_or(1).max(1);
            // 成长任务按历史累计统计，不能被「今天」的 period 行清零。
            let progress: i64 = if quest_type == "post" {
                sqlx::query_scalar(
                    "SELECT COUNT(*) FROM forum_posts WHERE user_id = ? AND is_deleted = 0",
                )
                .bind(forum_user_id)
                .fetch_one(pool)
                .await?
            } else if quest_type == "register" {
                1
            } else {
                sqlx::query_scalar(
                    "SELECT COALESCE(MAX(progress), 0) FROM forum_user_quests
                      WHERE user_id = ? AND quest_id = ?",
                )
                .bind(forum_user_id)
                .bind(id)
                .fetch_one(pool)
                .await?
            };
            let claimed: i64 = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM forum_user_quests
                                WHERE user_id = ? AND quest_id = ? AND claimed = 1)",
            )
            .bind(forum_user_id)
            .bind(id)
            .fetch_one(pool)
            .await?;
            achievements.push(AchievementQuest {
                id,
                quest_type,
                title: r.try_get("title").unwrap_or_default(),
                description: r.try_get("description").unwrap_or_default(),
                requirement,
                progress,
                completed: progress >= requirement,
                claimed: claimed != 0,
                exp_reward: r.try_get("exp_reward").unwrap_or(0),
                points_reward: r.try_get("points_reward").unwrap_or(0),
                period: today.clone(),
            });
        }
        Ok(QuestCenter {
            daily,
            achievements,
            stats: me.stats,
            today,
        })
    }

    fn daily_reward(key: &str) -> Option<i64> {
        match key {
            "checkin" => Some(10),
            "post" => Some(20),
            "reply" => Some(5),
            "like" => Some(3),
            _ => None,
        }
    }

    fn daily_complete(key: &str, daily: &DailyQuests) -> bool {
        match key {
            "checkin" => daily.checkin,
            "post" => daily.post >= 1,
            "reply" => daily.reply >= 1,
            "like" => daily.like >= 1,
            _ => false,
        }
    }

    pub async fn claim_daily_quest(
        &self,
        forum_user_id: i64,
        auth_user_id: Option<&str>,
        quest_key: &str,
    ) -> Result<ClaimResult, WriteError> {
        let reward = Self::daily_reward(quest_key)
            .ok_or_else(|| WriteError::BadRequest("无效的任务类型".into()))?;
        let __pool = self.pool().await?;
        let pool = &__pool;
        let today = today_local();
        let daily = self.daily_progress(forum_user_id, auth_user_id, &today).await?;
        if !Self::daily_complete(quest_key, &daily) {
            return Err(WriteError::BadRequest("任务尚未完成".into()));
        }
        let iso = now_iso();
        let mut tx = pool.begin().await?;
        ensure_stats_tx(&mut tx, forum_user_id, &iso).await?;
        let already = sqlx::query(
            "SELECT 1 FROM forum_daily_claims WHERE user_id = ? AND quest_key = ? AND claim_date = ?",
        )
        .bind(forum_user_id)
        .bind(quest_key)
        .bind(&today)
        .fetch_optional(&mut *tx)
        .await?
        .is_some();
        if already {
            let points: i64 =
                sqlx::query("SELECT points FROM forum_user_stats WHERE user_id = ?")
                    .bind(forum_user_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .try_get("points")
                    .unwrap_or(0);
            tx.commit().await?;
            return Ok(ClaimResult {
                claimed: true,
                quest_key: quest_key.to_string(),
                reward: 0,
                already: true,
                points,
            });
        }
        let stats = award_tx(&mut tx, forum_user_id, 0, reward, &iso).await?;
        sqlx::query(
            "INSERT INTO forum_daily_claims (user_id, quest_key, claim_date, claimed_at) VALUES (?, ?, ?, ?)",
        )
        .bind(forum_user_id)
        .bind(quest_key)
        .bind(&today)
        .bind(&iso)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(ClaimResult {
            claimed: true,
            quest_key: quest_key.to_string(),
            reward,
            already: false,
            points: stats.points,
        })
    }

    pub async fn claim_achievement_quest(
        &self,
        forum_user_id: i64,
        quest_id: i64,
    ) -> Result<EconomyStats, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let today = today_local();
        let iso = now_iso();
        let mut tx = pool.begin().await?;
        let quest = sqlx::query(
            "SELECT id, quest_type, requirement, exp_reward, points_reward, active
               FROM forum_quests WHERE id = ?",
        )
        .bind(quest_id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(quest) = quest else {
            return Err(WriteError::NotFound("任务不存在".into()));
        };
        if quest.try_get::<i64, _>("active").unwrap_or(0) == 0 {
            return Err(WriteError::BadRequest("任务未启用".into()));
        }
        let quest_type: String = quest.try_get("quest_type").unwrap_or_default();
        let requirement: i64 = quest.try_get("requirement").unwrap_or(1).max(1);
        let progress: i64 = if quest_type == "post" {
            sqlx::query_scalar(
                "SELECT COUNT(*) FROM forum_posts WHERE user_id = ? AND is_deleted = 0",
            )
            .bind(forum_user_id)
            .fetch_one(&mut *tx)
            .await?
        } else if quest_type == "register" {
            1
        } else {
            sqlx::query_scalar(
                "SELECT COALESCE(MAX(progress), 0) FROM forum_user_quests
                  WHERE user_id = ? AND quest_id = ?",
            )
            .bind(forum_user_id)
            .bind(quest_id)
            .fetch_one(&mut *tx)
            .await?
        };
        if progress < requirement {
            return Err(WriteError::BadRequest("任务尚未完成".into()));
        }
        let already_claimed: i64 = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM forum_user_quests
                            WHERE user_id = ? AND quest_id = ? AND claimed = 1)",
        )
        .bind(forum_user_id)
        .bind(quest_id)
        .fetch_one(&mut *tx)
        .await?;
        if already_claimed != 0 {
            return Err(WriteError::BadRequest("任务奖励已领取".into()));
        }
        let exp: i64 = quest.try_get("exp_reward").unwrap_or(0);
        let points: i64 = quest.try_get("points_reward").unwrap_or(0);
        let stats = award_tx(&mut tx, forum_user_id, exp, points, &iso).await?;
        sqlx::query(
            "INSERT INTO forum_user_quests
             (user_id, quest_id, progress, completed, claimed, period, created_at, updated_at)
             VALUES (?, ?, ?, 1, 1, ?, ?, ?)
             ON CONFLICT(user_id, quest_id, period) DO UPDATE SET
               progress = MAX(progress, excluded.progress),
               completed = 1,
               claimed = 1,
               updated_at = excluded.updated_at",
        )
        .bind(forum_user_id)
        .bind(quest_id)
        .bind(requirement)
        .bind(&today)
        .bind(&iso)
        .bind(&iso)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(stats)
    }

    /* ---------------- 商城商品 / 订单 ---------------- */

    fn product_from_row(r: &sqlx::sqlite::SqliteRow) -> ShopProduct {
        let features_raw: String = r.try_get("features").unwrap_or_default();
        let features: Vec<String> = serde_json::from_str::<Vec<String>>(&features_raw)
            .unwrap_or_default();
        let spec_raw: String = r.try_get("spec").unwrap_or_default();
        let spec: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&spec_raw)
                .unwrap_or_default();
        ShopProduct {
            id: r.try_get("id").unwrap_or(0),
            name: r.try_get("name").unwrap_or_default(),
            cat: r.try_get("cat").unwrap_or_default(),
            description: r.try_get("description").unwrap_or_default(),
            price: r.try_get("price").unwrap_or(0.0),
            fmt: r.try_get("fmt").unwrap_or_default(),
            size: r.try_get("size").unwrap_or_default(),
            lic: r.try_get("lic").unwrap_or_default(),
            author: r.try_get("author").unwrap_or_default(),
            icon: r.try_get("icon").unwrap_or_default(),
            features,
            spec,
            cover: r.try_get("cover").unwrap_or_default(),
            sales: r.try_get("sales").unwrap_or(0),
            sort: r.try_get("sort").unwrap_or(0),
            active: r.try_get::<i64, _>("active").unwrap_or(1) != 0,
            aspect: {
                let a: String = r.try_get("aspect").unwrap_or_default();
                if a.is_empty() { "4:5".to_string() } else { a }
            },
            stock: r.try_get("stock").unwrap_or(-1),
            per_limit: r.try_get("per_limit").unwrap_or(0),
            rating_count: r.try_get("rating_count").unwrap_or(0),
            rating_avg: {
                let a: f64 = r.try_get("rating_avg").unwrap_or(0.0);
                (a * 100.0).round() / 100.0
            },
        }
    }

    pub async fn shop_products(
        &self,
        cat: Option<&str>,
        q: Option<&str>,
    ) -> Result<Vec<ShopProduct>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut sql = String::from(
            "SELECT p.id, p.name, p.cat, p.description, p.price, p.fmt, p.size, p.lic, p.author, p.icon,
                    p.features, p.spec, p.cover, p.sales, p.sort, p.active, p.aspect, p.stock, p.per_limit,
                    (SELECT COUNT(*) FROM forum_shop_reviews r WHERE r.product_id = p.id) AS rating_count,
                    (SELECT COALESCE(AVG(r.rating), 0) FROM forum_shop_reviews r WHERE r.product_id = p.id) AS rating_avg
               FROM forum_shop_products p WHERE p.active = 1",
        );
        let cat = cat.map(str::trim).unwrap_or("");
        let q = q.map(str::trim).unwrap_or("");
        let has_cat = !cat.is_empty() && cat != "all";
        let has_q = !q.is_empty();
        if has_cat {
            sql.push_str(" AND p.cat = ?");
        }
        if has_q {
            sql.push_str(" AND (p.name LIKE ? OR p.author LIKE ?)");
        }
        sql.push_str(" ORDER BY p.sort ASC, p.id ASC");
        let mut query = sqlx::query(&sql);
        if has_cat {
            query = query.bind(cat);
        }
        if has_q {
            let like = format!("%{q}%");
            query = query.bind(like.clone()).bind(like);
        }
        let rows = query.fetch_all(pool).await?;
        Ok(rows.iter().map(Self::product_from_row).collect())
    }

    async fn order_items(
        &self,
        order_id: i64,
        include_file_link: bool,
    ) -> Result<Vec<ShopOrderItem>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = if include_file_link {
            sqlx::query(
                "SELECT i.product_id, i.name_snapshot, i.price_snapshot, i.qty,
                        COALESCE((SELECT file_link FROM forum_shop_products p WHERE p.id = i.product_id), '') AS file_link,
                        EXISTS(SELECT 1 FROM forum_shop_reviews r WHERE r.order_id = i.order_id AND r.product_id = i.product_id) AS reviewed
                   FROM forum_shop_order_items i WHERE i.order_id = ? ORDER BY i.id ASC",
            )
            .bind(order_id)
            .fetch_all(pool)
            .await?
        } else {
            sqlx::query(
                "SELECT i.product_id, i.name_snapshot, i.price_snapshot, i.qty,
                        EXISTS(SELECT 1 FROM forum_shop_reviews r WHERE r.order_id = i.order_id AND r.product_id = i.product_id) AS reviewed
                   FROM forum_shop_order_items i WHERE i.order_id = ? ORDER BY i.id ASC",
            )
            .bind(order_id)
            .fetch_all(pool)
            .await?
        };
        Ok(rows
            .iter()
            .map(|r| ShopOrderItem {
                product_id: r.try_get("product_id").unwrap_or(0),
                name_snapshot: r.try_get("name_snapshot").unwrap_or_default(),
                price_snapshot: r.try_get("price_snapshot").unwrap_or(0.0),
                qty: r.try_get("qty").unwrap_or(1),
                file_link: if include_file_link {
                    Some(r.try_get("file_link").unwrap_or_default())
                } else {
                    None
                },
                reviewed: r.try_get::<i64, _>("reviewed").unwrap_or(0) != 0,
            })
            .collect())
    }

    fn order_from_row(r: &sqlx::sqlite::SqliteRow, buyer: String) -> ShopOrder {
        ShopOrder {
            id: r.try_get("id").unwrap_or(0),
            order_no: r.try_get("order_no").unwrap_or_default(),
            user_id: r.try_get::<Option<i64>, _>("user_id").ok().flatten(),
            total: r.try_get("total").unwrap_or(0.0),
            status: r.try_get("status").unwrap_or_default(),
            pay_channel: r.try_get("pay_channel").unwrap_or_default(),
            paid_at: r.try_get("paid_at").unwrap_or_default(),
            shipped_at: r.try_get("shipped_at").unwrap_or_default(),
            ship_note: r.try_get("ship_note").unwrap_or_default(),
            contact: r.try_get("contact").unwrap_or_default(),
            buyer_note: r.try_get("buyer_note").unwrap_or_default(),
            created_at: r.try_get("created_at").unwrap_or_default(),
            updated_at: r.try_get("updated_at").unwrap_or_default(),
            buyer,
            items: Vec::new(),
        }
    }

    fn make_order_no() -> String {
        let n: u32 = rand::random::<u32>() & 0x00ff_ffff;
        format!("MH{}{:06X}", chrono::Local::now().format("%y%m%d"), n)
    }

    pub async fn create_shop_order(
        &self,
        user_id: Option<i64>,
        items: &[(i64, i64)],
        pay_channel: &str,
        contact: &str,
        buyer_note: &str,
    ) -> Result<ShopOrder, WriteError> {
        if items.is_empty() {
            return Err(WriteError::BadRequest("购物车为空".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let pay_channel = if pay_channel == "wechat" { "wechat" } else { "alipay" };
        let contact = contact.trim().chars().take(128).collect::<String>();
        let buyer_note = buyer_note.trim().chars().take(500).collect::<String>();
        let mut lines: Vec<(i64, String, f64, i64)> = Vec::new();
        let mut total = 0.0f64;
        let mut seen: HashMap<i64, i64> = HashMap::new();
        for (id, qty) in items {
            if *id <= 0 {
                continue;
            }
            let qty = (*qty).max(1).min(99);
            let entry = seen.entry(*id).or_insert(0);
            *entry = (*entry + qty).min(99);
        }
        for (id, qty) in seen {
            let p = sqlx::query(
                "SELECT id, name, price, stock, per_limit FROM forum_shop_products WHERE id = ? AND active = 1",
            )
            .bind(id)
            .fetch_optional(pool)
            .await?;
            let Some(p) = p else {
                return Err(WriteError::NotFound(format!("商品 {id} 不存在或已下架")));
            };
            let name: String = p.try_get("name").unwrap_or_default();
            let price: f64 = p.try_get("price").unwrap_or(0.0);
            let stock: i64 = p.try_get("stock").unwrap_or(-1);
            let limit: i64 = p.try_get("per_limit").unwrap_or(0);
            if stock >= 0 && qty > stock {
                return Err(WriteError::BadRequest(format!(
                    "「{name}」库存仅剩 {stock} 件"
                )));
            }
            if limit > 0 && qty > limit {
                return Err(WriteError::BadRequest(format!(
                    "「{name}」每人每单限购 {limit} 件"
                )));
            }
            lines.push((id, name, price, qty));
            total += price * qty as f64;
        }
        if lines.is_empty() {
            return Err(WriteError::BadRequest("没有有效商品".into()));
        }
        total = (total * 100.0).round() / 100.0;
        let iso = now_iso();
        let mut tx = pool.begin().await?;
        let mut order_no = Self::make_order_no();
        for _ in 0..8 {
            let exists =
                sqlx::query("SELECT 1 FROM forum_shop_orders WHERE order_no = ?")
                    .bind(&order_no)
                    .fetch_optional(&mut *tx)
                    .await?
                    .is_some();
            if !exists {
                break;
            }
            order_no = Self::make_order_no();
        }
        let res = sqlx::query(
            "INSERT INTO forum_shop_orders
             (order_no, user_id, total, status, pay_channel, buyer_note, contact, created_at, updated_at)
             VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)",
        )
        .bind(&order_no)
        .bind(user_id)
        .bind(total)
        .bind(pay_channel)
        .bind(&buyer_note)
        .bind(&contact)
        .bind(&iso)
        .bind(&iso)
        .execute(&mut *tx)
        .await?;
        let order_id = res.last_insert_rowid();
        for (product_id, name, price, qty) in &lines {
            sqlx::query(
                "INSERT INTO forum_shop_order_items
                 (order_id, product_id, name_snapshot, price_snapshot, qty)
                 VALUES (?, ?, ?, ?, ?)",
            )
            .bind(order_id)
            .bind(*product_id)
            .bind(name)
            .bind(*price)
            .bind(*qty)
            .execute(&mut *tx)
            .await?;
            sqlx::query("UPDATE forum_shop_products SET sales = sales + ? WHERE id = ?")
                .bind(*qty)
                .bind(*product_id)
                .execute(&mut *tx)
                .await?;
            sqlx::query(
                "UPDATE forum_shop_products SET stock = stock - ? WHERE id = ? AND stock >= 0",
            )
            .bind(*qty)
            .bind(*product_id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        let mut order = ShopOrder {
            id: order_id,
            order_no,
            user_id,
            total,
            status: "pending".to_string(),
            pay_channel: pay_channel.to_string(),
            paid_at: String::new(),
            shipped_at: String::new(),
            ship_note: String::new(),
            contact,
            buyer_note,
            created_at: iso.clone(),
            updated_at: iso,
            buyer: String::new(),
            items: Vec::new(),
        };
        order.items = lines
            .into_iter()
            .map(|(product_id, name_snapshot, price_snapshot, qty)| ShopOrderItem {
                product_id,
                name_snapshot,
                price_snapshot,
                qty,
                file_link: None,
                reviewed: false,
            })
            .collect();
        Ok(order)
    }

    pub async fn my_shop_orders(&self, forum_user_id: i64) -> Result<Vec<ShopOrder>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT o.*, COALESCE(u.display_name, u.username, '') AS buyer
               FROM forum_shop_orders o
               LEFT JOIN forum_users u ON u.id = o.user_id
              WHERE o.user_id = ?
              ORDER BY o.id DESC LIMIT 100",
        )
        .bind(forum_user_id)
        .fetch_all(pool)
        .await?;
        let mut out = Vec::new();
        for r in &rows {
            let mut o = Self::order_from_row(r, r.try_get("buyer").unwrap_or_default());
            o.items = self.order_items(o.id, false).await?;
            out.push(o);
        }
        Ok(out)
    }

    pub async fn admin_shop_orders(
        &self,
        status: Option<&str>,
    ) -> Result<Vec<ShopOrder>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let status = status.map(str::trim).unwrap_or("");
        let sql = if status.is_empty() {
            "SELECT o.*, COALESCE(u.display_name, u.username, '游客') AS buyer
               FROM forum_shop_orders o
               LEFT JOIN forum_users u ON u.id = o.user_id
              ORDER BY o.id DESC LIMIT 200"
        } else {
            "SELECT o.*, COALESCE(u.display_name, u.username, '游客') AS buyer
               FROM forum_shop_orders o
               LEFT JOIN forum_users u ON u.id = o.user_id
              WHERE o.status = ? ORDER BY o.id DESC LIMIT 200"
        };
        let mut q = sqlx::query(sql);
        if !status.is_empty() {
            q = q.bind(status);
        }
        let rows = q.fetch_all(pool).await?;
        let mut out = Vec::new();
        for r in &rows {
            let mut o = Self::order_from_row(r, r.try_get("buyer").unwrap_or_default());
            o.items = self.order_items(o.id, true).await?;
            out.push(o);
        }
        Ok(out)
    }

    pub async fn order_by_no(&self, order_no: &str) -> Result<ShopOrder, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT o.*, COALESCE(u.display_name, u.username, '游客') AS buyer
               FROM forum_shop_orders o
               LEFT JOIN forum_users u ON u.id = o.user_id
              WHERE o.order_no = ?",
        )
        .bind(order_no)
        .fetch_optional(pool)
        .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("订单不存在".into()));
        };
        let mut o = Self::order_from_row(&row, row.try_get("buyer").unwrap_or_default());
        o.items = self.order_items(o.id, false).await?;
        Ok(o)
    }

    pub async fn mark_shop_order_paid(
        &self,
        order_no: &str,
        actor_forum_id: Option<i64>,
        can_moderate: bool,
    ) -> Result<ShopOrder, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query("SELECT id, user_id, status FROM forum_shop_orders WHERE order_no = ?")
            .bind(order_no)
            .fetch_optional(pool)
            .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("订单不存在".into()));
        };
        let owner: Option<i64> = row.try_get("user_id").ok().flatten();
        let status: String = row.try_get("status").unwrap_or_default();
        if !can_moderate {
            match owner {
                Some(uid) if uid > 0 && actor_forum_id == Some(uid) => {}
                Some(uid) if uid > 0 => {
                    return Err(WriteError::Forbidden("只能操作自己的订单".into()));
                }
                _ => {
                    // 历史游客订单没有归属人：只允许管理员在后台确认，避免仅凭订单号就能查看/修改。
                    return Err(WriteError::Forbidden(
                        "游客订单请联系管理员确认付款".into(),
                    ));
                }
            }
        }
        if status != "pending" {
            return Err(WriteError::BadRequest("订单状态不可重复确认".into()));
        }
        let iso = now_iso();
        sqlx::query(
            "UPDATE forum_shop_orders SET status = 'paid', paid_at = ?, updated_at = ? WHERE order_no = ?",
        )
        .bind(&iso)
        .bind(&iso)
        .bind(order_no)
        .execute(pool)
        .await?;
        self.order_by_no(order_no).await
    }

    pub async fn ship_shop_order(
        &self,
        actor_forum_id: i64,
        order_no: &str,
        ship_note: &str,
    ) -> Result<ShopOrder, WriteError> {
        let note = ship_note.trim();
        if note.is_empty() {
            return Err(WriteError::BadRequest(
                "请填写发货内容（网盘链接/提取码）".into(),
            ));
        }
        let note: String = note.chars().take(2000).collect();
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query("SELECT id, user_id FROM forum_shop_orders WHERE order_no = ?")
            .bind(order_no)
            .fetch_optional(pool)
            .await?;
        let Some(row) = row else {
            return Err(WriteError::NotFound("订单不存在".into()));
        };
        let user_id: Option<i64> = row.try_get("user_id").ok().flatten();
        let iso = now_iso();
        sqlx::query(
            "UPDATE forum_shop_orders
                SET status = 'shipped', ship_note = ?, shipped_at = ?, updated_at = ?
              WHERE order_no = ?",
        )
        .bind(&note)
        .bind(&iso)
        .bind(&iso)
        .bind(order_no)
        .execute(pool)
        .await?;
        if let Some(uid) = user_id {
            if uid > 0 {
                let short_note: String = note.chars().take(240).collect();
                let msg = format!("订单 {order_no} 已发货：{short_note}");
                let ts = chrono::Utc::now().timestamp();
                let _ = sqlx::query(
                    "INSERT INTO forum_notifications
                     (user_id, actor_user_id, kind, discussion_id, post_id, message, is_read, created_at, created_at_ts)
                     VALUES (?, ?, 'shop_shipped', NULL, NULL, ?, 0, ?, ?)",
                )
                .bind(uid)
                .bind(actor_forum_id)
                .bind(&msg)
                .bind(&iso)
                .bind(ts)
                .execute(pool)
                .await;
            }
        }
        self.order_by_no(order_no).await
    }

    /* ---------------- 投币 / 流水 ---------------- */

    pub async fn tip_discussion(
        &self,
        from_user_id: i64,
        discussion_id: i64,
        amount: i64,
    ) -> Result<TipResult, WriteError> {
        if !matches!(amount, 1 | 3 | 5) {
            return Err(WriteError::BadRequest("投币面额只能是 1 / 3 / 5".into()));
        }
        if discussion_id <= 0 {
            return Err(WriteError::BadRequest("bad_discussion".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let disc = sqlx::query(
            "SELECT id, user_id, is_deleted FROM forum_discussions WHERE id = ?",
        )
        .bind(discussion_id)
        .fetch_optional(pool)
        .await?;
        let Some(disc) = disc else {
            return Err(WriteError::NotFound("这条帖子不存在了".into()));
        };
        if disc.try_get::<i64, _>("is_deleted").unwrap_or(0) != 0 {
            return Err(WriteError::NotFound("这条帖子不存在了".into()));
        }
        let to_user_id: i64 = disc.try_get("user_id").unwrap_or(0);
        if to_user_id <= 0 {
            return Err(WriteError::BadRequest("这条帖子没有作者，投不了币".into()));
        }
        if to_user_id == from_user_id {
            return Err(WriteError::BadRequest("不能给自己的帖子投币啦 ♡".into()));
        }
        let today = today_local();
        let iso = now_iso();
        let mut tx = pool.begin().await?;
        ensure_stats_tx(&mut tx, from_user_id, &iso).await?;
        ensure_stats_tx(&mut tx, to_user_id, &iso).await?;
        let cnt: i64 = sqlx::query(
            "SELECT COUNT(*) AS n FROM forum_shop_tips
              WHERE user_id = ? AND discussion_id = ? AND substr(created_at, 1, 10) = ?",
        )
        .bind(from_user_id)
        .bind(discussion_id)
        .bind(&today)
        .fetch_one(&mut *tx)
        .await?
        .try_get("n")
        .unwrap_or(0);
        if cnt >= 3 {
            return Err(WriteError::BadRequest(
                "这条帖子今天已经投过 3 次啦，明天再来 ♡".into(),
            ));
        }
        let my_points: i64 =
            sqlx::query("SELECT points FROM forum_user_stats WHERE user_id = ?")
                .bind(from_user_id)
                .fetch_one(&mut *tx)
                .await?
                .try_get("points")
                .unwrap_or(0);
        if my_points < amount {
            return Err(WriteError::BadRequest(format!(
                "猫猫币不够啦（现有 {my_points} 枚）"
            )));
        }
        let left = my_points - amount;
        sqlx::query(
            "UPDATE forum_user_stats SET points = ?, updated_at = ? WHERE user_id = ?",
        )
        .bind(left)
        .bind(&iso)
        .bind(from_user_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE forum_users SET catcoins = ? WHERE id = ?")
            .bind(left)
            .bind(from_user_id)
            .execute(&mut *tx)
            .await?;
        let to_stats = award_tx(&mut tx, to_user_id, amount * 3, amount, &iso).await?;
        sqlx::query(
            "INSERT INTO forum_shop_tips (user_id, discussion_id, to_user_id, amount, created_at)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(from_user_id)
        .bind(discussion_id)
        .bind(to_user_id)
        .bind(amount)
        .bind(&iso)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO forum_shop_coin_ledger (user_id, discussion_id, type, amount, note, created_at)
             VALUES (?, ?, 'expense', ?, '投币', ?)",
        )
        .bind(from_user_id)
        .bind(discussion_id)
        .bind(amount)
        .bind(&iso)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO forum_shop_coin_ledger (user_id, discussion_id, type, amount, note, created_at)
             VALUES (?, ?, 'income', ?, '收到投币', ?)",
        )
        .bind(to_user_id)
        .bind(discussion_id)
        .bind(amount)
        .bind(&iso)
        .execute(&mut *tx)
        .await?;
        let total: i64 = sqlx::query(
            "SELECT COALESCE(SUM(amount), 0) AS total FROM forum_shop_tips WHERE discussion_id = ?",
        )
        .bind(discussion_id)
        .fetch_one(&mut *tx)
        .await?
        .try_get("total")
        .unwrap_or(0);
        tx.commit().await?;
        Ok(TipResult {
            amount,
            left,
            total,
            to_points: to_stats.points,
        })
    }

    pub async fn tip_totals(
        &self,
        ids: &[i64],
        viewer_forum_id: Option<i64>,
        today: &str,
    ) -> Result<(HashMap<String, i64>, HashMap<String, i64>), WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut data: HashMap<String, i64> = HashMap::new();
        let mut mine: HashMap<String, i64> = HashMap::new();
        let ids: Vec<i64> = ids.iter().copied().filter(|id| *id > 0).take(120).collect();
        if ids.is_empty() {
            return Ok((data, mine));
        }
        let ph = vec!["?"; ids.len()].join(",");
        let sql = format!(
            "SELECT discussion_id, SUM(amount) AS total FROM forum_shop_tips
              WHERE discussion_id IN ({ph}) GROUP BY discussion_id"
        );
        let mut q = sqlx::query(&sql);
        for id in &ids {
            q = q.bind(*id);
        }
        for r in q.fetch_all(pool).await? {
            let did: i64 = r.try_get("discussion_id").unwrap_or(0);
            let total: i64 = r.try_get("total").unwrap_or(0);
            data.insert(did.to_string(), total);
        }
        if let Some(uid) = viewer_forum_id {
            let sql = format!(
                "SELECT discussion_id, COUNT(*) AS cnt FROM forum_shop_tips
                  WHERE user_id = ? AND discussion_id IN ({ph}) AND substr(created_at, 1, 10) = ?
                  GROUP BY discussion_id"
            );
            let mut q = sqlx::query(&sql).bind(uid);
            for id in &ids {
                q = q.bind(*id);
            }
            for r in q.bind(today).fetch_all(pool).await? {
                let did: i64 = r.try_get("discussion_id").unwrap_or(0);
                let cnt: i64 = r.try_get("cnt").unwrap_or(0);
                mine.insert(did.to_string(), cnt);
            }
        }
        Ok((data, mine))
    }

    pub async fn coin_ledger(
        &self,
        forum_user_id: i64,
        limit: i64,
    ) -> Result<Vec<LedgerEntry>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT l.id, l.type, l.amount, l.note, l.discussion_id, l.created_at,
                    COALESCE(d.title, '') AS discussion_title
               FROM forum_shop_coin_ledger l
               LEFT JOIN forum_discussions d ON d.id = l.discussion_id
              WHERE l.user_id = ?
              ORDER BY l.id DESC LIMIT ?",
        )
        .bind(forum_user_id)
        .bind(limit.clamp(1, 200))
        .fetch_all(pool)
        .await?;
        Ok(rows
            .iter()
            .map(|r| LedgerEntry {
                id: r.try_get("id").unwrap_or(0),
                type_: r.try_get("type").unwrap_or_default(),
                amount: r.try_get("amount").unwrap_or(0),
                note: r.try_get("note").unwrap_or_default(),
                discussion_id: r.try_get::<Option<i64>, _>("discussion_id").ok().flatten(),
                discussion_title: r.try_get("discussion_title").unwrap_or_default(),
                created_at: r.try_get("created_at").unwrap_or_default(),
            })
            .collect())
    }

    pub async fn shop_settings(&self) -> Result<HashMap<String, String>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query("SELECT key, value FROM forum_shop_settings")
            .fetch_all(pool)
            .await?;
        let mut out = HashMap::new();
        for r in rows {
            let k: String = r.try_get("key").unwrap_or_default();
            let v: String = r.try_get("value").unwrap_or_default();
            out.insert(k, v);
        }
        Ok(out)
    }

    pub async fn forum_settings(&self) -> Result<HashMap<String, String>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query("SELECT key, value FROM forum_settings")
            .fetch_all(pool)
            .await?;
        let mut out = HashMap::new();
        for r in rows {
            let k: String = r.try_get("key").unwrap_or_default();
            let v: String = r.try_get("value").unwrap_or_default();
            out.insert(k, v);
        }
        Ok(out)
    }

    pub async fn save_forum_settings(
        &self,
        updates: &[(String, String)],
    ) -> Result<HashMap<String, String>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        for (key, value) in updates {
            sqlx::query("INSERT OR REPLACE INTO forum_settings (key, value) VALUES (?, ?)")
                .bind(key)
                .bind(value)
                .execute(pool)
                .await?;
        }
        self.forum_settings().await
    }
}

/* ---------------- 离线经济数据导入 ---------------- */

#[derive(Debug, Clone, Default, Serialize)]
pub struct EconomyImportSummary {
    pub stats: usize,
    pub quests: usize,
    pub user_quests: usize,
    pub daily_claims: usize,
    pub decorations: usize,
    pub user_decorations: usize,
    pub user_equipped: usize,
    pub tag_dress: usize,
    pub products: usize,
    pub orders: usize,
    pub order_items: usize,
    pub tips: usize,
    pub coin_ledger: usize,
    pub settings: usize,
    pub synced_users: usize,
}

fn jv<'a>(v: &'a serde_json::Value, key: &str) -> &'a serde_json::Value {
    static NULL: serde_json::Value = serde_json::Value::Null;
    v.get(key).unwrap_or(&NULL)
}

fn j_str(v: &serde_json::Value, key: &str) -> String {
    match jv(v, key) {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Bool(b) => if *b { "1".into() } else { "0".into() },
        _ => String::new(),
    }
}

fn j_i64(v: &serde_json::Value, key: &str) -> i64 {
    match jv(v, key) {
        serde_json::Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).unwrap_or(0),
        serde_json::Value::String(s) => s.trim().parse().unwrap_or(0),
        _ => 0,
    }
}

fn j_f64(v: &serde_json::Value, key: &str) -> f64 {
    match jv(v, key) {
        serde_json::Value::Number(n) => n.as_f64().unwrap_or(0.0),
        serde_json::Value::String(s) => s.trim().parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn j_opt_i64(v: &serde_json::Value, key: &str) -> Option<i64> {
    match jv(v, key) {
        serde_json::Value::Null => None,
        serde_json::Value::Number(n) => n.as_i64(),
        serde_json::Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

fn j_text(v: &serde_json::Value, key: &str) -> String {
    match jv(v, key) {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn j_arr<'a>(root: &'a serde_json::Value, key: &str) -> &'a [serde_json::Value] {
    root.get(key)
        .and_then(|v| v.as_array())
        .map(|v| v.as_slice())
        .unwrap_or(&[])
}

/// 从 `scripts/export-flarum-economy.php` 生成的 JSON 导入完整经济与商城数据。
/// 该导入是整库替换（迁移前使用）；导入后会把 stats 同步到 forum_users 的
/// exp / level / catcoins 字段，供现有帖子和用户卡展示。
pub async fn import_economy_json(
    store: &ForumStore,
    raw: &str,
) -> Result<EconomyImportSummary, crate::Error> {
    let root: serde_json::Value = serde_json::from_str(raw)
        .map_err(|e| crate::Error::Config(format!("经济数据 JSON 解析失败: {e}")))?;
    let pool = store.pool().await?;
    let mut tx = pool.begin().await?;
    let mut summary = EconomyImportSummary::default();

    for table in [
        "forum_shop_history",
        "forum_shop_coin_ledger",
        "forum_shop_tips",
        "forum_shop_order_items",
        "forum_shop_orders",
        "forum_shop_products",
        "forum_tag_dress",
        "forum_user_equipped",
        "forum_user_decorations",
        "forum_decorations",
        "forum_daily_claims",
        "forum_user_quests",
        "forum_quests",
        "forum_user_stats",
        "forum_shop_settings",
    ] {
        sqlx::query(&format!("DELETE FROM {table}"))
            .execute(&mut *tx)
            .await?;
    }

    for r in j_arr(&root, "quests") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_quests
             (id, quest_type, title, description, requirement, exp_reward, points_reward, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(j_i64(r, "id"))
        .bind(j_str(r, "type"))
        .bind(j_str(r, "title"))
        .bind(j_str(r, "description"))
        .bind(j_str(r, "requirement").trim().parse::<i64>().unwrap_or(1))
        .bind(j_i64(r, "exp_reward"))
        .bind(j_i64(r, "points_reward"))
        .bind(if j_i64(r, "active") == 0 { 0 } else { 1 })
        .bind(norm_ts(r.get("created_at")))
        .bind(norm_ts(r.get("updated_at")))
        .execute(&mut *tx)
        .await?;
        summary.quests += 1;
    }

    for r in j_arr(&root, "stats") {
        let uid = j_i64(r, "user_id");
        if uid <= 0 {
            continue;
        }
        sqlx::query(
            "INSERT OR REPLACE INTO forum_user_stats (user_id, exp, level, points, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(uid)
        .bind(j_i64(r, "exp"))
        .bind(j_i64(r, "level").max(1))
        .bind(j_i64(r, "points"))
        .bind(norm_ts(r.get("created_at")))
        .bind(norm_ts(r.get("updated_at")))
        .execute(&mut *tx)
        .await?;
        summary.stats += 1;
    }

    for r in j_arr(&root, "user_quests") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_user_quests
             (id, user_id, quest_id, progress, completed, claimed, period, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_i64(r, "user_id"))
        .bind(j_i64(r, "quest_info_id").max(if jv(r, "quest_id").is_null() { 0 } else { j_i64(r, "quest_id") }))
        .bind(j_str(r, "progress").trim().parse::<i64>().unwrap_or(0))
        .bind(if j_i64(r, "completed") == 0 { 0 } else { 1 })
        .bind(if j_i64(r, "claimed") == 0 { 0 } else { 1 })
        .bind(j_str(r, "period"))
        .bind(norm_ts(r.get("created_at")))
        .bind(norm_ts(r.get("updated_at")))
        .execute(&mut *tx)
        .await?;
        summary.user_quests += 1;
    }

    for r in j_arr(&root, "daily_claims") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_daily_claims
             (id, user_id, quest_key, claim_date, claimed_at)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_i64(r, "user_id"))
        .bind(j_str(r, "quest_key"))
        .bind(j_str(r, "claim_date"))
        .bind(norm_ts(r.get("claimed_at")))
        .execute(&mut *tx)
        .await?;
        summary.daily_claims += 1;
    }

    for r in j_arr(&root, "decorations") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_decorations
             (id, name, description, type, cost, asset, rarity, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(j_i64(r, "id"))
        .bind(j_str(r, "name"))
        .bind(j_str(r, "description"))
        .bind(j_str(r, "type"))
        .bind(j_i64(r, "cost"))
        .bind(j_str(r, "asset"))
        .bind({
            let x = j_str(r, "rarity");
            if x.is_empty() { "common".to_string() } else { x }
        })
        .bind(norm_ts(r.get("created_at")))
        .bind(norm_ts(r.get("updated_at")))
        .execute(&mut *tx)
        .await?;
        summary.decorations += 1;
    }

    for r in j_arr(&root, "user_decorations") {
        sqlx::query(
            "INSERT OR IGNORE INTO forum_user_decorations (id, user_id, decoration_id, acquired_at)
             VALUES (?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_i64(r, "user_id"))
        .bind(j_i64(r, "decoration_id"))
        .bind(norm_ts(r.get("acquired_at")))
        .execute(&mut *tx)
        .await?;
        summary.user_decorations += 1;
    }

    for r in j_arr(&root, "user_equipped") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_user_equipped (id, user_id, slot, decoration_id)
             VALUES (?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_i64(r, "user_id"))
        .bind(j_str(r, "slot"))
        .bind(j_i64(r, "decoration_id"))
        .execute(&mut *tx)
        .await?;
        summary.user_equipped += 1;
    }

    for r in j_arr(&root, "tag_dress") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_tag_dress (id, tag_id, decoration_id) VALUES (?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_i64(r, "tag_id"))
        .bind(j_i64(r, "decoration_id"))
        .execute(&mut *tx)
        .await?;
        summary.tag_dress += 1;
    }

    for r in j_arr(&root, "products") {
        let features_raw = j_text(r, "features");
        let spec_raw = j_text(r, "spec");
        sqlx::query(
            "INSERT OR REPLACE INTO forum_shop_products
             (id, name, cat, description, price, fmt, size, lic, author, icon,
              features, file_link, cover, sales, sort, active, created_at, updated_at,
              spec, aspect, stock, per_limit)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(j_i64(r, "id"))
        .bind(j_str(r, "name"))
        .bind(j_str(r, "cat"))
        .bind(j_str(r, "description"))
        .bind(j_f64(r, "price"))
        .bind(j_str(r, "fmt"))
        .bind(j_str(r, "size"))
        .bind(j_str(r, "lic"))
        .bind(j_str(r, "author"))
        .bind(j_str(r, "icon"))
        .bind(if features_raw.trim().is_empty() { "[]".to_string() } else { features_raw })
        .bind(j_str(r, "file_link"))
        .bind(j_str(r, "cover"))
        .bind(j_i64(r, "sales"))
        .bind(j_i64(r, "sort"))
        .bind(if j_i64(r, "active") == 0 { 0 } else { 1 })
        .bind(norm_ts(r.get("created_at")))
        .bind(norm_ts(r.get("updated_at")))
        .bind(if spec_raw.trim().is_empty() { "{}".to_string() } else { spec_raw })
        .bind({
            let a = j_str(r, "aspect");
            if a.is_empty() { "4:5".to_string() } else { a }
        })
        .bind(if jv(r, "stock").is_null() { -1 } else { j_i64(r, "stock") })
        .bind(j_i64(r, "per_limit"))
        .execute(&mut *tx)
        .await?;
        summary.products += 1;
    }

    for r in j_arr(&root, "orders") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_shop_orders
             (id, order_no, user_id, total, status, pay_channel, pay_mode, alipay_trade_no,
              buyer_note, contact, paid_at, shipped_at, ship_note, auto_shipped, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_str(r, "order_no"))
        .bind(j_opt_i64(r, "user_id"))
        .bind(j_f64(r, "total"))
        .bind({
            let s = j_str(r, "status");
            if s.is_empty() { "pending".to_string() } else { s }
        })
        .bind({
            let s = j_str(r, "pay_channel");
            if s.is_empty() { "alipay".to_string() } else { s }
        })
        .bind(j_str(r, "pay_mode"))
        .bind(j_str(r, "alipay_trade_no"))
        .bind(j_str(r, "buyer_note"))
        .bind(j_str(r, "contact"))
        .bind(norm_ts(r.get("paid_at")))
        .bind(norm_ts(r.get("shipped_at")))
        .bind(j_str(r, "ship_note"))
        .bind(j_i64(r, "auto_shipped"))
        .bind(norm_ts(r.get("created_at")))
        .bind(norm_ts(r.get("updated_at")))
        .execute(&mut *tx)
        .await?;
        summary.orders += 1;
    }

    for r in j_arr(&root, "order_items") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_shop_order_items
             (id, order_id, product_id, name_snapshot, price_snapshot, qty)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_i64(r, "order_id"))
        .bind(j_i64(r, "product_id"))
        .bind(j_str(r, "name_snapshot"))
        .bind(j_f64(r, "price_snapshot"))
        .bind(j_i64(r, "qty").max(1))
        .execute(&mut *tx)
        .await?;
        summary.order_items += 1;
    }

    for r in j_arr(&root, "tips") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_shop_tips
             (id, user_id, discussion_id, to_user_id, amount, created_at)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_i64(r, "user_id"))
        .bind(j_i64(r, "discussion_id"))
        .bind(j_i64(r, "to_user_id"))
        .bind(j_i64(r, "amount"))
        .bind(norm_ts(r.get("created_at")))
        .execute(&mut *tx)
        .await?;
        summary.tips += 1;
    }

    for r in j_arr(&root, "coin_ledger") {
        sqlx::query(
            "INSERT OR REPLACE INTO forum_shop_coin_ledger
             (id, user_id, discussion_id, type, amount, note, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(j_opt_i64(r, "id"))
        .bind(j_i64(r, "user_id"))
        .bind(j_opt_i64(r, "discussion_id"))
        .bind(j_str(r, "type"))
        .bind(j_i64(r, "amount"))
        .bind(j_str(r, "note"))
        .bind(norm_ts(r.get("created_at")))
        .execute(&mut *tx)
        .await?;
        summary.coin_ledger += 1;
    }

    if let Some(settings) = root.get("settings").and_then(|v| v.as_object()) {
        for (k, v) in settings {
            let val = match v {
                serde_json::Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            sqlx::query("INSERT OR REPLACE INTO forum_shop_settings (key, value) VALUES (?, ?)")
                .bind(k)
                .bind(val)
                .execute(&mut *tx)
                .await?;
            summary.settings += 1;
        }
    }

    // 把 stats 同步到 forum_users 的展示列；仅更新存在的论坛身份。
    let synced = sqlx::query(
        "UPDATE forum_users SET
           exp = (SELECT exp FROM forum_user_stats s WHERE s.user_id = forum_users.id),
           level = (SELECT level FROM forum_user_stats s WHERE s.user_id = forum_users.id),
           catcoins = (SELECT points FROM forum_user_stats s WHERE s.user_id = forum_users.id)
         WHERE EXISTS (SELECT 1 FROM forum_user_stats s WHERE s.user_id = forum_users.id)",
    )
    .execute(&mut *tx)
    .await?;
    summary.synced_users = synced.rows_affected() as usize;

    tx.commit().await?;
    Ok(summary)
}

/* ---------------- 管理后台：任务 / 装扮 / 商品 / 设置 ---------------- */

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AdminQuest {
    pub id: i64,
    pub quest_type: String,
    pub title: String,
    pub description: String,
    pub requirement: i64,
    pub exp_reward: i64,
    pub points_reward: i64,
    pub active: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct QuestInput {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub quest_type: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub requirement: i64,
    #[serde(default)]
    pub exp_reward: i64,
    #[serde(default)]
    pub points_reward: i64,
    #[serde(default = "default_true")]
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DecorationInput {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub cost: i64,
    #[serde(default)]
    pub asset: String,
    #[serde(default)]
    pub rarity: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AdminProduct {
    #[serde(flatten)]
    pub product: ShopProduct,
    #[serde(default)]
    pub file_link: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ShopProductInput {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub cat: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub price: f64,
    #[serde(default)]
    pub fmt: String,
    #[serde(default)]
    pub size: String,
    #[serde(default)]
    pub lic: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub features: Vec<String>,
    #[serde(default)]
    pub file_link: String,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub sort: i64,
    #[serde(default = "default_true")]
    pub active: bool,
    #[serde(default)]
    pub spec: serde_json::Value,
    #[serde(default)]
    pub aspect: String,
    #[serde(default)]
    pub stock: i64,
    #[serde(default)]
    pub per_limit: i64,
}

fn clean_text(raw: &str, max_chars: usize) -> String {
    raw.trim().chars().take(max_chars).collect()
}

impl ForumStore {
    fn quest_from_row(row: &sqlx::sqlite::SqliteRow) -> AdminQuest {
        AdminQuest {
            id: row.try_get("id").unwrap_or(0),
            quest_type: row.try_get("quest_type").unwrap_or_default(),
            title: row.try_get("title").unwrap_or_default(),
            description: row.try_get("description").unwrap_or_default(),
            requirement: row.try_get("requirement").unwrap_or(1),
            exp_reward: row.try_get("exp_reward").unwrap_or(0),
            points_reward: row.try_get("points_reward").unwrap_or(0),
            active: row.try_get::<i64, _>("active").unwrap_or(1) != 0,
            created_at: row.try_get("created_at").unwrap_or_default(),
            updated_at: row.try_get("updated_at").unwrap_or_default(),
        }
    }

    pub async fn admin_quests(&self) -> Result<Vec<AdminQuest>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT id, quest_type, title, description, requirement, exp_reward, points_reward,
                    active, created_at, updated_at
               FROM forum_quests ORDER BY quest_type ASC, id ASC",
        )
        .fetch_all(pool)
        .await?;
        Ok(rows.iter().map(Self::quest_from_row).collect())
    }

    async fn admin_quest_by_id(&self, id: i64) -> Result<AdminQuest, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let row = sqlx::query(
            "SELECT id, quest_type, title, description, requirement, exp_reward, points_reward,
                    active, created_at, updated_at
               FROM forum_quests WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| WriteError::NotFound("任务不存在".into()))?;
        Ok(Self::quest_from_row(&row))
    }

    pub async fn save_quest(&self, input: QuestInput) -> Result<AdminQuest, WriteError> {
        let quest_type = clean_text(&input.quest_type, 32);
        if !matches!(quest_type.as_str(), "post" | "register") {
            return Err(WriteError::BadRequest(
                "任务类型只支持 post（发帖任务）或 register（注册任务）".into(),
            ));
        }
        let title = clean_text(&input.title, 120);
        if title.is_empty() {
            return Err(WriteError::BadRequest("任务标题不能为空".into()));
        }
        if input.requirement < 1 || input.requirement > 100000 {
            return Err(WriteError::BadRequest("目标数量需要在 1 到 100000 之间".into()));
        }
        if input.exp_reward < 0 || input.exp_reward > 1000000
            || input.points_reward < 0 || input.points_reward > 1000000
        {
            return Err(WriteError::BadRequest("奖励数值不合法".into()));
        }
        let description = clean_text(&input.description, 500);
        let active = if input.active { 1_i64 } else { 0_i64 };
        let now = now_iso();
        let __pool = self.pool().await?;
        let pool = &__pool;
        let id = if input.id > 0 {
            let res = sqlx::query(
                "UPDATE forum_quests
                    SET quest_type = ?, title = ?, description = ?, requirement = ?,
                        exp_reward = ?, points_reward = ?, active = ?, updated_at = ?
                  WHERE id = ?",
            )
            .bind(&quest_type)
            .bind(&title)
            .bind(&description)
            .bind(input.requirement)
            .bind(input.exp_reward)
            .bind(input.points_reward)
            .bind(active)
            .bind(&now)
            .bind(input.id)
            .execute(pool)
            .await?;
            if res.rows_affected() == 0 {
                return Err(WriteError::NotFound("任务不存在".into()));
            }
            input.id
        } else {
            let res = sqlx::query(
                "INSERT INTO forum_quests
                 (quest_type, title, description, requirement, exp_reward, points_reward, active, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&quest_type)
            .bind(&title)
            .bind(&description)
            .bind(input.requirement)
            .bind(input.exp_reward)
            .bind(input.points_reward)
            .bind(active)
            .bind(&now)
            .bind(&now)
            .execute(pool)
            .await?;
            res.last_insert_rowid()
        };
        self.admin_quest_by_id(id).await
    }

    pub async fn delete_quest(&self, id: i64) -> Result<(), WriteError> {
        if id <= 0 {
            return Err(WriteError::BadRequest("任务 ID 不合法".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut tx = pool.begin().await?;
        let res = sqlx::query("DELETE FROM forum_quests WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        if res.rows_affected() == 0 {
            return Err(WriteError::NotFound("任务不存在".into()));
        }
        sqlx::query("DELETE FROM forum_user_quests WHERE quest_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn admin_decorations(&self) -> Result<Vec<Decoration>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT id, name, description, type, cost, asset, rarity FROM forum_decorations ORDER BY id ASC",
        )
        .fetch_all(pool)
        .await?;
        Ok(rows
            .iter()
            .map(|r| Decoration {
                id: r.try_get("id").unwrap_or(0),
                name: r.try_get("name").unwrap_or_default(),
                description: r.try_get("description").unwrap_or_default(),
                kind: r.try_get("type").unwrap_or_default(),
                cost: r.try_get("cost").unwrap_or(0),
                asset: r.try_get("asset").unwrap_or_default(),
                rarity: r.try_get("rarity").unwrap_or_default(),
            })
            .collect())
    }

    async fn admin_decoration_by_id(&self, id: i64) -> Result<Decoration, WriteError> {
        let all = self.admin_decorations().await?;
        all.into_iter()
            .find(|d| d.id == id)
            .ok_or_else(|| WriteError::NotFound("装扮不存在".into()))
    }

    pub async fn save_decoration(&self, input: DecorationInput) -> Result<Decoration, WriteError> {
        let name = clean_text(&input.name, 80);
        if name.is_empty() {
            return Err(WriteError::BadRequest("装扮名称不能为空".into()));
        }
        let kind = clean_text(&input.kind, 32);
        if !matches!(kind.as_str(), "avatar_frame" | "head_accessory" | "name_card") {
            return Err(WriteError::BadRequest(
                "装扮类型只支持 avatar_frame / head_accessory / name_card".into(),
            ));
        }
        if input.cost < 0 || input.cost > 10_000_000 {
            return Err(WriteError::BadRequest("价格不合法".into()));
        }
        let rarity_raw = clean_text(&input.rarity, 24);
        let rarity = if rarity_raw.is_empty() { "common".to_string() } else { rarity_raw };
        let description = clean_text(&input.description, 400);
        let asset = clean_text(&input.asset, 600);
        let now = now_iso();
        let __pool = self.pool().await?;
        let pool = &__pool;
        let id = if input.id > 0 {
            let res = sqlx::query(
                "UPDATE forum_decorations
                    SET name = ?, description = ?, type = ?, cost = ?, asset = ?, rarity = ?, updated_at = ?
                  WHERE id = ?",
            )
            .bind(&name)
            .bind(&description)
            .bind(&kind)
            .bind(input.cost)
            .bind(&asset)
            .bind(&rarity)
            .bind(&now)
            .bind(input.id)
            .execute(pool)
            .await?;
            if res.rows_affected() == 0 {
                return Err(WriteError::NotFound("装扮不存在".into()));
            }
            input.id
        } else {
            let res = sqlx::query(
                "INSERT INTO forum_decorations
                 (name, description, type, cost, asset, rarity, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&name)
            .bind(&description)
            .bind(&kind)
            .bind(input.cost)
            .bind(&asset)
            .bind(&rarity)
            .bind(&now)
            .bind(&now)
            .execute(pool)
            .await?;
            res.last_insert_rowid()
        };
        self.admin_decoration_by_id(id).await
    }

    pub async fn delete_decoration(&self, id: i64) -> Result<(), WriteError> {
        if id <= 0 {
            return Err(WriteError::BadRequest("装扮 ID 不合法".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut tx = pool.begin().await?;
        let res = sqlx::query("DELETE FROM forum_decorations WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        if res.rows_affected() == 0 {
            return Err(WriteError::NotFound("装扮不存在".into()));
        }
        sqlx::query("DELETE FROM forum_user_decorations WHERE decoration_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM forum_user_equipped WHERE decoration_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM forum_tag_dress WHERE decoration_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn admin_shop_products(&self) -> Result<Vec<AdminProduct>, WriteError> {
        let __pool = self.pool().await?;
        let pool = &__pool;
        let rows = sqlx::query(
            "SELECT p.id, p.name, p.cat, p.description, p.price, p.fmt, p.size, p.lic, p.author, p.icon,
                    p.features, p.spec, p.cover, p.sales, p.sort, p.active, p.aspect, p.stock, p.per_limit,
                    p.file_link,
                    (SELECT COUNT(*) FROM forum_shop_reviews r WHERE r.product_id = p.id) AS rating_count,
                    (SELECT COALESCE(AVG(r.rating), 0) FROM forum_shop_reviews r WHERE r.product_id = p.id) AS rating_avg
               FROM forum_shop_products p
              ORDER BY p.sort ASC, p.id ASC",
        )
        .fetch_all(pool)
        .await?;
        Ok(rows
            .iter()
            .map(|r| AdminProduct {
                product: Self::product_from_row(r),
                file_link: r.try_get("file_link").unwrap_or_default(),
            })
            .collect())
    }

    async fn admin_shop_product_by_id(&self, id: i64) -> Result<AdminProduct, WriteError> {
        let all = self.admin_shop_products().await?;
        all.into_iter()
            .find(|p| p.product.id == id)
            .ok_or_else(|| WriteError::NotFound("商品不存在".into()))
    }

    pub async fn save_shop_product(
        &self,
        input: ShopProductInput,
    ) -> Result<AdminProduct, WriteError> {
        let name = clean_text(&input.name, 120);
        if name.is_empty() {
            return Err(WriteError::BadRequest("商品名称不能为空".into()));
        }
        if !input.price.is_finite() || input.price < 0.0 || input.price > 10_000_000.0 {
            return Err(WriteError::BadRequest("商品价格不合法".into()));
        }
        if input.stock < -1 || input.stock > 100_000_000 {
            return Err(WriteError::BadRequest("库存需要是 -1（不限）或非负整数".into()));
        }
        if input.per_limit < 0 || input.per_limit > 1_000_000 {
            return Err(WriteError::BadRequest("限购数量不合法".into()));
        }
        let features: Vec<String> = input
            .features
            .iter()
            .map(|s| clean_text(s, 120))
            .filter(|s| !s.is_empty())
            .take(30)
            .collect();
        let features_json = serde_json::to_string(&features).unwrap_or_else(|_| "[]".to_string());
        let spec_map: serde_json::Map<String, serde_json::Value> = match &input.spec {
            serde_json::Value::Object(m) => m.clone(),
            serde_json::Value::String(s) => serde_json::from_str(s).unwrap_or_default(),
            _ => serde_json::Map::new(),
        };
        let spec_json = serde_json::to_string(&spec_map).unwrap_or_else(|_| "{}".to_string());
        let aspect_raw = clean_text(&input.aspect, 16);
        let aspect = if aspect_raw.is_empty() { "4:5".to_string() } else { aspect_raw };
        let active = if input.active { 1_i64 } else { 0_i64 };
        let now = now_iso();
        let __pool = self.pool().await?;
        let pool = &__pool;
        let id = if input.id > 0 {
            let res = sqlx::query(
                "UPDATE forum_shop_products SET
                    name = ?, cat = ?, description = ?, price = ?, fmt = ?, size = ?, lic = ?, author = ?,
                    icon = ?, features = ?, file_link = ?, cover = ?, sort = ?, active = ?, spec = ?,
                    aspect = ?, stock = ?, per_limit = ?, updated_at = ?
                  WHERE id = ?",
            )
            .bind(&name)
            .bind(clean_text(&input.cat, 60))
            .bind(clean_text(&input.description, 4000))
            .bind(input.price)
            .bind(clean_text(&input.fmt, 60))
            .bind(clean_text(&input.size, 60))
            .bind(clean_text(&input.lic, 120))
            .bind(clean_text(&input.author, 120))
            .bind(clean_text(&input.icon, 40))
            .bind(&features_json)
            .bind(clean_text(&input.file_link, 4000))
            .bind(clean_text(&input.cover, 1000))
            .bind(input.sort)
            .bind(active)
            .bind(&spec_json)
            .bind(&aspect)
            .bind(input.stock)
            .bind(input.per_limit)
            .bind(&now)
            .bind(input.id)
            .execute(pool)
            .await?;
            if res.rows_affected() == 0 {
                return Err(WriteError::NotFound("商品不存在".into()));
            }
            input.id
        } else {
            let res = sqlx::query(
                "INSERT INTO forum_shop_products
                 (name, cat, description, price, fmt, size, lic, author, icon, features, file_link,
                  cover, sales, sort, active, created_at, updated_at, spec, aspect, stock, per_limit)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&name)
            .bind(clean_text(&input.cat, 60))
            .bind(clean_text(&input.description, 4000))
            .bind(input.price)
            .bind(clean_text(&input.fmt, 60))
            .bind(clean_text(&input.size, 60))
            .bind(clean_text(&input.lic, 120))
            .bind(clean_text(&input.author, 120))
            .bind(clean_text(&input.icon, 40))
            .bind(&features_json)
            .bind(clean_text(&input.file_link, 4000))
            .bind(clean_text(&input.cover, 1000))
            .bind(input.sort)
            .bind(active)
            .bind(&now)
            .bind(&now)
            .bind(&spec_json)
            .bind(&aspect)
            .bind(input.stock)
            .bind(input.per_limit)
            .execute(pool)
            .await?;
            res.last_insert_rowid()
        };
        self.admin_shop_product_by_id(id).await
    }

    pub async fn delete_shop_product(&self, id: i64) -> Result<(), WriteError> {
        if id <= 0 {
            return Err(WriteError::BadRequest("商品 ID 不合法".into()));
        }
        let __pool = self.pool().await?;
        let pool = &__pool;
        let mut tx = pool.begin().await?;
        let res = sqlx::query("DELETE FROM forum_shop_products WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        if res.rows_affected() == 0 {
            return Err(WriteError::NotFound("商品不存在".into()));
        }
        sqlx::query("DELETE FROM forum_shop_reviews WHERE product_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn save_shop_settings(
        &self,
        notice: &str,
        pay_name: &str,
    ) -> Result<HashMap<String, String>, WriteError> {
        let notice = clean_text(notice, 2000);
        let pay_name = clean_text(pay_name, 80);
        let __pool = self.pool().await?;
        let pool = &__pool;
        for (key, value) in [
            ("cathi_shop_notice", notice.as_str()),
            ("cathi_shop_pay_name", pay_name.as_str()),
        ] {
            sqlx::query("INSERT OR REPLACE INTO forum_shop_settings (key, value) VALUES (?, ?)")
                .bind(key)
                .bind(value)
                .execute(pool)
                .await?;
        }
        self.shop_settings().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_curve_matches_linkage_rule() {
        assert_eq!(exp_for_level(1), 0);
        assert_eq!(exp_for_level(2), 100);
        assert_eq!(exp_for_level(3), 300);
        assert_eq!(level_from_exp(0), 1);
        assert_eq!(level_from_exp(99), 1);
        assert_eq!(level_from_exp(100), 2);
        assert_eq!(level_from_exp(299), 2);
        assert_eq!(level_from_exp(300), 3);
    }
}