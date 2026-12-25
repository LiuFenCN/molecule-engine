use super::{DataItem, DataSource};
use async_trait::async_trait;
use std::collections::HashMap;

/// API 数据源，从远程 API 获取数据
pub struct ApiDataSource {
    base_url: String,
    client: reqwest::Client,
    headers: HashMap<String, String>,
}

impl ApiDataSource {
    pub fn new(base_url: impl Into<String>) -> Self {
        Self {
            base_url: base_url.into(),
            client: reqwest::Client::new(),
            headers: HashMap::new(),
        }
    }

    pub fn with_header(mut self, key: impl Into<String>, value: impl Into<String>) -> Self {
        self.headers.insert(key.into(), value.into());
        self
    }

    pub fn with_auth_token(mut self, token: impl Into<String>) -> Self {
        self.headers.insert("Authorization".to_string(), format!("Bearer {}", token.into()));
        self
    }
}

#[async_trait]
impl DataSource for ApiDataSource {
    async fn get(&self, id: &str) -> crate::Result<Option<DataItem>> {
        let url = format!("{}/{}", self.base_url.trim_end_matches('/'), id);
        
        let mut request = self.client.get(&url);
        for (key, value) in &self.headers {
            request = request.header(key, value);
        }
        
        let response = request.send().await?;
        
        if response.status() == 404 {
            return Ok(None);
        }
        
        let data: serde_json::Value = response.json().await?;
        
        // 将 JSON 转换为 DataItem
        let item = json_to_data_item(id, data)?;
        
        Ok(Some(item))
    }

    async fn list(&self, data_type: &str, limit: Option<usize>) -> crate::Result<Vec<DataItem>> {
        let url = format!("{}/{}", self.base_url.trim_end_matches('/'), data_type);
        
        let mut request = self.client.get(&url);
        for (key, value) in &self.headers {
            request = request.header(key, value);
        }
        
        if let Some(limit) = limit {
            request = request.query(&[("limit", limit.to_string())]);
        }
        
        let response = request.send().await?;
        let data: Vec<serde_json::Value> = response.json().await?;
        
        let items: Vec<DataItem> = data.into_iter()
            .enumerate()
            .map(|(i, json)| json_to_data_item(&format!("{}-{}", data_type, i), json))
            .collect::<Result<Vec<_>, _>>()?;
        
        Ok(items)
    }

    async fn query(&self, filters: HashMap<String, String>) -> crate::Result<Vec<DataItem>> {
        let url = format!("{}/query", self.base_url.trim_end_matches('/'));
        
        let mut request = self.client.get(&url).query(&filters);
        for (key, value) in &self.headers {
            request = request.header(key, value);
        }
        
        let response = request.send().await?;
        let data: Vec<serde_json::Value> = response.json().await?;
        
        let items: Vec<DataItem> = data.into_iter()
            .enumerate()
            .map(|(i, json)| json_to_data_item(&format!("item-{}", i), json))
            .collect::<Result<Vec<_>, _>>()?;
        
        Ok(items)
    }
}

fn json_to_data_item(id: &str, json: serde_json::Value) -> crate::Result<DataItem> {
    let data_type = json.get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("item")
        .to_string();
    
    let content = json.get("content")
        .or_else(|| json.get("body"))
        .and_then(|v| v.as_str().map(|s| s.to_string()));
    
    let mut item = DataItem::new(id.to_string(), data_type);
    item.content = content;
    
    // 将所有字段放入 props
    if let serde_json::Value::Object(map) = json {
        for (key, value) in map {
            if key != "type" && key != "content" && key != "body" {
                item.props.insert(key, value);
            }
        }
    }
    
    Ok(item)
}
