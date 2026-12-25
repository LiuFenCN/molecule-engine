use serde::{de::DeserializeOwned, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{Duration, SystemTime};
use tokio::fs;
use tokio::io::AsyncWriteExt;

#[derive(Serialize, Deserialize)]
struct CacheEntry {
    value: String,
    expires_at: Option<u64>,
}

pub struct FileCache {
    base_path: PathBuf,
}

impl FileCache {
    pub fn new(path: &PathBuf) -> crate::Result<Self> {
        std::fs::create_dir_all(path)?;
        Ok(Self {
            base_path: path.clone(),
        })
    }

    fn key_to_path(&self, key: &str) -> PathBuf {
        let hash = sha256(key);
        let prefix = &hash[..2];
        self.base_path.join(prefix).join(format!("{}.json", hash))
    }

    pub async fn get<V>(&self, key: &str) -> crate::Result<Option<V>>
    where
        V: DeserializeOwned,
    {
        let path = self.key_to_path(key);
        
        if !path.exists() {
            return Ok(None);
        }

        let content = fs::read_to_string(&path).await?;
        let entry: CacheEntry = serde_json::from_str(&content)?;

        if let Some(expires_at) = entry.expires_at {
            let now = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_secs();
            if now > expires_at {
                fs::remove_file(&path).await.ok();
                return Ok(None);
            }
        }

        let value = serde_json::from_str(&entry.value)?;
        Ok(Some(value))
    }

    pub async fn set<V>(&self, key: &str, value: V, ttl: Option<Duration>) -> crate::Result<()>
    where
        V: Serialize + Send,
    {
        let path = self.key_to_path(key);
        
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).await?;
        }

        let expires_at = ttl.map(|t| {
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_secs()
                + t.as_secs()
        });

        let entry = CacheEntry {
            value: serde_json::to_string(&value)?,
            expires_at,
        };

        let mut file = fs::File::create(&path).await?;
        file.write_all(serde_json::to_string(&entry)?.as_bytes()).await?;
        
        Ok(())
    }

    pub async fn delete(&self, key: &str) -> crate::Result<()> {
        let path = self.key_to_path(key);
        if path.exists() {
            fs::remove_file(&path).await?;
        }
        Ok(())
    }

    pub async fn exists(&self, key: &str) -> crate::Result<bool> {
        let path = self.key_to_path(key);
        Ok(path.exists())
    }

    pub async fn clear(&self) -> crate::Result<()> {
        fs::remove_dir_all(&self.base_path).await?;
        fs::create_dir_all(&self.base_path).await?;
        Ok(())
    }
}

fn sha256(input: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}
