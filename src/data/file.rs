use super::{DataItem, DataSource};
use async_trait::async_trait;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

/// 文件数据源，从文件系统读取内容
pub struct FileDataSource {
    content_dir: PathBuf,
}

impl FileDataSource {
    pub fn new(content_dir: impl Into<PathBuf>) -> Self {
        Self {
            content_dir: content_dir.into(),
        }
    }

    fn parse_file(&self, path: &Path) -> crate::Result<Option<DataItem>> {
        let content = std::fs::read_to_string(path)?;
        
        // 解析 frontmatter
        let (frontmatter, body) = crate::markdown::parse_frontmatter(&content)?;
        
        // 从文件路径生成 ID
        let relative_path = path.strip_prefix(&self.content_dir)
            .map_err(|e| crate::Error::Io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
        let id = relative_path.to_string_lossy()
            .trim_end_matches(".md")
            .trim_end_matches(".html")
            .replace('\\', "/");
        
        // 确定数据类型（从目录或 frontmatter）
        let data_type = frontmatter.get("type")
            .and_then(|v| v.as_str().map(|s| s.to_string()))
            .or_else(|| {
                relative_path.parent()
                    .and_then(|p| p.file_name())
                    .map(|n| n.to_string_lossy().to_string())
            })
            .unwrap_or_else(|| "page".to_string());
        
        let mut item = DataItem::new(id, data_type)
            .with_content(body);
        
        // 将 frontmatter 转换为 JSON Value 后添加到 props
        for (key, value) in frontmatter {
            let json_value = serde_json::to_value(&value)?;
            item.props.insert(key, json_value);
        }
        
        Ok(Some(item))
    }
}

#[async_trait]
impl DataSource for FileDataSource {
    async fn get(&self, id: &str) -> crate::Result<Option<DataItem>> {
        // 尝试不同的文件扩展名
        for ext in ["md", "html", "json"] {
            let path = self.content_dir.join(format!("{}.{}", id, ext));
            if path.exists() {
                return self.parse_file(&path);
            }
        }
        
        // 尝试作为目录的 index
        let index_path = self.content_dir.join(id).join("index.md");
        if index_path.exists() {
            return self.parse_file(&index_path);
        }
        
        Ok(None)
    }

    async fn list(&self, data_type: &str, _limit: Option<usize>) -> crate::Result<Vec<DataItem>> {
        let mut items = Vec::new();
        
        // 扫描对应类型的目录
        let type_dir = self.content_dir.join(data_type);
        if !type_dir.exists() {
            return Ok(items);
        }
        
        for entry in WalkDir::new(&type_dir)
            .follow_links(true)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            
            let ext = path.extension().and_then(|e| e.to_str());
            if !matches!(ext, Some("md") | Some("html") | Some("json")) {
                continue;
            }
            
            if let Ok(Some(item)) = self.parse_file(path) {
                items.push(item);
            }
        }
        
        Ok(items)
    }

    async fn query(&self, _filters: HashMap<String, String>) -> crate::Result<Vec<DataItem>> {
        // 简单实现：返回所有内容
        let mut items = Vec::new();
        
        for entry in WalkDir::new(&self.content_dir)
            .follow_links(true)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            
            let ext = path.extension().and_then(|e| e.to_str());
            if !matches!(ext, Some("md") | Some("html") | Some("json")) {
                continue;
            }
            
            if let Ok(Some(item)) = self.parse_file(path) {
                items.push(item);
            }
        }
        
        Ok(items)
    }
}
