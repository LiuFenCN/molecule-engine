use moka::future::Cache as MokaCache;
use serde::{de::DeserializeOwned, Serialize};
use std::time::Duration;

pub struct MemoryCache {
    inner: MokaCache<String, String>,
}

impl MemoryCache {
    /// 全局 TTL：本缓存仅服务于收藏/日记/关于页等「读多写少」场景，
    /// 5 分钟兜底过期，配合写入接口的显式失效保证一致性。
    const DEFAULT_TTL_SECS: u64 = 300;

    pub fn new(capacity: u64) -> Self {
        let inner = MokaCache::builder()
            .max_capacity(capacity)
            .time_to_live(Duration::from_secs(Self::DEFAULT_TTL_SECS))
            .build();
        Self { inner }
    }

    pub async fn get<V>(&self, key: &str) -> crate::Result<Option<V>>
    where
        V: DeserializeOwned,
    {
        match self.inner.get(key).await {
            Some(value) => {
                let deserialized = serde_json::from_str(&value)?;
                Ok(Some(deserialized))
            }
            None => Ok(None),
        }
    }

    /// moka 0.12 仅支持 builder 级 TTL（见 `new`），`ttl` 参数保留以兼容 `CacheRef` 抽象，
    /// 实际过期由全局 TTL 控制。
    pub async fn set<V>(&self, key: &str, value: V, _ttl: Option<Duration>) -> crate::Result<()>
    where
        V: Serialize + Send,
    {
        let serialized = serde_json::to_string(&value)?;
        self.inner.insert(key.to_string(), serialized).await;
        Ok(())
    }

    pub async fn delete(&self, key: &str) -> crate::Result<()> {
        self.inner.invalidate(key).await;
        Ok(())
    }

    pub async fn exists(&self, key: &str) -> crate::Result<bool> {
        Ok(self.inner.get(key).await.is_some())
    }

    pub async fn clear(&self) -> crate::Result<()> {
        self.inner.invalidate_all();
        Ok(())
    }
}
