use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Comment {
    pub id: String,
    pub post_id: String,
    pub post_title: String,
    pub author: String,
    pub email: String,
    pub website: String,
    pub content: String,
    pub created_at: i64,
    pub is_approved: bool,
    pub ip: String,
    pub user_agent: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CommentData {
    pub comments: Vec<Comment>,
    pub last_updated: i64,
}

pub struct CommentStore {
    data_path: PathBuf,
    data: Arc<RwLock<Option<CommentData>>>,
}

impl CommentStore {
    pub fn new(data_dir: &Path) -> Self {
        let _ = std::fs::create_dir_all(data_dir);
        let data_path = data_dir.join("comments.json");
        Self {
            data_path,
            data: Arc::new(RwLock::new(None)),
        }
    }

    async fn load(&self) -> Option<CommentData> {
        let cached = self.data.read().await;
        if let Some(ref d) = *cached {
            return Some(d.clone());
        }
        drop(cached);
        self.load_from_disk().await
    }

    async fn load_from_disk(&self) -> Option<CommentData> {
        if !self.data_path.exists() {
            return Some(CommentData::default());
        }
        match std::fs::read_to_string(&self.data_path) {
            Ok(content) => serde_json::from_str::<CommentData>(&content).ok(),
            Err(_) => Some(CommentData::default()),
        }
    }

    async fn save(&self, data: &CommentData) -> crate::Result<()> {
        let json = serde_json::to_string_pretty(data).unwrap_or_default();
        crate::fs_util::atomic_write(&self.data_path, &json)?;
        let mut cached = self.data.write().await;
        *cached = Some(data.clone());
        Ok(())
    }

    pub async fn get_all_comments(&self) -> Vec<Comment> {
        let data = self.load().await.unwrap_or_default();
        let mut comments = data.comments;
        comments.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        comments
    }

    pub async fn get_approved_comments_for_post(&self, post_id: &str) -> Vec<Comment> {
        let data = self.load().await.unwrap_or_default();
        let mut comments: Vec<Comment> = data
            .comments
            .into_iter()
            .filter(|c| c.post_id == post_id && c.is_approved)
            .collect();
        comments.sort_by(|a, b| a.created_at.cmp(&b.created_at));
        comments
    }

    pub async fn get_pending_comments(&self) -> Vec<Comment> {
        let data = self.load().await.unwrap_or_default();
        let mut comments: Vec<Comment> = data
            .comments
            .into_iter()
            .filter(|c| !c.is_approved)
            .collect();
        comments.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        comments
    }

    pub async fn get_comments_by_status(&self, status: &str) -> Vec<Comment> {
        match status {
            "pending" => self.get_pending_comments().await,
            "approved" => {
                let data = self.load().await.unwrap_or_default();
                let mut comments: Vec<Comment> = data
                    .comments
                    .into_iter()
                    .filter(|c| c.is_approved)
                    .collect();
                comments.sort_by(|a, b| b.created_at.cmp(&a.created_at));
                comments
            }
            _ => self.get_all_comments().await,
        }
    }

    pub async fn add_comment(
        &self,
        post_id: &str,
        post_title: &str,
        author: &str,
        email: &str,
        website: &str,
        content: &str,
        ip: &str,
        user_agent: &str,
        require_approval: bool,
    ) -> crate::Result<Comment> {
        let mut data = self.load().await.unwrap_or_default();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let id = format!("cm{}{}", now, rand::random::<u32>());
        let comment = Comment {
            id: id.clone(),
            post_id: post_id.to_string(),
            post_title: post_title.to_string(),
            author: author.to_string(),
            email: email.to_string(),
            website: website.to_string(),
            content: content.to_string(),
            created_at: now,
            is_approved: !require_approval,
            ip: ip.to_string(),
            user_agent: user_agent.to_string(),
        };
        data.comments.push(comment.clone());
        data.last_updated = now;
        self.save(&data).await?;
        Ok(comment)
    }

    pub async fn approve_comment(&self, id: &str) -> crate::Result<bool> {
        let mut data = self.load().await.unwrap_or_default();
        if let Some(comment) = data.comments.iter_mut().find(|c| c.id == id) {
            comment.is_approved = true;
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

    pub async fn delete_comment(&self, id: &str) -> crate::Result<bool> {
        let mut data = self.load().await.unwrap_or_default();
        let before = data.comments.len();
        data.comments.retain(|c| c.id != id);
        if data.comments.len() < before {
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

    pub async fn get_comment_count(&self) -> usize {
        let data = self.load().await.unwrap_or_default();
        data.comments.len()
    }

    pub async fn get_pending_count(&self) -> usize {
        let data = self.load().await.unwrap_or_default();
        data.comments.iter().filter(|c| !c.is_approved).count()
    }

    pub async fn invalidate_cache(&self) {
        let mut cached = self.data.write().await;
        *cached = None;
    }
}
