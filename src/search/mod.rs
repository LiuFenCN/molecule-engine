use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchDoc {
    pub id: String,
    pub title: String,
    pub content: String,
    pub excerpt: String,
    pub url: String,
    pub doc_type: String,
    pub date: Option<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub doc: SearchDoc,
    pub score: f32,
}

pub struct SearchIndex {
    data_path: PathBuf,
    docs: Arc<RwLock<Vec<SearchDoc>>>,
    last_updated: Arc<RwLock<i64>>,
}

impl SearchIndex {
    pub fn new(data_dir: &Path) -> Self {
        let data_path = data_dir.join("search_index.json");
        Self {
            data_path,
            docs: Arc::new(RwLock::new(Vec::new())),
            last_updated: Arc::new(RwLock::new(0)),
        }
    }

    pub async fn build_index(&self, content_dir: &Path) -> crate::Result<()> {
        let mut docs = Vec::new();

        // Scan posts directory
        let posts_dir = content_dir.join("posts");
        if posts_dir.exists() {
            self.scan_markdown_dir(&posts_dir, "post", "/article/", &mut docs).await?;
        }

        // Scan pages directory
        let pages_dir = content_dir.join("pages");
        if pages_dir.exists() {
            self.scan_markdown_dir(&pages_dir, "page", "/", &mut docs).await?;
        }

        // Scan root markdown files as pages
        if content_dir.exists() {
            for entry in std::fs::read_dir(content_dir)? {
                let entry = entry?;
                let path = entry.path();
                if path.is_file() {
                    if let Some(ext) = path.extension() {
                        if ext == "md" {
                            if let Ok(content) = std::fs::read_to_string(&path) {
                                let slug = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
                                let (title, excerpt, date, tags, body) = Self::parse_frontmatter(&content, &slug);
                                let url = format!("/{}/", slug);
                                docs.push(SearchDoc {
                                    id: format!("page_{}", slug),
                                    title,
                                    content: body,
                                    excerpt,
                                    url,
                                    doc_type: "page".to_string(),
                                    date,
                                    tags,
                                });
                            }
                        }
                    }
                }
            }
        }

        let mut lock = self.docs.write().await;
        *lock = docs;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        *self.last_updated.write().await = now;

        let data = serde_json::to_string_pretty(&*lock).unwrap_or_default();
        crate::fs_util::atomic_write(&self.data_path, &data)?;

        Ok(())
    }

    fn parse_frontmatter(content: &str, fallback_title: &str) -> (String, String, Option<String>, Vec<String>, String) {
        let mut title = fallback_title.to_string();
        let mut excerpt = String::new();
        let mut date = None;
        let mut tags = Vec::new();
        let mut body = content.to_string();

        if content.starts_with("---") {
            if let Some(end) = content.find("\n---\n") {
                let front = &content[3..end];
                body = content[end + 5..].to_string();
                for line in front.lines() {
                    if line.starts_with("title:") {
                        title = line[6..].trim().trim_matches('"').trim_matches('\'').to_string();
                    } else if line.starts_with("description:") || line.starts_with("excerpt:") {
                        excerpt = line[line.find(':').unwrap_or(0) + 1..].trim().trim_matches('"').trim_matches('\'').to_string();
                    } else if line.starts_with("date:") {
                        date = Some(line[5..].trim().trim_matches('"').trim_matches('\'').to_string());
                    } else if line.starts_with("tags:") {
                        let tag_str = line[5..].trim();
                        tags = tag_str
                            .trim_matches('[').trim_matches(']')
                            .split(',')
                            .map(|t| t.trim().trim_matches('"').trim_matches('\'').to_string())
                            .filter(|t| !t.is_empty())
                            .collect();
                    }
                }
            }
        }

        if excerpt.is_empty() && body.len() > 200 {
            excerpt = body.chars().take(200).collect::<String>() + "...";
        }

        (title, excerpt, date, tags, body)
    }

    async fn scan_markdown_dir(
        &self,
        dir: &Path,
        doc_type: &str,
        url_prefix: &str,
        docs: &mut Vec<SearchDoc>,
    ) -> crate::Result<()> {
        let entries = std::fs::read_dir(dir)?;
        for entry in entries {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                Box::pin(self.scan_markdown_dir(&path, doc_type, url_prefix, docs)).await?;
                continue;
            }
            if let Some(ext) = path.extension() {
                if ext == "md" {
                    if let Ok(content) = std::fs::read_to_string(&path) {
                        let slug = path
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or("")
                            .to_string();
                        let mut title = slug.clone();
                        let mut excerpt = String::new();
                        let mut tags = Vec::new();
                        let mut date = None;
                        let mut body = content.clone();

                        if content.starts_with("---") {
                            if let Some(end) = content.find("\n---\n") {
                                let front = &content[3..end];
                                body = content[end + 5..].to_string();
                                for line in front.lines() {
                                    if line.starts_with("title:") {
                                        title = line[6..].trim().trim_matches('"').trim_matches('\'').to_string();
                                    } else if line.starts_with("description:") || line.starts_with("excerpt:") {
                                        excerpt = line[line.find(':').unwrap_or(0) + 1..].trim().trim_matches('"').trim_matches('\'').to_string();
                                    } else if line.starts_with("date:") {
                                        date = Some(line[5..].trim().trim_matches('"').trim_matches('\'').to_string());
                                    } else if line.starts_with("tags:") {
                                        let tag_str = line[5..].trim();
                                        tags = tag_str
                                            .trim_matches('[').trim_matches(']')
                                            .split(',')
                                            .map(|t| t.trim().trim_matches('"').trim_matches('\'').to_string())
                                            .filter(|t| !t.is_empty())
                                            .collect();
                                    }
                                }
                            }
                        }

                        if excerpt.is_empty() && body.len() > 200 {
                            excerpt = body.chars().take(200).collect::<String>() + "...";
                        }

                        let url = format!("{}{}/", url_prefix, slug);

                        docs.push(SearchDoc {
                            id: format!("{}_{}", doc_type, slug),
                            title,
                            content: body,
                            excerpt,
                            url,
                            doc_type: doc_type.to_string(),
                            date,
                            tags,
                        });
                    }
                }
            }
        }
        Ok(())
    }

    pub async fn search(&self, query: &str, limit: usize) -> Vec<SearchResult> {
        let docs = self.docs.read().await;
        if docs.is_empty() || query.trim().is_empty() {
            return Vec::new();
        }

        let query_lower = query.to_lowercase();
        let query_terms: Vec<String> = query_lower
            .split_whitespace()
            .map(|s| s.to_string())
            .filter(|s| s.len() >= 1)
            .collect();

        if query_terms.is_empty() {
            return Vec::new();
        }

        let bigrams = Self::chinese_bigrams(&query_lower);
        let _all_terms: Vec<&str> = query_terms.iter().map(|s| s.as_str()).chain(bigrams.iter().map(|s| s.as_str())).collect();

        let mut results: Vec<SearchResult> = docs
            .iter()
            .filter_map(|doc| {
                let title_lower = doc.title.to_lowercase();
                let content_lower = doc.content.to_lowercase();
                let excerpt_lower = doc.excerpt.to_lowercase();

                let mut score: f32 = 0.0;
                let mut matched = false;

                for term in &query_terms {
                    if title_lower.contains(term) {
                        score += 10.0 * term.len() as f32;
                        matched = true;
                    }
                    if content_lower.contains(term) {
                        score += 1.0 * term.len() as f32;
                        matched = true;
                    }
                    if excerpt_lower.contains(term) {
                        score += 2.0 * term.len() as f32;
                        matched = true;
                    }
                    for tag in &doc.tags {
                        if tag.to_lowercase().contains(term) {
                            score += 5.0;
                            matched = true;
                        }
                    }
                }

                for bg in &bigrams {
                    if title_lower.contains(bg) {
                        score += 3.0;
                        matched = true;
                    }
                    if content_lower.contains(bg) {
                        score += 0.5;
                        matched = true;
                    }
                }

                if query_lower.len() >= 2 && title_lower.contains(&query_lower) {
                    score += 20.0;
                    matched = true;
                }

                if matched {
                    Some(SearchResult {
                        doc: doc.clone(),
                        score,
                    })
                } else {
                    None
                }
            })
            .collect();

        results.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
        results.into_iter().take(limit).collect()
    }

    fn chinese_bigrams(text: &str) -> Vec<String> {
        let chars: Vec<char> = text.chars().collect();
        let mut bigrams = Vec::new();
        for i in 0..chars.len().saturating_sub(1) {
            let c1 = chars[i];
            let c2 = chars[i + 1];
            if c1.len_utf8() > 1 || c2.len_utf8() > 1 {
                let bg: String = chars[i..=i + 1].iter().collect();
                if bg.len() >= 2 {
                    bigrams.push(bg);
                }
            }
        }
        bigrams
    }

    pub async fn load_from_disk(&self) -> crate::Result<()> {
        if !self.data_path.exists() {
            return Ok(());
        }
        let content = std::fs::read_to_string(&self.data_path)?;
        let docs: Vec<SearchDoc> = serde_json::from_str(&content).unwrap_or_default();
        let mut lock = self.docs.write().await;
        *lock = docs;
        Ok(())
    }
}
