use rand::seq::SliceRandom;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GalleryAlbum {
    pub slug: String,
    pub name: String,
    pub description: String,
    pub image_count: usize,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GalleryImage {
    pub url: String,
    pub game: String,
    pub width: u32,
    pub height: u32,
    pub modified: i64,
    pub index: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GalleryData {
    pub albums: Vec<GalleryAlbum>,
    pub images: Vec<GalleryImage>,
    pub album_images: HashMap<String, Vec<usize>>,
    pub last_updated: i64,
}

impl Default for GalleryData {
    fn default() -> Self {
        Self {
            albums: Vec::new(),
            images: Vec::new(),
            album_images: HashMap::new(),
            last_updated: 0,
        }
    }
}

pub struct GalleryStore {
    data_path: PathBuf,
    size_path: PathBuf,
    cache_ttl_secs: u64,
    data: Arc<RwLock<Option<GalleryData>>>,
}

impl GalleryStore {
    pub fn new(data_dir: &Path, cache_ttl_secs: u64) -> Self {
        let _ = std::fs::create_dir_all(data_dir);
        let data_path = data_dir.join("gallery.json");
        let size_path = data_dir.join("gallery_size.json");
        Self {
            data_path,
            size_path,
            cache_ttl_secs,
            data: Arc::new(RwLock::new(None)),
        }
    }

    pub fn get_data_dir(&self) -> PathBuf {
        self.data_path.parent().unwrap_or(Path::new(".")).to_path_buf()
    }

    pub async fn load(&self) -> Option<GalleryData> {
        let cached = self.data.read().await;
        if let Some(ref data) = *cached {
            if self.is_fresh(data.last_updated) {
                return Some(data.clone());
            }
        }
        drop(cached);
        self.load_from_disk().await
    }

    fn is_fresh(&self, last_updated: i64) -> bool {
        if self.cache_ttl_secs == 0 { return true; }
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        now - last_updated < self.cache_ttl_secs as i64
    }

    async fn load_from_disk(&self) -> Option<GalleryData> {
        if !self.data_path.exists() { return None; }
        match fs::read_to_string(&self.data_path) {
            Ok(content) => match serde_json::from_str::<GalleryData>(&content) {
                Ok(data) => {
                    *self.data.write().await = Some(data.clone());
                    Some(data)
                }
                Err(e) => {
                    eprintln!("Failed to parse gallery.json: {}", e);
                    None
                }
            },
            Err(e) => {
                eprintln!("Failed to read gallery.json: {}", e);
                None
            }
        }
    }

    pub async fn save(&self, data: &GalleryData) -> crate::Result<()> {
        if let Some(parent) = self.data_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let content = serde_json::to_string_pretty(data)?;
        crate::fs_util::atomic_write(&self.data_path, &content)?;
        *self.data.write().await = Some(data.clone());
        Ok(())
    }

    pub async fn invalidate_cache(&self) {
        *self.data.write().await = None;
    }

    pub async fn add_image_to_album(&self, slug: &str, url: &str, width: u32, height: u32) -> crate::Result<bool> {
        let mut data = match self.load().await {
            Some(d) => d,
            None => return Ok(false),
        };
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let idx = data.images.len();
        data.images.push(GalleryImage {
            url: url.to_string(),
            game: slug.to_string(),
            width,
            height,
            modified: now,
            index: idx,
        });
        if let Some(indices) = data.album_images.get_mut(slug) {
            indices.push(idx);
        } else {
            data.album_images.insert(slug.to_string(), vec![idx]);
        }
        if let Some(album) = data.albums.iter_mut().find(|a| a.slug == slug) {
            album.image_count += 1;
        }
        self.save(&data).await?;
        Ok(true)
    }

    pub async fn get_albums(&self) -> Vec<GalleryAlbum> {
        self.load()
            .await
            .map(|d| d.albums)
            .unwrap_or_default()
    }

    pub async fn get_all_images(&self) -> Vec<GalleryImage> {
        self.load()
            .await
            .map(|mut d| {
                let mut rng = rand::thread_rng();
                d.images.shuffle(&mut rng);
                d.images
            })
            .unwrap_or_default()
    }

    pub async fn get_album_images(&self, slug: &str) -> Vec<GalleryImage> {
        self.load()
            .await
            .and_then(|d| {
                d.album_images.get(slug).map(|indices| {
                    let imgs: Vec<GalleryImage> = indices.iter().filter_map(|&i| d.images.get(i).cloned()).collect();
                    imgs
                })
            })
            .unwrap_or_default()
    }

    pub async fn get_latest_images(&self, limit: usize) -> Vec<GalleryImage> {
        self.load()
            .await
            .map(|mut d| {
                let mut rng = rand::thread_rng();
                d.images.shuffle(&mut rng);
                let end = d.images.len();
                let start = end.saturating_sub(limit);
                d.images[start..end].to_vec()
            })
            .unwrap_or_default()
    }

    pub async fn delete_image(&self, image_url: &str) -> crate::Result<bool> {
        let mut data = match self.load().await {
            Some(d) => d,
            None => return Ok(false),
        };
        let _original_len = data.images.len();
        
        // Find the index being removed
        let removed_idx = data.images.iter().position(|img| img.url == image_url);
        match removed_idx {
            None => return Ok(false),
            Some(idx) => {
                data.images.remove(idx);
                
                // Rebuild all album_images indices: shift down any index > removed_idx, drop the removed one
                for indices in data.album_images.values_mut() {
                    let mut new_indices = Vec::new();
                    for &i in indices.iter() {
                        if i == idx {
                            continue; // skip removed image
                        } else if i > idx {
                            new_indices.push(i - 1); // shift down
                        } else {
                            new_indices.push(i); // before removed, no change
                        }
                    }
                    *indices = new_indices;
                }
                
                for album in data.albums.iter_mut() {
                    if let Some(indices) = data.album_images.get(&album.slug) {
                        album.image_count = indices.len();
                    }
                }
                self.save(&data).await?;
                Ok(true)
            }
        }
    }

    pub async fn rename_image(&self, old_url: &str, new_url: &str) -> crate::Result<bool> {
        let mut data = match self.load().await {
            Some(d) => d,
            None => return Ok(false),
        };
        let mut found = false;
        for img in data.images.iter_mut() {
            if img.url == old_url {
                img.url = new_url.to_string();
                found = true;
                break;
            }
        }
        if !found {
            return Ok(false);
        }
        self.save(&data).await?;
        Ok(true)
    }

    pub async fn rename_album(&self, old_slug: &str, new_name: &str) -> crate::Result<bool> {
        let mut data = match self.load().await {
            Some(d) => d,
            None => return Ok(false),
        };
        let new_slug = new_name.trim().to_string();
        if new_slug.is_empty() { return Ok(false); }
        let album = match data.albums.iter_mut().find(|a| a.slug == old_slug) {
            Some(a) => a,
            None => return Ok(false),
        };
        album.name = new_name.to_string();
        if old_slug != new_slug {
            if let Some(imgs) = data.album_images.remove(old_slug) {
                data.album_images.insert(new_slug.clone(), imgs);
            }
            album.slug = new_slug.clone();
        }
        self.save(&data).await?;
        Ok(true)
    }

    pub async fn delete_album(&self, slug: &str) -> crate::Result<bool> {
        let mut data = match self.load().await {
            Some(d) => d,
            None => return Ok(false),
        };
        let original_len = data.albums.len();
        data.albums.retain(|a| a.slug != slug);
        if data.albums.len() == original_len {
            return Ok(false);
        }
        if let Some(indices) = data.album_images.remove(slug) {
            let remaining: Vec<usize> = (0..data.images.len()).filter(|i| !indices.contains(i)).collect();
            let mut new_images = Vec::new();
            for &idx in &remaining {
                if let Some(img) = data.images.get(idx).cloned() {
                    new_images.push(img);
                }
            }
            data.images = new_images;
            for new_indices in data.album_images.values_mut() {
                let old_indices: Vec<usize> = new_indices.clone();
                *new_indices = old_indices.iter().filter_map(|&old_idx| {
                    remaining.iter().position(|&r| r == old_idx)
                }).collect();
            }
        }
        self.save(&data).await?;
        Ok(true)
    }

    pub async fn create_album(&self, name: &str) -> crate::Result<bool> {
        let mut data = match self.load().await {
            Some(d) => d,
            None => return Ok(false),
        };
        let slug = name.trim().to_string();
        if slug.is_empty() { return Ok(false); }
        if data.albums.iter().any(|a| a.slug == slug) {
            return Ok(false);
        }
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        data.albums.push(GalleryAlbum {
            slug: slug.clone(),
            name: name.to_string(),
            description: String::new(),
            image_count: 0,
            created_at: now,
        });
        data.album_images.insert(slug, Vec::new());
        self.save(&data).await?;
        Ok(true)
    }

    pub async fn get_album_cover(&self, slug: &str) -> Option<String> {
        self.load().await.and_then(|d| {
            d.album_images.get(slug).and_then(|indices| {
                indices.first().and_then(|&i| d.images.get(i).map(|img| img.url.clone()))
            })
        })
    }

    pub fn get_cached_size(&self) -> String {
        let bytes = self.read_size_cache();
        Self::format_size(bytes)
    }

    pub fn refresh_gallery_size(config: &crate::config::Config, size_path: &Path, data_dir: &Path) -> String {
        let mut total_bytes: u64 = 0;
        for dir_cfg in &config.gallery.dirs {
            total_bytes += Self::dir_size(&PathBuf::from(&dir_cfg.path));
        }
        let uploads_dir = data_dir.join("gallery-uploads");
        if uploads_dir.exists() {
            total_bytes += Self::dir_size(&uploads_dir);
        }
        let _ = fs::write(size_path, total_bytes.to_string());
        Self::format_size(total_bytes)
    }

    pub fn add_size(&self, file_size: u64) {
        let current = self.read_size_cache();
        let new_total = current + file_size;
        let _ = fs::write(&self.size_path, new_total.to_string());
    }

    pub fn size_path(&self) -> PathBuf {
        self.size_path.clone()
    }

    fn read_size_cache(&self) -> u64 {
        fs::read_to_string(&self.size_path)
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0)
    }

    fn format_size(total_bytes: u64) -> String {
        if total_bytes == 0 { return "--".to_string(); }
        const KB: u64 = 1024;
        const MB: u64 = KB * 1024;
        const GB: u64 = MB * 1024;
        if total_bytes >= GB {
            format!("{:.2} GB", total_bytes as f64 / GB as f64)
        } else if total_bytes >= MB {
            format!("{:.1} MB", total_bytes as f64 / MB as f64)
        } else {
            format!("{} KB", total_bytes / KB)
        }
    }

    fn dir_size(path: &Path) -> u64 {
        let mut size: u64 = 0;
        if let Ok(entries) = fs::read_dir(path) {
            for entry in entries.flatten() {
                if let Ok(file_type) = entry.file_type() {
                    if file_type.is_file() {
                        if let Ok(metadata) = entry.metadata() {
                            size += metadata.len();
                        }
                    } else if file_type.is_dir() {
                        size += Self::dir_size(&entry.path());
                    }
                }
            }
        }
        size
    }
}
