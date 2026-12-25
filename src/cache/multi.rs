use super::CacheRef;
use serde::{de::DeserializeOwned, Serialize};
use std::sync::Arc;
use std::time::Duration;
use tracing::{debug, warn};

pub struct MultiLevelCache {
    l1: Arc<super::MemoryCache>,
    l2: CacheRef,
}

impl MultiLevelCache {
    pub fn new(l1: Arc<super::MemoryCache>, l2: CacheRef) -> Self {
        Self { l1, l2 }
    }

    pub async fn get<V>(&self, key: &str) -> crate::Result<Option<V>>
    where
        V: DeserializeOwned,
    {
        // Try L1 first
        if let Some(value) = self.l1.get(key).await? {
            debug!("L1 cache hit: {}", key);
            return Ok(Some(value));
        }
        
        // Try L2
        if let Some(value) = self.l2.get(key).await? {
            debug!("L2 cache hit: {}", key);
            // Backfill L1
            if let Err(e) = self.l1.set(key, value, None).await {
                warn!("Failed to backfill L1 cache: {}", e);
            }
            return Ok(Some(value));
        }
        
        debug!("Cache miss: {}", key);
        Ok(None)
    }

    pub async fn set<V>(&self, key: &str, value: V, ttl: Option<Duration>) -> crate::Result<()>
    where
        V: Serialize + Send + Clone,
    {
        // Set in both levels
        self.l1.set(key, value.clone(), ttl).await?;
        self.l2.set(key, value, ttl).await?;
        
        Ok(())
    }

    pub async fn delete(&self, key: &str) -> crate::Result<()> {
        // Delete from both levels
        self.l1.delete(key).await?;
        self.l2.delete(key).await?;
        
        Ok(())
    }

    pub async fn exists(&self, key: &str) -> crate::Result<bool> {
        // Check L1 first
        if self.l1.exists(key).await? {
            return Ok(true);
        }
        
        // Check L2 - avoid recursion by matching on l2 type
        match &self.l2 {
            CacheRef::Memory(c) => c.exists(key).await,
            CacheRef::Redis(c) => c.exists(key).await,
            CacheRef::File(c) => c.exists(key).await,
            CacheRef::Multi(c) => c.exists(key).await,
        }
    }

    pub async fn clear(&self) -> crate::Result<()> {
        self.l1.clear().await?;
        self.l2.clear().await?;
        Ok(())
    }
}
