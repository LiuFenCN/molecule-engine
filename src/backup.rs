use anyhow::{Context, Result};
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::ZipArchive;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupInfo {
    pub filename: String,
    pub size: u64,
    pub created: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum BackupStatusKind {
    Idle,
    Running,
    Done,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupProgress {
    pub status: BackupStatusKind,
    pub current_item: String,
    pub processed: usize,
    pub total: usize,
    pub message: String,
    pub filename: Option<String>,
    pub error: Option<String>,
}

impl Default for BackupProgress {
    fn default() -> Self {
        Self {
            status: BackupStatusKind::Idle,
            current_item: String::new(),
            processed: 0,
            total: 0,
            message: String::new(),
            filename: None,
            error: None,
        }
    }
}

pub struct BackupService {
    backup_dir: PathBuf,
    project_root: PathBuf,
}

impl BackupService {
    pub fn new(project_root: &Path) -> Self {
        let backup_dir = project_root.join("data").join("backups");
        Self {
            backup_dir,
            project_root: project_root.to_path_buf(),
        }
    }

    pub fn list_backups(&self) -> Result<Vec<BackupInfo>> {
        let mut backups = Vec::new();

        if self.backup_dir.exists() {
            for entry in fs::read_dir(&self.backup_dir)? {
                let entry = entry?;
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) == Some("zip") {
                    let metadata = fs::metadata(&path)?;
                    let filename = path
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_string();
                    let created = metadata
                        .modified()
                        .ok()
                        .and_then(|t| {
                            let dt: chrono::DateTime<Local> = t.into();
                            Some(dt.format("%Y-%m-%d %H:%M:%S").to_string())
                        })
                        .unwrap_or_default();

                    backups.push(BackupInfo {
                        filename,
                        size: metadata.len(),
                        created,
                    });
                }
            }
        }

        backups.sort_by(|a, b| b.filename.cmp(&a.filename));
        Ok(backups)
    }

    fn collect_files(&self) -> Vec<(PathBuf, String)> {
        let mut files = Vec::new();
        let data_dir = self.project_root.join("data");
        let content_dir = self.project_root.join("content");
        let navcathi_index = self
            .project_root
            .join("public")
            .join("navcathi")
            .join("index")
            .join("all.json");

        if data_dir.exists() {
            let backup_dir = self.backup_dir.clone();
            for entry in WalkDir::new(&data_dir).into_iter().filter_map(|e| e.ok()) {
                let path = entry.path();
                // 不把 backups 目录本身打进备份：否则第 N 份备份会包含前面所有 zip，
                // 体积指数增长（data/backups 就在 data 下面）。
                if path.starts_with(&backup_dir) {
                    continue;
                }
                if path.is_file() {
                    let rel = path.strip_prefix(&self.project_root)
                        .unwrap_or(path)
                        .to_string_lossy()
                        .to_string();
                    files.push((path.to_path_buf(), rel));
                }
            }
        }
        if content_dir.exists() {
            for entry in WalkDir::new(&content_dir).into_iter().filter_map(|e| e.ok()) {
                let path = entry.path();
                if path.is_file() {
                    let rel = path.strip_prefix(&self.project_root)
                        .unwrap_or(path)
                        .to_string_lossy()
                        .to_string();
                    files.push((path.to_path_buf(), rel));
                }
            }
        }
        if navcathi_index.exists() {
            let rel = "public/navcathi/index/all.json".to_string();
            files.push((navcathi_index, rel));
        }
        files
    }

    pub fn create_backup_with_progress<F>(&self, name: Option<&str>, mut progress_cb: F) -> Result<String>
    where
        F: FnMut(&BackupProgress),
    {
        let timestamp = Local::now().format("%Y%m%d_%H%M%S");
        let filename = match name {
            Some(n) => format!("{}_{}.zip", n, timestamp),
            None => format!("auto_{}.zip", timestamp),
        };
        let zip_path = self.backup_dir.join(&filename);

        fs::create_dir_all(&self.backup_dir)
            .context("Failed to create backup directory")?;

        let files = self.collect_files();
        let total = files.len();

        let mut progress = BackupProgress {
            status: BackupStatusKind::Running,
            current_item: String::new(),
            processed: 0,
            total,
            message: format!("准备备份 {} 个文件", total),
            filename: None,
            error: None,
        };
        progress_cb(&progress);

        let file = fs::File::create(&zip_path).context("Failed to create zip file")?;
        let mut zip = zip::ZipWriter::new(file);
        let options = SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .compression_level(Some(6));

        for (i, (path, rel)) in files.iter().enumerate() {
            progress.current_item = rel.clone();
            progress.processed = i;
            progress.message = format!("正在备份 ({}/{})", i + 1, total);
            progress_cb(&progress);

            if path.is_file() {
                zip.start_file(rel, options)?;
                let mut f = fs::File::open(path)?;
                let mut contents = Vec::new();
                f.read_to_end(&mut contents)?;
                zip.write_all(&contents)?;
            }
        }

        zip.finish()?;

        progress.status = BackupStatusKind::Done;
        progress.processed = total;
        progress.message = "备份完成".to_string();
        progress.filename = Some(filename.clone());
        progress_cb(&progress);

        tracing::info!("Backup created: {}", filename);
        Ok(filename)
    }

    pub fn create_backup(&self, name: Option<&str>) -> Result<String> {
        self.create_backup_with_progress(name, |_| {})
    }

    pub fn delete_backup(&self, filename: &str) -> Result<()> {
        let path = match crate::fs_util::safe_child(&self.backup_dir, filename) {
            Some(p) => p,
            None => anyhow::bail!("非法的备份文件名：{}", filename),
        };
        if path.exists() {
            fs::remove_file(&path)?;
            tracing::info!("Backup deleted: {}", filename);
        }
        Ok(())
    }

    pub fn get_backup_path(&self, filename: &str) -> Option<PathBuf> {
        crate::fs_util::safe_child(&self.backup_dir, filename)
    }

    pub fn restore_from_backup(&self, filename: &str) -> Result<()> {
        let zip_path = match crate::fs_util::safe_child(&self.backup_dir, filename) {
            Some(p) => p,
            None => anyhow::bail!("非法的备份文件名：{}", filename),
        };
        if !zip_path.exists() {
            anyhow::bail!("Backup file not found: {}", filename);
        }

        let file = fs::File::open(&zip_path).context("Failed to open backup file")?;
        let mut archive =
            ZipArchive::new(file).context("Failed to read zip archive")?;

        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            let outpath = self.project_root.join(entry.mangled_name());

            if entry.is_dir() {
                fs::create_dir_all(&outpath)?;
            } else {
                if let Some(parent) = outpath.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut outfile = fs::File::create(&outpath)?;
                std::io::copy(&mut entry, &mut outfile)?;
            }
        }

        tracing::info!("Backup restored: {}", filename);
        Ok(())
    }
}
