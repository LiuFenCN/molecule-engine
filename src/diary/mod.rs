use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiaryEntry {
    pub id: String,
    pub date: String,
    pub title: String,
    pub content: String,
    pub mood: String,
    pub is_public: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DiaryData {
    pub entries: Vec<DiaryEntry>,
    pub last_updated: i64,
}

pub struct DiaryStore {
    data_path: PathBuf,
    data: Arc<RwLock<Option<DiaryData>>>,
}

impl DiaryStore {
    pub fn new(data_dir: &Path) -> Self {
        let _ = std::fs::create_dir_all(data_dir);
        let data_path = data_dir.join("diary.json");
        Self {
            data_path,
            data: Arc::new(RwLock::new(None)),
        }
    }

    async fn load(&self) -> Option<DiaryData> {
        let cached = self.data.read().await;
        if let Some(ref d) = *cached {
            return Some(d.clone());
        }
        drop(cached);
        let loaded = self.load_from_disk().await;
        if let Some(ref d) = loaded {
            let mut cached = self.data.write().await;
            if cached.is_none() {
                *cached = Some(d.clone());
            }
        }
        loaded
    }

    async fn load_from_disk(&self) -> Option<DiaryData> {
        if !self.data_path.exists() {
            return Some(DiaryData::default());
        }
        match std::fs::read_to_string(&self.data_path) {
            Ok(content) => serde_json::from_str::<DiaryData>(&content).ok(),
            Err(_) => Some(DiaryData::default()),
        }
    }

    async fn save(&self, data: &DiaryData) -> crate::Result<()> {
        let json = serde_json::to_string_pretty(data).unwrap_or_default();
        crate::fs_util::atomic_write(&self.data_path, &json)?;
        let mut cached = self.data.write().await;
        *cached = Some(data.clone());
        Ok(())
    }

    pub async fn get_public_entries(&self) -> Vec<DiaryEntry> {
        let data = self.load().await.unwrap_or_default();
        data.entries.into_iter().filter(|e| e.is_public).collect()
    }

    pub async fn get_all_entries(&self) -> Vec<DiaryEntry> {
        let data = self.load().await.unwrap_or_default();
        data.entries
    }

    pub async fn add_entry(&self, title: &str, content: &str, mood: &str, date: &str, is_public: bool) -> crate::Result<DiaryEntry> {
        let mut data = self.load().await.unwrap_or_default();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let id = format!("d{}", now);
        let entry = DiaryEntry {
            id: id.clone(),
            date: date.to_string(),
            title: title.to_string(),
            content: content.to_string(),
            mood: mood.to_string(),
            is_public,
            created_at: now,
            updated_at: now,
        };
        data.entries.insert(0, entry.clone());
        data.last_updated = now;
        self.save(&data).await?;
        Ok(entry)
    }

    pub async fn update_entry(&self, id: &str, title: &str, content: &str, mood: &str, date: &str, is_public: bool) -> crate::Result<bool> {
        let mut data = self.load().await.unwrap_or_default();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        if let Some(entry) = data.entries.iter_mut().find(|e| e.id == id) {
            entry.title = title.to_string();
            entry.content = content.to_string();
            entry.mood = mood.to_string();
            entry.date = date.to_string();
            entry.is_public = is_public;
            entry.updated_at = now;
            data.last_updated = now;
            self.save(&data).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub async fn delete_entry(&self, id: &str) -> crate::Result<bool> {
        let mut data = self.load().await.unwrap_or_default();
        let before = data.entries.len();
        data.entries.retain(|e| e.id != id);
        if data.entries.len() < before {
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
        if let Some(entry) = data.entries.iter_mut().find(|e| e.id == id) {
            entry.is_public = !entry.is_public;
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs() as i64;
            entry.updated_at = now;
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
