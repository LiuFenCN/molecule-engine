use serde::{de::DeserializeOwned, Serialize};
use std::sync::Arc;
use std::time::Duration;

pub mod memory;

pub use memory::MemoryCache;

#[derive(Clone)]
pub enum CacheRef {
    Memory(Arc<MemoryCache>),
}

impl CacheRef {
    pub async fn get<V>(&self, key: &str) -> crate::Result<Option<V>>
    where
        V: DeserializeOwned,
    {
        match self {
            CacheRef::Memory(c) => c.get(key).await,
        }
    }

    pub async fn set<V>(&self, key: &str, value: V, ttl: Option<Duration>) -> crate::Result<()>
    where
        V: Serialize + Send,
    {
        match self {
            CacheRef::Memory(c) => c.set(key, value, ttl).await,
        }
    }

    pub async fn delete(&self, key: &str) -> crate::Result<()> {
        match self {
            CacheRef::Memory(c) => c.delete(key).await,
        }
    }

    pub async fn exists(&self, key: &str) -> crate::Result<bool> {
        match self {
            CacheRef::Memory(c) => c.exists(key).await,
        }
    }

    pub async fn clear(&self) -> crate::Result<()> {
        match self {
            CacheRef::Memory(c) => c.clear().await,
        }
    }
}

pub async fn create_cache(config: &crate::config::CacheConfig) -> crate::Result<CacheRef> {
    match config.driver.as_str() {
        "memory" => {
            let cache = MemoryCache::new(config.memory.capacity);
            Ok(CacheRef::Memory(Arc::new(cache)))
        }
        _ => Err(crate::Error::Config(format!(
            "Unsupported cache driver: {}",
            config.driver
        ))),
    }
}
