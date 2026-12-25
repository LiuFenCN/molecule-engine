use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectionItem {
    pub id: String,
    pub title: String,
    pub description: String,
    pub url: String,
    pub cover: String,
    pub category: String,
    pub tags: Vec<String>,
    pub rating: Option<f64>,
    pub extra: HashMap<String, String>,
    pub is_public: bool,
    pub order: i32,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CollectionData {
    pub items: Vec<CollectionItem>,
    pub last_updated: i64,
}

pub struct CollectionStore {
    data_path: PathBuf,
    data: Arc<RwLock<Option<CollectionData>>>,
}

impl CollectionStore {
    pub fn new(data_dir: &Path, name: &str) -> Self {
        let _ = std::fs::create_dir_all(data_dir);
        let data_path = data_dir.join(format!("{}.json", name));
        Self {
            data_path,
            data: Arc::new(RwLock::new(None)),
        }
    }

    async fn load(&self) -> Option<CollectionData> {
        let cached = self.data.read().await;
        if let Some(ref d) = *cached {
            return Some(d.clone());
        }
        drop(cached);
        let loaded = self.load_from_disk().await;
        // 回填内存缓存：原实现只读不存，导致每次读取都重新读盘 + 解析 JSON，
        // save() 写进去的缓存也形同虚设。
        if let Some(ref d) = loaded {
            let mut cached = self.data.write().await;
            if cached.is_none() {
                *cached = Some(d.clone());
            }
        }
        loaded
    }

    async fn load_from_disk(&self) -> Option<CollectionData> {
        if !self.data_path.exists() {
            return Some(CollectionData::default());
        }
        match std::fs::read_to_string(&self.data_path) {
            Ok(content) => serde_json::from_str::<CollectionData>(&content).ok(),
            Err(_) => Some(CollectionData::default()),
        }
    }

    async fn save(&self, data: &CollectionData) -> crate::Result<()> {
        let json = serde_json::to_string_pretty(data).unwrap_or_default();
        crate::fs_util::atomic_write(&self.data_path, &json)?;
        let mut cached = self.data.write().await;
        *cached = Some(data.clone());
        Ok(())
    }

    pub async fn get_public_items(&self) -> Vec<CollectionItem> {
        let data = self.load().await.unwrap_or_default();
        let mut items: Vec<CollectionItem> = data.items.into_iter().filter(|e| e.is_public).collect();
        items.sort_by(|a, b| a.order.cmp(&b.order).then(b.created_at.cmp(&a.created_at)));
        items
    }

    pub async fn find_by_title(&self, title: &str) -> Option<CollectionItem> {
        let data = self.load().await.unwrap_or_default();
        data.items.iter().find(|e| e.title == title).cloned()
    }

    pub async fn get_all_items(&self) -> Vec<CollectionItem> {
        let data = self.load().await.unwrap_or_default();
        let mut items = data.items;
        items.sort_by(|a, b| a.order.cmp(&b.order).then(b.created_at.cmp(&a.created_at)));
        items
    }

    pub async fn get_categories(&self) -> Vec<String> {
        let data = self.load().await.unwrap_or_default();
        let mut cats: Vec<String> = data.items.iter().map(|i| i.category.clone()).filter(|c| !c.is_empty()).collect();
        cats.sort();
        cats.dedup();
        cats
    }

    pub async fn add_item(&self, title: &str, description: &str, url: &str, cover: &str, category: &str, tags: Vec<String>, rating: Option<f64>, extra: HashMap<String, String>, is_public: bool, order: i32) -> crate::Result<CollectionItem> {
        let mut data = self.load().await.unwrap_or_default();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let id = format!("c{}{}", now, rand::random::<u32>());
        let item = CollectionItem {
            id: id.clone(),
            title: title.to_string(),
            description: description.to_string(),
            url: url.to_string(),
            cover: cover.to_string(),
            category: category.to_string(),
            tags,
            rating,
            extra,
            is_public,
            order,
            created_at: now,
            updated_at: now,
        };
        data.items.insert(0, item.clone());
        data.last_updated = now;
        self.save(&data).await?;
        Ok(item)
    }

    pub async fn update_item(&self, id: &str, title: &str, description: &str, url: &str, cover: &str, category: &str, tags: Vec<String>, rating: Option<f64>, extra: HashMap<String, String>, is_public: bool, order: i32) -> crate::Result<bool> {
        let mut data = self.load().await.unwrap_or_default();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        if let Some(item) = data.items.iter_mut().find(|e| e.id == id) {
            item.title = title.to_string();
            item.description = description.to_string();
            item.url = url.to_string();
            item.cover = cover.to_string();
            item.category = category.to_string();
            item.tags = tags;
            item.rating = rating;
            item.extra = extra;
            item.is_public = is_public;
            item.order = order;
            item.updated_at = now;
            data.last_updated = now;
            self.save(&data).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub async fn delete_item(&self, id: &str) -> crate::Result<bool> {
        let mut data = self.load().await.unwrap_or_default();
        let before = data.items.len();
        data.items.retain(|e| e.id != id);
        if data.items.len() < before {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs() as i64;
            data.last_updated = now;
            self.save(&data).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub async fn toggle_public(&self, id: &str) -> crate::Result<bool> {
        let mut data = self.load().await.unwrap_or_default();
        if let Some(item) = data.items.iter_mut().find(|e| e.id == id) {
            item.is_public = !item.is_public;
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs() as i64;
            item.updated_at = now;
            data.last_updated = now;
            self.save(&data).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub async fn invalidate_cache(&self) {
        let mut cached = self.data.write().await;
        *cached = None;
    }
}
