use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// 通用内容模型，可用于任何类型的页面/数据
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Content {
    pub id: String,
    pub slug: String,
    pub content_type: String,  // page, post, product, etc.
    pub title: String,
    pub content: String,
    pub metadata: serde_json::Value,
    pub published: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// 媒体文件
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Media {
    pub id: String,
    pub filename: String,
    pub path: String,
    pub mime_type: String,
    pub size: i64,
    pub alt_text: Option<String>,
    pub created_at: DateTime<Utc>,
}

/// 网站设置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Setting {
    pub key: String,
    pub value: serde_json::Value,
    pub updated_at: DateTime<Utc>,
}
