use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub mod api;
pub mod file;

pub use api::ApiDataSource;
pub use file::FileDataSource;

/// 通用数据项，可用于任何类型的内容
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DataItem {
    /// 唯一标识
    pub id: String,
    /// 数据类型（page, post, product, etc.）
    pub data_type: String,
    /// 数据属性
    pub props: HashMap<String, serde_json::Value>,
    /// 内容（Markdown/HTML）
    pub content: Option<String>,
    /// 创建时间
    pub created_at: Option<String>,
    /// 更新时间
    pub updated_at: Option<String>,
}

impl DataItem {
    pub fn new(id: impl Into<String>, data_type: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            data_type: data_type.into(),
            props: HashMap::new(),
            content: None,
            created_at: None,
            updated_at: None,
        }
    }

    pub fn with_prop(mut self, key: impl Into<String>, value: impl Into<serde_json::Value>) -> Self {
        self.props.insert(key.into(), value.into());
        self
    }

    pub fn with_content(mut self, content: impl Into<String>) -> Self {
        self.content = Some(content.into());
        self
    }
}

/// 数据源 trait，统一不同数据源的接口
#[async_trait::async_trait]
pub trait DataSource: Send + Sync {
    /// 根据 ID 获取单个数据项
    async fn get(&self, id: &str) -> crate::Result<Option<DataItem>>;
    
    /// 根据类型获取数据列表
    async fn list(&self, data_type: &str, limit: Option<usize>) -> crate::Result<Vec<DataItem>>;
    
    /// 查询数据
    async fn query(&self, filters: HashMap<String, String>) -> crate::Result<Vec<DataItem>>;
}

/// 数据源管理器，支持多个数据源
pub struct DataManager {
    sources: Vec<Box<dyn DataSource>>,
}

impl DataManager {
    pub fn new() -> Self {
        Self {
            sources: Vec::new(),
        }
    }

    pub fn add_source(&mut self, source: Box<dyn DataSource>) {
        self.sources.push(source);
    }

    pub async fn get(&self, id: &str) -> crate::Result<Option<DataItem>> {
        for source in &self.sources {
            if let Some(item) = source.get(id).await? {
                return Ok(Some(item));
            }
        }
        Ok(None)
    }

    pub async fn list(&self, data_type: &str, limit: Option<usize>) -> crate::Result<Vec<DataItem>> {
        let mut results = Vec::new();
        for source in &self.sources {
            let items = source.list(data_type, limit).await?;
            results.extend(items);
        }
        Ok(results)
    }
}

impl Default for DataManager {
    fn default() -> Self {
        Self::new()
    }
}
