use redis::{AsyncCommands, Client};
use serde::{de::DeserializeOwned, Serialize};
use std::time::Duration;

pub struct RedisCache {
    client: Client,
}

impl RedisCache {
    pub async fn new(url: &str, _pool_size: u32) -> crate::Result<Self> {
        let client = Client::open(url).map_err(|e| crate::Error::Cache(e.to_string()))?;
        Ok(Self { client })
    }

    pub async fn get<V>(&self, key: &str) -> crate::Result<Option<V>>
    where
        V: DeserializeOwned,
    {
        let mut conn = self.client.get_multiplexed_async_connection().await?;
        
        let value: Option<String> = conn.get(key).await?;
        
        match value {
            Some(v) => {
                let deserialized = serde_json::from_str(&v)?;
                Ok(Some(deserialized))
            }
            None => Ok(None),
        }
    }

    pub async fn set<V>(&self, key: &str, value: V, ttl: Option<Duration>) -> crate::Result<()>
    where
        V: Serialize + Send,
    {
        let mut conn = self.client.get_multiplexed_async_connection().await?;
        let serialized = serde_json::to_string(&value)?;
        
        if let Some(ttl) = ttl {
            let seconds = ttl.as_secs();
            conn.set_ex(key, serialized, seconds).await?;
        } else {
            conn.set(key, serialized).await?;
        }
        
        Ok(())
    }

    pub async fn delete(&self, key: &str) -> crate::Result<()> {
        let mut conn = self.client.get_multiplexed_async_connection().await?;
        let _: () = conn.del(key).await?;
        Ok(())
    }

    pub async fn exists(&self, key: &str) -> crate::Result<bool> {
        let mut conn = self.client.get_multiplexed_async_connection().await?;
        let exists: bool = conn.exists(key).await?;
        Ok(exists)
    }

    pub async fn clear(&self) -> crate::Result<()> {
        let mut conn = self.client.get_multiplexed_async_connection().await?;
        let _: () = redis::cmd("FLUSHDB").query_async(&mut conn).await?;
        Ok(())
    }
}
