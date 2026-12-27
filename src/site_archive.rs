//! 站点级导出 / 导入归档。
//!
//! 一个导出包是一个与具体存储格式无关的 zip：
//! - `molecule-site.json`：站点配置与清单；
//! - `site/content/`：该站点的内容目录（Markdown、JSON、静态资源等原样保留）；
//! - `site/data/`：该站点的运行数据目录（SQLite 通过 VACUUM INTO 生成一致快照）；
//! - `shared/users.json`：全局管理员账号（可选）；
//! - `site/public/navcathi/index/all.json`：导航站数据（可选）。
//!
//! 导入端只按目录结构恢复，不对站点数据内部结构做模板级假设，
//! 因此博客、导航、论坛以及未来模板站点都可以复用同一套备份 / 迁移流程。

use crate::config::SiteEntry;
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::Connection;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::ZipArchive;

pub const MANIFEST_NAME: &str = "molecule-site.json";
pub const ARCHIVE_FORMAT: &str = "molecule-site";
pub const ARCHIVE_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchivedSite {
    pub id: String,
    #[serde(default)]
    pub domain: String,
    #[serde(default)]
    pub default: bool,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub content_dir: String,
    #[serde(default)]
    pub theme: String,
    #[serde(default)]
    pub themes_dir: String,
    #[serde(default)]
    pub spa_dir: Option<String>,
    #[serde(default)]
    pub template: String,
    #[serde(default)]
    pub admin_enabled: Option<bool>,
    #[serde(default)]
    pub social: HashMap<String, String>,
}

impl ArchivedSite {
    pub fn from_site(site: &SiteEntry) -> Self {
        Self {
            id: site.id.clone(),
            domain: site.domain.clone(),
            default: site.default,
            title: site.title.clone(),
            description: site.description.clone(),
            url: site.url.clone(),
            author: site.author.clone(),
            language: site.language.clone(),
            content_dir: path_to_slash(&site.content_dir),
            theme: site.theme.clone(),
            themes_dir: path_to_slash(&site.themes_dir),
            spa_dir: site.spa_dir.as_ref().map(|p| path_to_slash(p)),
            template: site.template.clone(),
            admin_enabled: site.admin_enabled,
            social: site.social.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteArchiveManifest {
    pub format: String,
    pub version: u32,
    pub created_at: String,
    pub site: ArchivedSite,
    #[serde(default)]
    pub includes_data: bool,
    #[serde(default)]
    pub includes_shared_users: bool,
    #[serde(default)]
    pub includes_nav_data: bool,
}

#[derive(Debug, Clone)]
pub struct SiteArchiveInspection {
    pub manifest: SiteArchiveManifest,
    pub zip_size: u64,
    pub entry_count: usize,
    /// 包里 shared/users.json 的有效用户数（0 表示未包含或为空）
    pub shared_users_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct SiteExportResult {
    pub output: String,
    pub size: u64,
    pub content_files: usize,
    pub data_files: usize,
    pub includes_shared_users: bool,
    pub includes_nav_data: bool,
}

#[derive(Debug, Clone, Default)]
pub struct SiteImportOptions {
    pub target_id: Option<String>,
    pub target_domain: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SiteImportApplied {
    pub site_id: String,
    pub domain: String,
    pub title: String,
    pub description: String,
    pub template: String,
    pub content_dir: String,
    pub is_default: bool,
    pub content_files: usize,
    pub data_files: usize,
    pub nav_data_restored: bool,
    pub shared_users_restored: bool,
    pub local_users_count: usize,
    pub admin_usernames: Vec<String>,
    pub setup_completed: bool,
}

fn path_to_slash(path: &Path) -> String {
    path.components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str().map(|s| s.to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

pub fn valid_site_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 32
        && id
            .chars()
            .next()
            .map(|c| c.is_ascii_alphanumeric())
            .unwrap_or(false)
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn valid_template_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name != "."
        && name != ".."
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn safe_rel_path(raw: &str) -> Option<PathBuf> {
    if raw.is_empty() || raw.contains('\0') || raw.contains('\\') || raw.starts_with('/') {
        return None;
    }
    let mut out = PathBuf::new();
    for part in raw.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part.contains(':') {
            return None;
        }
        out.push(part);
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

fn unique_temp_dir(prefix: &str) -> PathBuf {
    let stamp = chrono::Utc::now()
        .timestamp_nanos_opt()
        .unwrap_or_else(|| chrono::Utc::now().timestamp_micros());
    std::env::temp_dir().join(format!("{prefix}-{}-{stamp}", std::process::id()))
}

struct TempGuard(PathBuf);
impl Drop for TempGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn is_sidecar_file(name: &str) -> bool {
    name.ends_with(".db-wal")
        || name.ends_with(".db-shm")
        || name.ends_with(".db-journal")
        || name.ends_with(".sqlite-wal")
        || name.ends_with(".sqlite-shm")
        || name.ends_with(".sqlite-journal")
}

fn is_sqlite_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    let lower = name.to_ascii_lowercase();
    (lower.ends_with(".db") || lower.ends_with(".sqlite") || lower.ends_with(".sqlite3"))
        && !is_sidecar_file(&lower)
}

/// 列出目录下要打包的文件，返回 (绝对/源路径, 相对路径)。
fn collect_files(base: &Path, skip_top_dirs: &[&str], skip_names: &[&str]) -> Result<Vec<(PathBuf, String)>> {
    if !base.exists() {
        return Ok(Vec::new());
    }
    let skip_top: HashSet<&str> = skip_top_dirs.iter().copied().collect();
    let skip_names: HashSet<&str> = skip_names.iter().copied().collect();
    let mut out = Vec::new();
    for entry in WalkDir::new(base).follow_links(false).into_iter().filter_entry(|e| {
        if e.depth() == 0 {
            return true;
        }
        let rel = e.path().strip_prefix(base).unwrap_or(e.path());
        if let Some(first) = rel.components().next().and_then(|c| c.as_os_str().to_str()) {
            if e.depth() == 1 && skip_top.contains(first) {
                return false;
            }
        }
        true
    }) {
        let entry = entry?;
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path().to_path_buf();
        let rel = path
            .strip_prefix(base)
            .map_err(|_| Error::Validation("文件路径不在站点目录内".to_string()))?;
        let rel_str = path_to_slash(rel);
        if rel_str.is_empty() {
            continue;
        }
        let file_name = rel
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        if is_sidecar_file(&file_name.to_lowercase()) {
            continue;
        }
        if skip_names.contains(file_name) || file_name.starts_with("users.json.bak") {
            continue;
        }
        if rel_str.split('/').any(|seg| seg == ".tmp" || seg == ".cache") {
            continue;
        }
        out.push((path, rel_str));
    }
    out.sort_by(|a, b| a.1.cmp(&b.1));
    Ok(out)
}

async fn snapshot_sqlite(src: &Path, dst: &Path) -> Result<()> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    if dst.exists() {
        let _ = fs::remove_file(dst);
    }
    let opts = SqliteConnectOptions::new()
        .filename(src)
        .create_if_missing(false)
        .busy_timeout(Duration::from_secs(10));
    let mut conn = SqliteConnection::connect_with(&opts).await.map_err(|e| {
        Error::Database(format!("连接 SQLite 失败 {}: {e}", src.display()))
    })?;
    let dst_sql = dst.to_string_lossy().replace('\'', "''");
    sqlx::query(&format!("VACUUM INTO '{dst_sql}'"))
        .execute(&mut conn)
        .await
        .map_err(|e| Error::Database(format!("SQLite 快照失败 {}: {e}", src.display())))?;
    let _ = conn.close().await;
    Ok(())
}

fn copy_file_into_zip(
    zip: &mut zip::ZipWriter<fs::File>,
    entry_name: &str,
    src: &Path,
    options: SimpleFileOptions,
) -> Result<()> {
    zip.start_file(entry_name, options)?;
    let mut f = fs::File::open(src)?;
    std::io::copy(&mut f, zip)?;
    Ok(())
}

pub fn default_export_filename(site_id: &str) -> String {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    format!("{site_id}-site-{stamp}.zip")
}

/// 导出一个站点为可移植 zip（包含 SQLite 一致快照）。
pub async fn export_site(
    root: &Path,
    site: &SiteEntry,
    output: &Path,
    include_users: bool,
) -> Result<SiteExportResult> {
    if !valid_site_id(&site.id) {
        return Err(Error::Validation(format!("站点 id 不合法: {}", site.id)));
    }
    if !valid_template_name(&site.template) {
        return Err(Error::Validation(format!("模板名不合法: {}", site.template)));
    }
    let content_src = if site.content_dir.is_absolute() {
        site.content_dir.clone()
    } else {
        root.join(&site.content_dir)
    };
    let data_src = if site.default {
        root.join("data")
    } else {
        root.join("data").join("sites").join(&site.id)
    };

    let skip_data_top: Vec<&str> = if site.default {
        vec!["cache", "backups", "sites"]
    } else {
        vec!["cache", "backups"]
    };
    let skip_data_names: Vec<&str> = if site.default {
        vec!["users.json"]
    } else {
        vec![]
    };

    let content_files = collect_files(&content_src, &[], &[])?;
    let data_files = collect_files(&data_src, &skip_data_top, &skip_data_names)?;

    let tmp = unique_temp_dir("molecule-export");
    let _guard = TempGuard(tmp.clone());
    fs::create_dir_all(&tmp)?;

    // SQLite 逐个生成一致快照，zip 中只放快照，不带 -wal/-shm。
    let mut data_entries: Vec<(PathBuf, String)> = Vec::with_capacity(data_files.len());
    let mut db_cache: HashMap<PathBuf, PathBuf> = HashMap::new();
    for (src, rel) in &data_files {
        if is_sqlite_file(src) {
            let snap = tmp.join("snap").join(rel);
            snapshot_sqlite(src, &snap).await?;
            db_cache.insert(src.clone(), snap.clone());
            data_entries.push((snap, rel.clone()));
        } else {
            data_entries.push((src.clone(), rel.clone()));
        }
    }

    let nav_src = root.join("public").join("navcathi").join("index").join("all.json");
    let nav_data = site.template == "nav" && nav_src.is_file();
    let shared_users_path = root.join("data").join("users.json");
    let shared_users = include_users && shared_users_path.is_file();

    let manifest = SiteArchiveManifest {
        format: ARCHIVE_FORMAT.to_string(),
        version: ARCHIVE_VERSION,
        created_at: chrono::Local::now().to_rfc3339(),
        site: ArchivedSite::from_site(site),
        includes_data: !data_entries.is_empty(),
        includes_shared_users: shared_users,
        includes_nav_data: nav_data,
    };
    let manifest_json = serde_json::to_string_pretty(&manifest)?;

    if let Some(parent) = output.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let out_file = fs::File::create(output)?;
    let mut zip = zip::ZipWriter::new(out_file);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(6));

    zip.start_file(MANIFEST_NAME, options)?;
    zip.write_all(manifest_json.as_bytes())?;

    for (src, rel) in &content_files {
        let entry_name = format!("site/content/{rel}");
        copy_file_into_zip(&mut zip, &entry_name, src, options)?;
    }
    for (src, rel) in &data_entries {
        let entry_name = format!("site/data/{rel}");
        copy_file_into_zip(&mut zip, &entry_name, src, options)?;
    }
    if nav_data {
        copy_file_into_zip(
            &mut zip,
            "site/public/navcathi/index/all.json",
            &nav_src,
            options,
        )?;
    }
    if shared_users {
        copy_file_into_zip(&mut zip, "shared/users.json", &shared_users_path, options)?;
    }
    zip.finish()?;

    let size = fs::metadata(output).map(|m| m.len()).unwrap_or(0);
    Ok(SiteExportResult {
        output: output.to_string_lossy().to_string(),
        size,
        content_files: content_files.len(),
        data_files: data_entries.len(),
        includes_shared_users: shared_users,
        includes_nav_data: nav_data,
    })
}

/// 只读取 manifest，不落盘解压。
pub fn inspect_site_archive(zip_path: &Path) -> Result<SiteArchiveInspection> {
    let meta = fs::metadata(zip_path)?;
    let file = fs::File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| Error::Validation(format!("不是有效的 zip 压缩包: {e}")))?;
    let manifest = {
        let mut entry = archive
            .by_name(MANIFEST_NAME)
            .map_err(|_| Error::Validation("压缩包缺少 molecule-site.json，可能不是分子引擎导出的站点包".to_string()))?;
        if entry.size() > 1024 * 1024 {
            return Err(Error::Validation("站点包清单文件异常过大".to_string()));
        }
        let mut raw = String::new();
        entry
            .read_to_string(&mut raw)
            .map_err(|e| Error::Validation(format!("读取站点包清单失败: {e}")))?;
        serde_json::from_str::<SiteArchiveManifest>(&raw)
            .map_err(|e| Error::Validation(format!("站点包清单格式错误: {e}")))?
    };
    if manifest.format != ARCHIVE_FORMAT {
        return Err(Error::Validation(format!(
            "不支持的站点包格式: {}",
            manifest.format
        )));
    }
    if manifest.version > ARCHIVE_VERSION {
        return Err(Error::Validation(format!(
            "站点包版本 {} 高于当前引擎支持的版本 {}，请升级引擎后再导入",
            manifest.version, ARCHIVE_VERSION
        )));
    }
    if !valid_site_id(&manifest.site.id) {
        return Err(Error::Validation("站点包里的站点 id 不合法".to_string()));
    }
    if !valid_template_name(&manifest.site.template) {
        return Err(Error::Validation("站点包里的模板名不合法".to_string()));
    }
    if !manifest.site.content_dir.trim().is_empty()
        && safe_rel_path(&manifest.site.content_dir).is_none()
    {
        return Err(Error::Validation("站点包里的内容目录路径不合法".to_string()));
    }
    let mut shared_users_count = 0usize;
    if let Ok(mut entry) = archive.by_name("shared/users.json") {
        if entry.size() <= 8 * 1024 * 1024 {
            let mut raw = String::new();
            if entry.read_to_string(&mut raw).is_ok() {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                    shared_users_count = val
                        .get("users")
                        .and_then(|u| u.as_array())
                        .map(|arr| arr.len())
                        .unwrap_or(0);
                }
            }
        }
    }
    Ok(SiteArchiveInspection {
        manifest,
        zip_size: meta.len(),
        entry_count: archive.len(),
        shared_users_count,
    })
}

fn read_users_summary(path: &Path) -> (usize, Vec<String>) {
    let Ok(raw) = fs::read_to_string(path) else {
        return (0, Vec::new());
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return (0, Vec::new());
    };
    let users = val
        .get("users")
        .and_then(|u| u.as_array())
        .cloned()
        .unwrap_or_default();
    let admins = users
        .iter()
        .filter(|u| {
            u.get("role")
                .and_then(|r| r.as_str())
                .map(|r| r.eq_ignore_ascii_case("admin"))
                .unwrap_or(false)
        })
        .filter_map(|u| u.get("username").and_then(|n| n.as_str()).map(|s| s.to_string()))
        .collect();
    (users.len(), admins)
}

fn extract_site_archive(zip_path: &Path, staging: &Path) -> Result<()> {
    let file = fs::File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| Error::Validation(format!("不是有效的 zip 压缩包: {e}")))?;
    let mut total: u64 = 0;
    const MAX_TOTAL: u64 = 4 * 1024 * 1024 * 1024;
    const MAX_ENTRY: u64 = 1024 * 1024 * 1024;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let raw_name = entry.name().to_string();
        if raw_name == MANIFEST_NAME {
            continue;
        }
        let Some(rel) = safe_rel_path(&raw_name) else {
            return Err(Error::Validation(format!(
                "压缩包包含非法路径: {raw_name}"
            )));
        };
        let rel_str = path_to_slash(&rel);
        if !(rel_str.starts_with("site/content/")
            || rel_str.starts_with("site/data/")
            || rel_str == "site/public/navcathi/index/all.json"
            || rel_str == "shared/users.json")
        {
            continue;
        }
        if entry.is_dir() {
            continue;
        }
        if entry
            .unix_mode()
            .map(|m| m & 0o170000 == 0o120000)
            .unwrap_or(false)
        {
            return Err(Error::Validation("压缩包包含符号链接，已拒绝导入".to_string()));
        }
        let size = entry.size();
        if size > MAX_ENTRY {
            return Err(Error::Validation(format!("压缩包内单个文件过大: {raw_name}")));
        }
        total = total.saturating_add(size);
        if total > MAX_TOTAL {
            return Err(Error::Validation("压缩包解压后体积超过限制".to_string()));
        }
        let out_path = staging.join(&rel);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = fs::File::create(&out_path)?;
        std::io::copy(&mut entry, &mut out)?;
    }
    Ok(())
}

fn copy_tree(
    src: &Path,
    dst: &Path,
    remove_db_sidecars: bool,
    skip_root_names: &[&str],
) -> Result<usize> {
    if !src.exists() {
        return Ok(0);
    }
    let skip_root: HashSet<&str> = skip_root_names.iter().copied().collect();
    let mut count = 0usize;
    for entry in WalkDir::new(src).into_iter() {
        let entry = entry?;
        let rel = entry
            .path()
            .strip_prefix(src)
            .map_err(|_| Error::Validation("导入路径异常".to_string()))?;
        if entry.file_type().is_file() && skip_root.contains(&path_to_slash(rel).as_str()) {
            continue;
        }
        let target = dst.join(rel);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&target)?;
            continue;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        if remove_db_sidecars && is_sqlite_file(&target) {
            let _ = fs::remove_file(format!("{}-wal", target.display()));
            let _ = fs::remove_file(format!("{}-shm", target.display()));
            let _ = fs::remove_file(format!("{}-journal", target.display()));
        }
        fs::copy(entry.path(), &target)?;
        count += 1;
    }
    Ok(count)
}

fn make_social_inline_table(social: &HashMap<String, String>) -> toml_edit::Item {
    let mut it = toml_edit::InlineTable::new();
    for (k, v) in social {
        it.insert(k, toml_edit::Value::from(v.clone()));
    }
    toml_edit::Item::Value(toml_edit::Value::InlineTable(it))
}

fn build_imported_site_table(
    site_id: &str,
    domain: &str,
    is_default: bool,
    site: &ArchivedSite,
    content_dir: &str,
) -> toml_edit::Table {
    use toml_edit::{value, Table};
    let mut t = Table::new();
    t["id"] = value(site_id);
    t["domain"] = value(domain);
    t["default"] = value(is_default);
    t["title"] = value(site.title.trim());
    t["description"] = value(site.description.trim());
    t["url"] = value(site.url.trim());
    t["author"] = value(site.author.trim());
    t["language"] = value(if site.language.trim().is_empty() {
        "zh-CN"
    } else {
        site.language.trim()
    });
    t["content_dir"] = value(content_dir);
    t["theme"] = value(if site.theme.trim().is_empty() {
        "suya"
    } else {
        site.theme.trim()
    });
    t["themes_dir"] = value(if site.themes_dir.trim().is_empty() {
        "themes"
    } else {
        site.themes_dir.trim()
    });
    t["template"] = value(site.template.trim());
    // 导入后的站点默认开放管理后台，避免论坛/导航等非默认站点 /admin 被域名闸门拦成 404。
    t["admin_enabled"] = value(site.admin_enabled.unwrap_or(true));
    if let Some(spa_dir) = &site.spa_dir {
        if !spa_dir.trim().is_empty() {
            t["spa_dir"] = value(spa_dir.trim());
        }
    }
    if !site.social.is_empty() {
        t["social"] = make_social_inline_table(&site.social);
    }
    t
}

fn build_legacy_site_table(cfg: &crate::Config) -> toml_edit::Table {
    let site = ArchivedSite {
        id: "default".to_string(),
        domain: String::new(),
        default: true,
        title: cfg.site.title.clone(),
        description: cfg.site.description.clone(),
        url: cfg.site.url.clone(),
        author: cfg.site.author.clone(),
        language: cfg.site.language.clone(),
        content_dir: path_to_slash(&cfg.build.content_dir),
        theme: cfg.theme.active.clone(),
        themes_dir: path_to_slash(&cfg.theme.themes_dir),
        spa_dir: None,
        template: "blog".to_string(),
        admin_enabled: None,
        social: cfg.site.social.clone(),
    };
    let cd = if site.content_dir.trim().is_empty() {
        "content".to_string()
    } else {
        site.content_dir.clone()
    };
    build_imported_site_table("default", "", true, &site, &cd)
}

/// 单站点导入的失败回滚：写入前快照受影响的配置/目录/文件，Drop 时若未 commit 自动还原。
struct SiteMutationGuard {
    backup_dir: PathBuf,
    config_path: PathBuf,
    config_backup: PathBuf,
    content_target: PathBuf,
    content_backup: Option<PathBuf>,
    data_target: PathBuf,
    data_backup: Option<PathBuf>,
    data_is_root_data: bool,
    nav_target: PathBuf,
    nav_backup: Option<PathBuf>,
    users_target: PathBuf,
    users_backup: Option<PathBuf>,
    committed: bool,
}

impl SiteMutationGuard {
    fn new(
        _root: &Path,
        config_path: &Path,
        content_target: &Path,
        data_target: &Path,
        nav_target: &Path,
        users_target: &Path,
        data_is_root_data: bool,
    ) -> Result<Self> {
        let backup_dir = unique_temp_dir("molecule-site-import-backup");
        fs::create_dir_all(&backup_dir)?;
        let config_backup = backup_dir.join("config.toml");
        fs::copy(config_path, &config_backup)?;
        let content_backup = if content_target.is_dir() {
            let bp = backup_dir.join("content");
            let _ = copy_tree(content_target, &bp, false, &[])?;
            Some(bp)
        } else {
            None
        };
        let data_backup = if data_target.is_dir() {
            let bp = backup_dir.join("data");
            if data_is_root_data {
                let _ = copy_tree(data_target, &bp, false, &["backups", "cache"])?;
            } else {
                let _ = copy_tree(data_target, &bp, false, &[])?;
            }
            Some(bp)
        } else {
            None
        };
        let nav_backup = if nav_target.is_file() {
            let bp = backup_dir.join("nav-all.json");
            fs::copy(nav_target, &bp)?;
            Some(bp)
        } else {
            None
        };
        let users_backup = if users_target.is_file() {
            let bp = backup_dir.join("users.json");
            fs::copy(users_target, &bp)?;
            Some(bp)
        } else {
            None
        };
        Ok(Self {
            backup_dir,
            config_path: config_path.to_path_buf(),
            config_backup,
            content_target: content_target.to_path_buf(),
            content_backup,
            data_target: data_target.to_path_buf(),
            data_backup,
            data_is_root_data,
            nav_target: nav_target.to_path_buf(),
            nav_backup,
            users_target: users_target.to_path_buf(),
            users_backup,
            committed: false,
        })
    }

    fn commit(&mut self) {
        self.committed = true;
        let _ = fs::remove_dir_all(&self.backup_dir);
    }

    fn restore(&self) {
        let _ = fs::copy(&self.config_backup, &self.config_path);
        if self.content_target.exists() {
            let _ = fs::remove_dir_all(&self.content_target);
        }
        if let Some(bp) = &self.content_backup {
            let _ = copy_tree(bp, &self.content_target, false, &[]);
        }
        if self.data_is_root_data {
            let _ = clear_dir_except(&self.data_target, &["backups", "cache"]);
            if let Some(bp) = &self.data_backup {
                let _ = copy_tree(bp, &self.data_target, false, &[]);
            }
        } else {
            if self.data_target.exists() {
                let _ = fs::remove_dir_all(&self.data_target);
            }
            if let Some(bp) = &self.data_backup {
                let _ = copy_tree(bp, &self.data_target, false, &[]);
            }
        }
        let _ = fs::remove_file(&self.nav_target);
        if let Some(bp) = &self.nav_backup {
            if let Some(parent) = self.nav_target.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::copy(bp, &self.nav_target);
        }
        let _ = fs::remove_file(&self.users_target);
        if let Some(bp) = &self.users_backup {
            if let Some(parent) = self.users_target.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::copy(bp, &self.users_target);
        }
    }
}

impl Drop for SiteMutationGuard {
    fn drop(&mut self) {
        if !self.committed {
            self.restore();
            let _ = fs::remove_dir_all(&self.backup_dir);
        }
    }
}

/// 应用一个站点导出包到当前实例：
/// - 未初始化实例（setup_completed=false）：恢复成默认站点，可被首次访问直接命中；
/// - 已初始化实例：追加为独立站点（默认非默认），数据放到 data/sites/<id>/。
pub fn apply_site_archive(
    root: &Path,
    config_path: &Path,
    zip_path: &Path,
    options: &SiteImportOptions,
) -> Result<SiteImportApplied> {
    let inspection = inspect_site_archive(zip_path)?;
    let manifest = inspection.manifest;
    let site = manifest.site;

    if !root
        .join("templates")
        .join(&site.template)
        .join("template.toml")
        .is_file()
    {
        return Err(Error::Validation(format!(
            "当前引擎没有模板 '{}'，请先把该模板安装到 templates/{} 再导入",
            site.template, site.template
        )));
    }

    let raw_cfg = fs::read_to_string(config_path)?;
    let cfg: crate::Config = crate::Config::from_file(config_path)?;
    let parsed: toml::Value = toml::from_str(&raw_cfg)
        .map_err(|e| Error::Config(format!("{} 解析失败: {e}", config_path.display())))?;
    let setup_completed = parsed
        .get("setup_completed")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let fresh = !setup_completed;

    let existing_sites: Vec<toml::Value> = parsed
        .get("sites")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let existing_ids: HashSet<String> = existing_sites
        .iter()
        .filter_map(|s| s.get("id").and_then(|v| v.as_str()).map(|v| v.to_string()))
        .collect();
    let existing_domains: HashSet<String> = existing_sites
        .iter()
        .filter_map(|s| s.get("domain").and_then(|v| v.as_str()).map(|v| v.to_ascii_lowercase()))
        .filter(|d| !d.is_empty())
        .collect();
    let existing_content_dirs: HashSet<String> = existing_sites
        .iter()
        .filter_map(|s| s.get("content_dir").and_then(|v| v.as_str()).map(|v| path_to_slash(Path::new(v))))
        .collect();

    let requested_id = options
        .target_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    let target_id = if fresh {
        requested_id.unwrap_or_else(|| site.id.clone())
    } else {
        requested_id.unwrap_or_else(|| site.id.clone())
    };
    if !valid_site_id(&target_id) {
        return Err(Error::Validation(format!("目标站点 id 不合法: {target_id}")));
    }
    if !fresh && existing_ids.contains(&target_id) {
        return Err(Error::Validation(format!(
            "站点 id '{}' 已存在，请指定新的站点 id",
            target_id
        )));
    }

    let mut domain = options
        .target_domain
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| site.domain.trim().to_ascii_lowercase());
    domain = domain
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_string();
    if !domain.is_empty()
        && !domain
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '*' | '_'))
    {
        return Err(Error::Validation("站点域名格式不正确".to_string()));
    }
    if !fresh && domain.is_empty() {
        return Err(Error::Validation(
            "导入到已初始化实例时必须指定域名（表单里的 target_domain / 页面的域名输入框）".to_string(),
        ));
    }
    if !domain.is_empty() && existing_domains.contains(&domain) {
        return Err(Error::Validation(format!(
            "域名 '{}' 已被现有站点占用，请指定其他域名",
            domain
        )));
    }

    let is_default = fresh;
    let content_dir = if fresh {
        safe_rel_path(site.content_dir.trim())
            .map(|_| path_to_slash(Path::new(site.content_dir.trim())))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if target_id == "main" {
                    "content".to_string()
                } else {
                    format!("content-{target_id}")
                }
            })
    } else {
        let base = format!("content-{target_id}");
        if existing_content_dirs.contains(&base) {
            format!("content-{target_id}-{}", chrono::Utc::now().timestamp())
        } else {
            base
        }
    };

    let staging = unique_temp_dir("molecule-import");
    let _guard = TempGuard(staging.clone());
    fs::create_dir_all(&staging)?;
    extract_site_archive(zip_path, &staging)?;

    // 导航站的数据文件是引擎全局共享的（public/navcathi/index/all.json），
    // 已初始化实例上再导入导航站点会覆盖现有导航配置，直接拒绝并提示走首次部署入口。
    if !fresh
        && staging
            .join("site")
            .join("public")
            .join("navcathi")
            .join("index")
            .join("all.json")
            .is_file()
    {
        return Err(Error::Validation(
            "导航站数据是引擎全局共享的，已初始化实例不能追加导航站数据包；请在首次部署页面导入，或改为导入博客/论坛站点包".to_string(),
        ));
    }

    let content_target = root.join(&content_dir);
    let data_target = if is_default {
        root.join("data")
    } else {
        root.join("data").join("sites").join(&target_id)
    };
    let nav_target_guard_path = root
        .join("public")
        .join("navcathi")
        .join("index")
        .join("all.json");
    let local_users_path = root.join("data").join("users.json");
    let mut site_guard = SiteMutationGuard::new(
        root,
        config_path,
        &content_target,
        &data_target,
        &nav_target_guard_path,
        &local_users_path,
        is_default,
    )?;
    fs::create_dir_all(&content_target)?;
    fs::create_dir_all(&data_target)?;

    let content_files = copy_tree(
        &staging.join("site").join("content"),
        &content_target,
        false,
        &[],
    )?;
    // 全局管理员账号文件 root/data/users.json 不能被站点私有 users.json 覆盖：
    // 非默认站点（例如论坛）的 users.json 是站点历史账号档案，首次导入为默认站点时
    // 先跳过它，随后单独存到 data/sites/<id>/users.json 保留。
    let (local_users_before, _) = read_users_summary(&local_users_path);
    let data_skip: &[&str] = if is_default { &["users.json"] } else { &[] };
    let mut data_files = copy_tree(
        &staging.join("site").join("data"),
        &data_target,
        true,
        data_skip,
    )?;
    if is_default {
        let staged_site_users = staging.join("site").join("data").join("users.json");
        if staged_site_users.is_file() {
            let private_dir = root.join("data").join("sites").join(&target_id);
            fs::create_dir_all(&private_dir)?;
            fs::copy(&staged_site_users, private_dir.join("users.json"))?;
            data_files += 1;
        }
    }

    let mut nav_data_restored = false;
    let nav_staged = staging
        .join("site")
        .join("public")
        .join("navcathi")
        .join("index")
        .join("all.json");
    if nav_staged.is_file() {
        let nav_target = root
            .join("public")
            .join("navcathi")
            .join("index")
            .join("all.json");
        if let Some(parent) = nav_target.parent() {
            fs::create_dir_all(parent)?;
        }
        if nav_target.is_file() {
            let backup = nav_target.with_extension(format!(
                "json.bak-import-{}",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            ));
            let _ = fs::copy(&nav_target, backup);
        }
        fs::copy(&nav_staged, &nav_target)?;
        nav_data_restored = true;
    }

    // 共享管理员账号：只在首次初始化且本地还没有任何用户时恢复，避免覆盖已有实例。
    let staged_users = staging.join("shared").join("users.json");
    let mut shared_users_restored = false;
    if fresh && local_users_before == 0 && staged_users.is_file() {
        if let Some(parent) = local_users_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let raw = fs::read(&staged_users)?;
        if let Ok(text) = std::str::from_utf8(&raw) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(text) {
                if val
                    .get("users")
                    .and_then(|u| u.as_array())
                    .map(|arr| !arr.is_empty())
                    .unwrap_or(false)
                {
                    fs::write(&local_users_path, &raw)?;
                    shared_users_restored = true;
                }
            }
        }
    }
    let (local_users_count, admin_usernames) = read_users_summary(&local_users_path);

    // 写配置前先备份原配置。
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let backup_path = config_path.with_extension(format!("toml.bak-import-{stamp}"));
    let _ = fs::copy(config_path, &backup_path);

    use toml_edit::{value, ArrayOfTables, DocumentMut, Item};
    let mut doc: DocumentMut = raw_cfg
        .parse()
        .map_err(|e| Error::Config(format!("{} 解析失败: {e}", config_path.display())))?;
    doc["setup_completed"] = value(true);
    let table = build_imported_site_table(&target_id, &domain, is_default, &site, &content_dir);
    if fresh {
        doc.as_table_mut().remove("sites");
        let mut aot = ArrayOfTables::new();
        aot.push(table);
        doc.as_table_mut().insert("sites", Item::ArrayOfTables(aot));
    } else {
        if !doc.as_table().contains_key("sites") {
            let mut aot = ArrayOfTables::new();
            aot.push(build_legacy_site_table(&cfg));
            doc.as_table_mut().insert("sites", Item::ArrayOfTables(aot));
        }
        match doc.as_table_mut().get_mut("sites") {
            Some(Item::ArrayOfTables(aot)) => aot.push(table),
            _ => {
                return Err(Error::Config(
                    "config.toml 里的 sites 不是 [[sites]] 数组表，无法追加导入站点".to_string(),
                ));
            }
        }
    }
    let config_text = doc.to_string();
    crate::fs_util::atomic_write(config_path, &config_text)?;
    site_guard.commit();

    Ok(SiteImportApplied {
        site_id: target_id,
        domain,
        title: site.title,
        description: site.description,
        template: site.template,
        content_dir,
        is_default,
        content_files,
        data_files,
        nav_data_restored,
        shared_users_restored,
        local_users_count,
        admin_usernames,
        setup_completed: true,
    })
}

/* ========================================================================== */
/* 导入预览：单站点包 / 整实例快照                                                */
/* ========================================================================== */

#[derive(Debug, Clone, Serialize)]
pub struct ArchiveConflict {
    /// error（阻止导入）或 warning（仅提示）
    pub severity: String,
    pub kind: String,
    pub value: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SitePreviewInfo {
    pub id: String,
    pub domain: String,
    pub title: String,
    pub description: String,
    pub template: String,
    pub content_dir: String,
    pub default: bool,
}

impl SitePreviewInfo {
    fn from_archived(site: &ArchivedSite, id: &str, domain: &str, content_dir: &str, is_default: bool) -> Self {
        Self {
            id: id.to_string(),
            domain: domain.to_string(),
            title: site.title.clone(),
            description: site.description.clone(),
            template: site.template.clone(),
            content_dir: content_dir.to_string(),
            default: is_default,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ArchivePreview {
    /// "site" 或 "instance"
    pub kind: String,
    pub format: String,
    pub version: u32,
    pub created_at: String,
    pub zip_size: u64,
    pub entry_count: usize,
    pub fresh: bool,
    pub setup_completed: bool,
    pub site: Option<SitePreviewInfo>,
    pub sites: Vec<SitePreviewInfo>,
    pub includes_data: bool,
    pub includes_shared_users: bool,
    pub includes_nav_data: bool,
    pub shared_users_count: usize,
    pub local_users_count: usize,
    pub local_admin_usernames: Vec<String>,
    pub existing_sites: Vec<SitePreviewInfo>,
    pub conflicts: Vec<ArchiveConflict>,
    pub can_import: bool,
    pub summary: String,
}

fn normalize_domain(raw: &str) -> String {
    raw.trim()
        .to_ascii_lowercase()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_string()
}

fn read_archive_config_state(
    config_path: &Path,
) -> Result<(bool, Vec<SiteEntry>, usize, Vec<String>)> {
    let raw_cfg = fs::read_to_string(config_path)?;
    let parsed: toml::Value = toml::from_str(&raw_cfg)
        .map_err(|e| Error::Config(format!("{} 解析失败: {e}", config_path.display())))?;
    let setup_completed = parsed
        .get("setup_completed")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let cfg = crate::Config::from_file(config_path)?;
    let sites = cfg.effective_sites();
    let users_path = config_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("data")
        .join("users.json");
    let (local_users_count, local_admin_usernames) = read_users_summary(&users_path);
    Ok((setup_completed, sites, local_users_count, local_admin_usernames))
}

fn conflict_severity(conflicts: &[ArchiveConflict]) -> bool {
    !conflicts.iter().any(|c| c.severity == "error")
}

fn push_conflict(conflicts: &mut Vec<ArchiveConflict>, severity: &str, kind: &str, value: &str, message: &str) {
    conflicts.push(ArchiveConflict {
        severity: severity.to_string(),
        kind: kind.to_string(),
        value: value.to_string(),
        message: message.to_string(),
    });
}

fn existing_site_infos(sites: &[SiteEntry]) -> Vec<SitePreviewInfo> {
    sites
        .iter()
        .map(|s| SitePreviewInfo {
            id: s.id.clone(),
            domain: s.domain.clone(),
            title: s.title.clone(),
            description: s.description.clone(),
            template: s.template.clone(),
            content_dir: path_to_slash(&s.content_dir),
            default: s.default,
        })
        .collect()
}

pub fn preview_site_archive(
    root: &Path,
    config_path: &Path,
    zip_path: &Path,
    options: &SiteImportOptions,
) -> Result<ArchivePreview> {
    let inspection = inspect_site_archive(zip_path)?;
    let manifest = inspection.manifest;
    let site = manifest.site;
    let (setup_completed, existing_sites, local_users_count, local_admin_usernames) =
        read_archive_config_state(config_path)?;
    let fresh = !setup_completed;
    let existing_ids: HashSet<String> = existing_sites.iter().map(|s| s.id.clone()).collect();
    let existing_domains: HashSet<String> = existing_sites
        .iter()
        .map(|s| normalize_domain(&s.domain))
        .filter(|d| !d.is_empty())
        .collect();

    let requested_id = options
        .target_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    let target_id = requested_id.clone().unwrap_or_else(|| site.id.clone());
    let domain = options
        .target_domain
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| normalize_domain(s))
        .unwrap_or_else(|| normalize_domain(&site.domain));

    let mut conflicts = Vec::new();
    if !root
        .join("templates")
        .join(&site.template)
        .join("template.toml")
        .is_file()
    {
        push_conflict(
            &mut conflicts,
            "error",
            "missing_template",
            &site.template,
            &format!("当前引擎缺少模板 '{}'，请先安装模板再导入", site.template),
        );
    }
    if !valid_site_id(&target_id) {
        push_conflict(
            &mut conflicts,
            "error",
            "invalid_site_id",
            &target_id,
            "目标站点 ID 不合法（只能包含字母、数字、-、_，且以字母或数字开头）",
        );
    }
    if !fresh {
        if existing_ids.contains(&target_id) {
            push_conflict(
                &mut conflicts,
                "error",
                "site_id",
                &target_id,
                &format!("站点 ID '{target_id}' 已存在，请换一个站点 ID"),
            );
        }
        if domain.is_empty() {
            push_conflict(
                &mut conflicts,
                "error",
                "domain_required",
                "",
                "导入到已初始化实例时必须填写目标域名",
            );
        } else if !domain
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '*' | '_'))
        {
            push_conflict(
                &mut conflicts,
                "error",
                "invalid_domain",
                &domain,
                "站点域名格式不正确",
            );
        } else if existing_domains.contains(&domain) {
            push_conflict(
                &mut conflicts,
                "error",
                "domain",
                &domain,
                &format!("域名 '{domain}' 已被现有站点占用，请填写其他域名"),
            );
        }
        if manifest.includes_nav_data {
            push_conflict(
                &mut conflicts,
                "error",
                "nav_global",
                "",
                "导航站数据是引擎全局共享的，已初始化实例不能追加导航站数据包；请在首次部署页面导入，或改为导入博客/论坛站点包",
            );
        }
    }
    if fresh && local_users_count > 0 {
        push_conflict(
            &mut conflicts,
            "warning",
            "local_users",
            "",
            &format!("当前实例已有 {local_users_count} 个本地管理员账号，导入不会覆盖本地账号"),
        );
    }

    let content_dir = if fresh {
        safe_rel_path(site.content_dir.trim())
            .map(|_| path_to_slash(Path::new(site.content_dir.trim())))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if target_id == "main" {
                    "content".to_string()
                } else {
                    format!("content-{target_id}")
                }
            })
    } else if existing_sites.iter().any(|s| path_to_slash(&s.content_dir) == format!("content-{target_id}")) {
        format!("content-{target_id}-{}", chrono::Utc::now().timestamp())
    } else {
        format!("content-{target_id}")
    };

    let info = SitePreviewInfo::from_archived(&site, &target_id, &domain, &content_dir, fresh);
    let can_import = conflict_severity(&conflicts);
    let summary = format!(
        "单站点包：{}（{}，模板 {}），内容目录 {}，{} 个冲突/提示",
        site.title.trim(),
        site.template,
        if manifest.includes_data { "包含站点数据" } else { "不含站点数据" },
        content_dir,
        conflicts.len()
    );
    Ok(ArchivePreview {
        kind: "site".to_string(),
        format: manifest.format,
        version: manifest.version,
        created_at: manifest.created_at,
        zip_size: inspection.zip_size,
        entry_count: inspection.entry_count,
        fresh,
        setup_completed,
        site: Some(info.clone()),
        sites: vec![info],
        includes_data: manifest.includes_data,
        includes_shared_users: manifest.includes_shared_users,
        includes_nav_data: manifest.includes_nav_data,
        shared_users_count: inspection.shared_users_count,
        local_users_count,
        local_admin_usernames,
        existing_sites: existing_site_infos(&existing_sites),
        conflicts,
        can_import,
        summary,
    })
}

/* ========================================================================== */
/* 整实例快照：多站点 + 全局用户 + 内容/数据/导航一次打包                          */
/* ========================================================================== */

pub const INSTANCE_MANIFEST_NAME: &str = "molecule-instance.json";
pub const INSTANCE_FORMAT: &str = "molecule-instance";
pub const INSTANCE_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstanceArchiveManifest {
    pub format: String,
    pub version: u32,
    pub created_at: String,
    #[serde(default)]
    pub setup_completed: bool,
    #[serde(default)]
    pub sites: Vec<ArchivedSite>,
    #[serde(default)]
    pub content_dirs: Vec<String>,
    #[serde(default)]
    pub includes_users: bool,
    #[serde(default)]
    pub has_nav_data: bool,
}

#[derive(Debug, Clone)]
pub struct InstanceArchiveInspection {
    pub manifest: InstanceArchiveManifest,
    pub zip_size: u64,
    pub entry_count: usize,
    pub users_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstanceExportResult {
    pub output: String,
    pub size: u64,
    pub site_count: usize,
    pub site_ids: Vec<String>,
    pub content_files: usize,
    pub data_files: usize,
    pub nav_files: usize,
    pub includes_users: bool,
}

#[derive(Debug, Clone, Default)]
pub struct InstanceImportOptions {
    pub allow_replace: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstanceImportApplied {
    pub sites: Vec<SitePreviewInfo>,
    pub site_count: usize,
    pub content_files: usize,
    pub data_files: usize,
    pub nav_files: usize,
    pub local_users_count: usize,
    pub admin_usernames: Vec<String>,
    pub replaced: bool,
}

pub fn default_instance_export_filename() -> String {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    format!("molecule-instance-{stamp}.zip")
}

fn read_instance_manifest(zip_path: &Path) -> Result<(InstanceArchiveManifest, u64, usize)> {
    let meta = fs::metadata(zip_path)?;
    let file = fs::File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| Error::Validation(format!("不是有效的 zip 压缩包: {e}")))?;
    let manifest = {
        let mut entry = archive
            .by_name(INSTANCE_MANIFEST_NAME)
            .map_err(|_| Error::Validation("压缩包缺少 molecule-instance.json，可能不是分子引擎导出的整实例快照".to_string()))?;
        if entry.size() > 2 * 1024 * 1024 {
            return Err(Error::Validation("整实例快照清单文件异常过大".to_string()));
        }
        let mut raw = String::new();
        entry
            .read_to_string(&mut raw)
            .map_err(|e| Error::Validation(format!("读取整实例快照清单失败: {e}")))?;
        serde_json::from_str::<InstanceArchiveManifest>(&raw)
            .map_err(|e| Error::Validation(format!("整实例快照清单格式错误: {e}")))?
    };
    if manifest.format != INSTANCE_FORMAT {
        return Err(Error::Validation(format!(
            "不支持的整实例快照格式: {}",
            manifest.format
        )));
    }
    if manifest.version > INSTANCE_VERSION {
        return Err(Error::Validation(format!(
            "整实例快照版本 {} 高于当前引擎支持的版本 {}，请升级引擎后再导入",
            manifest.version, INSTANCE_VERSION
        )));
    }
    for site in &manifest.sites {
        if !valid_site_id(&site.id) {
            return Err(Error::Validation(format!("整实例快照里的站点 id 不合法: {}", site.id)));
        }
        if !valid_template_name(&site.template) {
            return Err(Error::Validation(format!("整实例快照里的模板名不合法: {}", site.template)));
        }
    }
    for dir in &manifest.content_dirs {
        if safe_rel_path(dir).is_none() {
            return Err(Error::Validation(format!("整实例快照里的内容目录不合法: {dir}")));
        }
    }
    if archive.by_name("instance/config.toml").is_err() {
        return Err(Error::Validation("整实例快照缺少 instance/config.toml".to_string()));
    }
    let entry_count = archive.len();
    Ok((manifest, meta.len(), entry_count))
}

// 从 zip 归档读取 instance/data/users.json 的用户数（不落盘）。
fn read_users_summary_zip(zip_path: &Path) -> Result<(usize, Vec<String>)> {
    let file = fs::File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| Error::Validation(format!("不是有效的 zip 压缩包: {e}")))?;
    let mut entry = match archive.by_name("instance/data/users.json") {
        Ok(e) => e,
        Err(_) => return Ok((0, Vec::new())),
    };
    if entry.size() > 16 * 1024 * 1024 {
        return Ok((0, Vec::new()));
    }
    let mut raw = String::new();
    if entry.read_to_string(&mut raw).is_err() {
        return Ok((0, Vec::new()));
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return Ok((0, Vec::new()));
    };
    let users = val
        .get("users")
        .and_then(|u| u.as_array())
        .cloned()
        .unwrap_or_default();
    let admins = users
        .iter()
        .filter(|u| {
            u.get("role")
                .and_then(|r| r.as_str())
                .map(|r| r.eq_ignore_ascii_case("admin"))
                .unwrap_or(false)
        })
        .filter_map(|u| u.get("username").and_then(|n| n.as_str()).map(|s| s.to_string()))
        .collect();
    Ok((users.len(), admins))
}

pub fn inspect_instance_archive(zip_path: &Path) -> Result<InstanceArchiveInspection> {
    let (manifest, zip_size, entry_count) = read_instance_manifest(zip_path)?;
    let (users_count, _) = read_users_summary_zip(zip_path)?;
    Ok(InstanceArchiveInspection {
        manifest,
        zip_size,
        entry_count,
        users_count,
    })
}

pub fn preview_instance_archive(
    root: &Path,
    config_path: &Path,
    zip_path: &Path,
    allow_replace: bool,
) -> Result<ArchivePreview> {
    let inspection = inspect_instance_archive(zip_path)?;
    let snapshot_users_count = inspection.users_count;
    let manifest = inspection.manifest;
    let (setup_completed, existing_sites, local_users_count, local_admin_usernames) =
        read_archive_config_state(config_path)?;
    let fresh = !setup_completed;
    let existing_ids: HashSet<String> = existing_sites.iter().map(|s| s.id.clone()).collect();
    let existing_domains: HashSet<String> = existing_sites
        .iter()
        .map(|s| normalize_domain(&s.domain))
        .filter(|d| !d.is_empty())
        .collect();

    let mut conflicts = Vec::new();
    if manifest.sites.is_empty() {
        push_conflict(
            &mut conflicts,
            "error",
            "empty_instance",
            "",
            "整实例快照里没有任何站点配置，拒绝导入",
        );
    }
    for site in &manifest.sites {
        if !root
            .join("templates")
            .join(&site.template)
            .join("template.toml")
            .is_file()
        {
            push_conflict(
                &mut conflicts,
                "error",
                "missing_template",
                &site.template,
                &format!("当前引擎缺少模板 '{}'，无法恢复站点 '{}'", site.template, site.id),
            );
        }
    }
    if setup_completed && !allow_replace {
        push_conflict(
            &mut conflicts,
            "error",
            "instance_initialized",
            "",
            "当前实例已初始化。整实例快照恢复会替换现有全部站点、内容与数据；请勾选「覆盖当前实例」后再导入",
        );
    }
    let sites: Vec<SitePreviewInfo> = manifest
        .sites
        .iter()
        .map(|s| {
            let domain = normalize_domain(&s.domain);
            let content_dir = safe_rel_path(s.content_dir.trim())
                .map(|_| path_to_slash(Path::new(s.content_dir.trim())))
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| {
                    if s.id == "main" || s.id == "default" {
                        "content".to_string()
                    } else {
                        format!("content-{}", s.id)
                    }
                });
            SitePreviewInfo::from_archived(s, &s.id, &domain, &content_dir, s.default)
        })
        .collect();
    if setup_completed && allow_replace {
        for s in &manifest.sites {
            if existing_ids.contains(&s.id) {
                push_conflict(
                    &mut conflicts,
                    "warning",
                    "replace_site",
                    &s.id,
                    &format!("站点 '{}' 已存在，将用快照中的版本覆盖", s.id),
                );
            }
            let d = normalize_domain(&s.domain);
            if !d.is_empty() && existing_domains.contains(&d) {
                push_conflict(
                    &mut conflicts,
                    "warning",
                    "replace_domain",
                    &d,
                    &format!("域名 '{}' 当前已被占用，将按快照重新绑定", d),
                );
            }
        }
        push_conflict(
            &mut conflicts,
            "warning",
            "replace_all",
            "",
            "确认导入后，当前实例的站点、内容、数据与配置将被快照替换（导入前自动备份，失败自动回滚）",
        );
    }
    if setup_completed && allow_replace && snapshot_users_count == 0 && local_users_count > 0 {
        push_conflict(
            &mut conflicts,
            "warning",
            "keep_local_users",
            "",
            &format!("快照不包含管理员账号，恢复时将保留当前实例的 {local_users_count} 个本地账号"),
        );
    }
    if fresh && local_users_count > 0 {
        let msg = if snapshot_users_count == 0 {
            format!("快照不包含管理员账号，恢复时将保留当前实例的 {local_users_count} 个本地账号")
        } else {
            format!("当前实例已有 {local_users_count} 个本地管理员账号，导入后会以快照内的账号为准")
        };
        push_conflict(
            &mut conflicts,
            "warning",
            "local_users",
            "",
            &msg,
        );
    }
    let can_import = conflict_severity(&conflicts);
    let site_ids: Vec<String> = manifest.sites.iter().map(|s| s.id.clone()).collect();
    let summary = format!(
        "整实例快照：{} 个站点（{}），{} 个用户，{} 个冲突/提示",
        manifest.sites.len(),
        if site_ids.is_empty() { "无".to_string() } else { site_ids.join("、") },
        inspection.users_count,
        conflicts.len()
    );
    Ok(ArchivePreview {
        kind: "instance".to_string(),
        format: manifest.format,
        version: manifest.version,
        created_at: manifest.created_at,
        zip_size: inspection.zip_size,
        entry_count: inspection.entry_count,
        fresh,
        setup_completed,
        site: None,
        sites,
        includes_data: true,
        includes_shared_users: manifest.includes_users,
        includes_nav_data: manifest.has_nav_data,
        shared_users_count: inspection.users_count,
        local_users_count,
        local_admin_usernames,
        existing_sites: existing_site_infos(&existing_sites),
        conflicts,
        can_import,
        summary,
    })
}

/// 判断一个 zip 是单站点包还是整实例快照（都不是则报错）。
pub fn archive_kind(zip_path: &Path) -> Result<&'static str> {
    let file = fs::File::open(zip_path)?;
    let archive = ZipArchive::new(file)
        .map_err(|e| Error::Validation(format!("不是有效的 zip 压缩包: {e}")))?;
    if archive.file_names().any(|n| n == INSTANCE_MANIFEST_NAME) {
        return Ok("instance");
    }
    if archive.file_names().any(|n| n == MANIFEST_NAME) {
        return Ok("site");
    }
    Err(Error::Validation(
        "压缩包里既没有 molecule-site.json 也没有 molecule-instance.json，不是分子引擎导出的归档".to_string(),
    ))
}

pub fn preview_archive(
    root: &Path,
    config_path: &Path,
    zip_path: &Path,
    options: &SiteImportOptions,
    allow_replace: bool,
) -> Result<ArchivePreview> {
    match archive_kind(zip_path)? {
        "instance" => preview_instance_archive(root, config_path, zip_path, allow_replace),
        _ => preview_site_archive(root, config_path, zip_path, options),
    }
}

/// 导出整个实例：config.toml + 所有站点的内容/数据 + 全局用户 + 导航数据。
/// SQLite 同样用 VACUUM INTO 生成一致快照；不包含 cache/backups。
pub async fn export_instance(
    root: &Path,
    config_path: &Path,
    output: &Path,
) -> Result<InstanceExportResult> {
    let raw_cfg = fs::read_to_string(config_path)?;
    let cfg = crate::Config::from_file(config_path)?;
    let sites = cfg.effective_sites();
    if sites.is_empty() {
        return Err(Error::Validation("当前实例没有任何站点配置".to_string()));
    }
    let mut archived_sites = Vec::with_capacity(sites.len());
    let mut content_dirs: Vec<String> = Vec::new();
    let mut seen_content = HashSet::new();
    for site in &sites {
        if !valid_site_id(&site.id) {
            return Err(Error::Validation(format!("站点 id 不合法: {}", site.id)));
        }
        if !valid_template_name(&site.template) {
            return Err(Error::Validation(format!("模板名不合法: {}", site.template)));
        }
        let rel = path_to_slash(&site.content_dir);
        if safe_rel_path(&rel).is_none() {
            return Err(Error::Validation(format!(
                "站点 '{}' 的内容目录 '{}' 不在实例根目录内，暂不支持整实例打包",
                site.id, rel
            )));
        }
        if seen_content.insert(rel.clone()) {
            content_dirs.push(rel);
        }
        archived_sites.push(ArchivedSite::from_site(site));
    }

    // 内容文件
    let mut content_entries: Vec<(PathBuf, String)> = Vec::new();
    for rel_dir in &content_dirs {
        let src = root.join(rel_dir);
        for (src_file, rel_file) in collect_files(&src, &[], &[])? {
            content_entries.push((src_file, format!("{rel_dir}/{rel_file}")));
        }
    }

    // 数据文件：全局 data（跳过 cache/backups/sites）+ data/sites/<每个站点目录>
    let mut data_entries: Vec<(PathBuf, String)> = Vec::new();
    for (src_file, rel_file) in collect_files(&root.join("data"), &["cache", "backups", "sites"], &[])? {
        data_entries.push((src_file, rel_file));
    }
    let sites_data_dir = root.join("data").join("sites");
    if sites_data_dir.is_dir() {
        let mut named: Vec<PathBuf> = fs::read_dir(&sites_data_dir)?
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| p.is_dir())
            .collect();
        named.sort();
        for dir in named {
            let Some(name) = dir.file_name().and_then(|n| n.to_str()) else { continue };
            if !valid_site_id(name) {
                continue;
            }
            for (src_file, rel_file) in collect_files(&dir, &["cache", "backups"], &[])? {
                data_entries.push((src_file, format!("sites/{name}/{rel_file}")));
            }
        }
    }

    // 导航数据（public/navcathi）
    let nav_entries = collect_files(&root.join("public").join("navcathi"), &[], &[])?;
    let includes_users = root.join("data").join("users.json").is_file();

    let tmp = unique_temp_dir("molecule-instance-export");
    let _guard = TempGuard(tmp.clone());
    fs::create_dir_all(&tmp)?;
    let mut snapped_data: Vec<(PathBuf, String)> = Vec::with_capacity(data_entries.len());
    for (src, rel) in &data_entries {
        if is_sqlite_file(src) {
            let snap = tmp.join("snap").join(rel);
            snapshot_sqlite(src, &snap).await?;
            snapped_data.push((snap, rel.clone()));
        } else {
            snapped_data.push((src.clone(), rel.clone()));
        }
    }

    let manifest = InstanceArchiveManifest {
        format: INSTANCE_FORMAT.to_string(),
        version: INSTANCE_VERSION,
        created_at: chrono::Local::now().to_rfc3339(),
        setup_completed: cfg.setup_completed,
        sites: archived_sites,
        content_dirs: content_dirs.clone(),
        includes_users,
        has_nav_data: !nav_entries.is_empty(),
    };
    let manifest_json = serde_json::to_string_pretty(&manifest)?;
    if let Some(parent) = output.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let out_file = fs::File::create(output)?;
    let mut zip = zip::ZipWriter::new(out_file);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(6));
    zip.start_file(INSTANCE_MANIFEST_NAME, options)?;
    zip.write_all(manifest_json.as_bytes())?;
    zip.start_file("instance/config.toml", options)?;
    zip.write_all(raw_cfg.as_bytes())?;
    for (src, rel) in &content_entries {
        copy_file_into_zip(&mut zip, &format!("instance/content/{rel}"), src, options)?;
    }
    for (src, rel) in &snapped_data {
        copy_file_into_zip(&mut zip, &format!("instance/data/{rel}"), src, options)?;
    }
    for (src, rel) in &nav_entries {
        copy_file_into_zip(&mut zip, &format!("instance/public/navcathi/{rel}"), src, options)?;
    }
    zip.finish()?;
    let size = fs::metadata(output).map(|m| m.len()).unwrap_or(0);
    let site_ids = manifest.sites.iter().map(|s| s.id.clone()).collect();
    Ok(InstanceExportResult {
        output: output.to_string_lossy().to_string(),
        size,
        site_count: manifest.sites.len(),
        site_ids,
        content_files: content_entries.len(),
        data_files: snapped_data.len(),
        nav_files: nav_entries.len(),
        includes_users,
    })
}

fn extract_instance_archive(zip_path: &Path, staging: &Path) -> Result<()> {
    let file = fs::File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| Error::Validation(format!("不是有效的 zip 压缩包: {e}")))?;
    let mut total: u64 = 0;
    const MAX_TOTAL: u64 = 8 * 1024 * 1024 * 1024;
    const MAX_ENTRY: u64 = 2 * 1024 * 1024 * 1024;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let raw_name = entry.name().to_string();
        if raw_name == INSTANCE_MANIFEST_NAME {
            continue;
        }
        let Some(rel) = safe_rel_path(&raw_name) else {
            return Err(Error::Validation(format!("压缩包包含非法路径: {raw_name}")));
        };
        let rel_str = path_to_slash(&rel);
        if !(rel_str == "instance/config.toml"
            || rel_str.starts_with("instance/data/")
            || rel_str.starts_with("instance/content/")
            || rel_str.starts_with("instance/public/navcathi/"))
        {
            continue;
        }
        if entry.is_dir() {
            continue;
        }
        if entry
            .unix_mode()
            .map(|m| m & 0o170000 == 0o120000)
            .unwrap_or(false)
        {
            return Err(Error::Validation("压缩包包含符号链接，已拒绝导入".to_string()));
        }
        let size = entry.size();
        if size > MAX_ENTRY {
            return Err(Error::Validation(format!("压缩包内单个文件过大: {raw_name}")));
        }
        total = total.saturating_add(size);
        if total > MAX_TOTAL {
            return Err(Error::Validation("压缩包解压后体积超过限制".to_string()));
        }
        let out_path = staging.join(&rel);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = fs::File::create(&out_path)?;
        std::io::copy(&mut entry, &mut out)?;
    }
    Ok(())
}

fn clear_dir_except(dir: &Path, keep: &[&str]) -> Result<()> {
    if !dir.exists() {
        return Ok(());
    }
    let keep_set: HashSet<&str> = keep.iter().copied().collect();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if keep_set.contains(name_str.as_ref()) {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            fs::remove_dir_all(&path)?;
        } else {
            fs::remove_file(&path)?;
        }
    }
    Ok(())
}

struct InstanceRestoreGuard {
    root: PathBuf,
    backup_dir: PathBuf,
    config_path: PathBuf,
    config_backup: PathBuf,
    data_backup_exists: bool,
    content_targets: Vec<(PathBuf, Option<PathBuf>)>,
    nav_target: PathBuf,
    nav_backup: Option<PathBuf>,
    committed: bool,
}

impl InstanceRestoreGuard {
    fn new(config_path: &Path, root: &Path, content_dirs: &[String], setup_completed: bool) -> Result<Self> {
        let backup_dir = unique_temp_dir("molecule-instance-backup");
        fs::create_dir_all(&backup_dir)?;
        let config_backup = backup_dir.join("config.toml");
        fs::copy(config_path, &config_backup)?;

        let data_dir = root.join("data");
        let data_backup = backup_dir.join("data");
        let data_backup_exists = data_dir.is_dir();
        if data_backup_exists {
            // 不备份 cache / backups，避免把大体积旧备份再复制一遍。
            let _ = copy_tree(&data_dir, &data_backup, false, &["backups", "cache"])?;
        }

        let mut current_content_dirs: Vec<String> = Vec::new();
        if setup_completed {
            if let Ok(cfg) = crate::Config::from_file(config_path) {
                for s in cfg.effective_sites() {
                    let rel = path_to_slash(&s.content_dir);
                    if safe_rel_path(&rel).is_some() && !rel.is_empty() {
                        current_content_dirs.push(rel);
                    }
                }
            }
        }
        let mut uniq: Vec<String> = Vec::new();
        for d in content_dirs.iter().chain(current_content_dirs.iter()) {
            if !uniq.contains(d) {
                uniq.push(d.clone());
            }
        }
        let mut content_targets = Vec::new();
        for (idx, rel) in uniq.iter().enumerate() {
            let target = root.join(rel);
            let backup = if target.is_dir() {
                let bp = backup_dir.join("content").join(idx.to_string());
                let _ = copy_tree(&target, &bp, false, &[])?;
                Some(bp)
            } else {
                None
            };
            content_targets.push((target, backup));
        }
        let nav_target = root.join("public").join("navcathi");
        let nav_backup = if nav_target.is_dir() {
            let bp = backup_dir.join("navcathi");
            let _ = copy_tree(&nav_target, &bp, false, &[])?;
            Some(bp)
        } else {
            None
        };
        Ok(Self {
            root: root.to_path_buf(),
            backup_dir,
            config_path: config_path.to_path_buf(),
            config_backup,
            data_backup_exists,
            content_targets,
            nav_target,
            nav_backup,
            committed: false,
        })
    }

    fn commit(&mut self) {
        self.committed = true;
        let _ = fs::remove_dir_all(&self.backup_dir);
    }

    fn restore(&self) {
        let _ = fs::copy(&self.config_backup, &self.config_path);
        let data_dir = self.root.join("data");
        let _ = clear_dir_except(&data_dir, &["backups", "cache"]);
        if self.data_backup_exists {
            let _ = copy_tree(&self.backup_dir.join("data"), &data_dir, false, &[]);
        }
        for (target, backup) in &self.content_targets {
            if target.exists() {
                let _ = fs::remove_dir_all(target);
            }
            if let Some(bp) = backup {
                let _ = copy_tree(bp, target, false, &[]);
            }
        }
        if self.nav_target.exists() {
            let _ = fs::remove_dir_all(&self.nav_target);
        }
        if let Some(bp) = &self.nav_backup {
            let _ = copy_tree(bp, &self.nav_target, false, &[]);
        }
    }
}

impl Drop for InstanceRestoreGuard {
    fn drop(&mut self) {
        if !self.committed {
            self.restore();
            let _ = fs::remove_dir_all(&self.backup_dir);
        }
    }
}

/// 恢复整实例快照。未初始化实例直接恢复；已初始化实例必须显式 allow_replace=true。
/// 写入前会备份当前实例状态，任何一步失败自动回滚。
pub fn apply_instance_archive(
    root: &Path,
    config_path: &Path,
    zip_path: &Path,
    options: &InstanceImportOptions,
) -> Result<InstanceImportApplied> {
    let inspection = inspect_instance_archive(zip_path)?;
    let manifest = inspection.manifest;
    let (setup_completed, _, _, _) = read_archive_config_state(config_path)?;
    if setup_completed && !options.allow_replace {
        return Err(Error::Validation(
            "当前实例已初始化，整实例恢复会替换全部站点与数据；请明确允许覆盖后再导入".to_string(),
        ));
    }
    for site in &manifest.sites {
        if !root
            .join("templates")
            .join(&site.template)
            .join("template.toml")
            .is_file()
        {
            return Err(Error::Validation(format!(
                "当前引擎缺少模板 '{}'，请先安装模板再恢复整实例快照",
                site.template
            )));
        }
    }
    let staging = unique_temp_dir("molecule-instance-import");
    let _staging_guard = TempGuard(staging.clone());
    fs::create_dir_all(&staging)?;
    extract_instance_archive(zip_path, &staging)?;

    let staged_cfg_path = staging.join("instance").join("config.toml");
    let raw_cfg = fs::read_to_string(&staged_cfg_path)?;
    let staged_cfg = crate::Config::from_file(&staged_cfg_path)?;
    let snapshot_sites = staged_cfg.effective_sites();
    if snapshot_sites.is_empty() {
        return Err(Error::Validation("整实例快照配置里没有任何站点".to_string()));
    }
    let mut content_dirs: Vec<String> = Vec::new();
    let mut applied_sites: Vec<SitePreviewInfo> = Vec::new();
    for site in &snapshot_sites {
        if !valid_site_id(&site.id) {
            return Err(Error::Validation(format!("快照配置中的站点 id 不合法: {}", site.id)));
        }
        if !root
            .join("templates")
            .join(&site.template)
            .join("template.toml")
            .is_file()
        {
            return Err(Error::Validation(format!(
                "当前引擎缺少模板 '{}'，请先安装模板再恢复整实例快照",
                site.template
            )));
        }
        let rel = path_to_slash(&site.content_dir);
        if safe_rel_path(&rel).is_none() || rel.is_empty() {
            return Err(Error::Validation(format!(
                "快照配置中的内容目录 '{}' 不合法（必须位于实例根目录内）",
                rel
            )));
        }
        if !content_dirs.contains(&rel) {
            content_dirs.push(rel);
        }
        applied_sites.push(SitePreviewInfo {
            id: site.id.clone(),
            domain: normalize_domain(&site.domain),
            title: site.title.clone(),
            description: site.description.clone(),
            template: site.template.clone(),
            content_dir: path_to_slash(&site.content_dir),
            default: site.default,
        });
    }

    // 恢复后的配置强制标记 setup_completed = true（快照本身即使是首次部署前导出的，导入后也应直接可用）。
    // 同时保留当前部署的 [server] 监听配置（host/port/force_https 等），避免把快照里的旧端口/监听地址带过来导致新实例起不来。
    let mut doc: toml_edit::DocumentMut = raw_cfg
        .parse()
        .map_err(|e| Error::Config(format!("快照中的 config.toml 解析失败: {e}")))?;
    if let Ok(current_text) = fs::read_to_string(config_path) {
        if let Ok(current_doc) = current_text.parse::<toml_edit::DocumentMut>() {
            if let Some(server) = current_doc.get("server") {
                doc["server"] = server.clone();
            }
        }
    }
    doc["setup_completed"] = toml_edit::value(true);
    let config_text = doc.to_string();

    let mut guard = InstanceRestoreGuard::new(config_path, root, &content_dirs, setup_completed)?;

    // 数据目录：保留 backups/cache，其余用快照替换。
    let data_dir = root.join("data");
    let users_path = data_dir.join("users.json");
    // 快照不包含管理员账号时保留当前实例的本地账号，避免恢复后把自己锁在后台外面。
    let local_users_bytes = fs::read(&users_path).ok();
    fs::create_dir_all(&data_dir)?;
    clear_dir_except(&data_dir, &["backups", "cache"])?;
    let data_files = copy_tree(
        &staging.join("instance").join("data"),
        &data_dir,
        false,
        &[],
    )?;
    let staged_users_path = staging.join("instance").join("data").join("users.json");
    let staged_users_count = if staged_users_path.is_file() {
        read_users_summary(&staged_users_path).0
    } else {
        0
    };
    if staged_users_count == 0 {
        if let Some(bytes) = &local_users_bytes {
            fs::write(&users_path, bytes)?;
        }
    }

    // 内容目录：逐个按快照替换。
    let mut content_files = 0usize;
    for rel in &content_dirs {
        let target = root.join(rel);
        if target.exists() {
            fs::remove_dir_all(&target)?;
        }
        fs::create_dir_all(&target)?;
        content_files += copy_tree(
            &staging.join("instance").join("content").join(rel),
            &target,
            false,
            &[],
        )?;
    }

    // 导航数据
    let nav_target = root.join("public").join("navcathi");
    if nav_target.exists() {
        fs::remove_dir_all(&nav_target)?;
    }
    let nav_files = copy_tree(
        &staging.join("instance").join("public").join("navcathi"),
        &nav_target,
        false,
        &[],
    )?;

    crate::fs_util::atomic_write(config_path, &config_text)?;
    guard.commit();

    let users_path = root.join("data").join("users.json");
    let (local_users_count, admin_usernames) = read_users_summary(&users_path);
    Ok(InstanceImportApplied {
        site_count: applied_sites.len(),
        sites: applied_sites,
        content_files,
        data_files,
        nav_files,
        local_users_count,
        admin_usernames,
        replaced: setup_completed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Config, SiteEntry};

    fn temp_root(tag: &str) -> PathBuf {
        let dir = unique_temp_dir(&format!("molecule-archive-test-{tag}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn validate_manifest_paths() {
        assert!(safe_rel_path("site/content/posts/a.md").is_some());
        assert!(safe_rel_path("../evil").is_none());
        assert!(safe_rel_path("/etc/passwd").is_none());
        assert!(safe_rel_path("site\\..\\evil").is_none());
    }

    #[tokio::test]
    async fn export_and_import_site_roundtrip() {
        let src = temp_root("src");
        let dst = temp_root("dst");
        fs::create_dir_all(src.join("templates/blank")).unwrap();
        fs::write(
            src.join("templates/blank/template.toml"),
            "display_name = \"空白\"\n",
        )
        .unwrap();
        fs::create_dir_all(src.join("content/posts")).unwrap();
        fs::write(src.join("content/posts/hello.md"), "# 你好\n").unwrap();
        fs::create_dir_all(src.join("data/sites/forum")).unwrap();
        fs::write(
            src.join("data/users.json"),
            r#"{"users":[{"id":"u1","username":"admin","display_name":"Admin","password_hash":"x","email":"a@b.c","role":"admin","created_at":0,"bio":null,"avatar":null}],"last_updated":0}"#,
        )
        .unwrap();

        // 用 sqlite 建一个真正的论坛库并写入一行，验证快照 / 恢复。
        let db_path = src.join("data/sites/forum/forum.db");
        let opts = SqliteConnectOptions::new()
            .filename(&db_path)
            .create_if_missing(true);
        let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
        sqlx::query("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)")
            .execute(&mut conn)
            .await
            .unwrap();
        sqlx::query("INSERT INTO t (name) VALUES ('snapshot-ok')")
            .execute(&mut conn)
            .await
            .unwrap();
        let _ = conn.close().await;
        fs::write(src.join("data/sites/forum/stats.json"), "{\"visits\":3}").unwrap();

        let mut cfg = Config::default();
        cfg.setup_completed = false;
        let cfg_path = src.join("config.toml");
        fs::write(&cfg_path, toml::to_string(&cfg).unwrap()).unwrap();

        let site = SiteEntry {
            id: "forum".to_string(),
            domain: "bbs.example.com".to_string(),
            default: false,
            title: "测试论坛".to_string(),
            description: "desc".to_string(),
            content_dir: PathBuf::from("content"),
            template: "blank".to_string(),
            ..Default::default()
        };
        let archive = src.join("forum.zip");
        let exported = export_site(&src, &site, &archive, true).await.unwrap();
        assert!(exported.data_files >= 2);
        assert!(exported.includes_shared_users);
        assert_eq!(inspect_site_archive(&archive).unwrap().manifest.site.id, "forum");

        // 新目录模拟首次部署：config 未初始化、只有模板骨架。
        fs::create_dir_all(dst.join("templates/blank")).unwrap();
        fs::write(
            dst.join("templates/blank/template.toml"),
            "display_name = \"空白\"\n",
        )
        .unwrap();
        fs::create_dir_all(dst.join("data")).unwrap();
        fs::write(dst.join("data/users.json"), r#"{"users":[],"last_updated":0}"#).unwrap();
        let dst_cfg_path = dst.join("config.toml");
        fs::write(&dst_cfg_path, toml::to_string(&cfg).unwrap()).unwrap();

        let applied = apply_site_archive(
            &dst,
            &dst_cfg_path,
            &archive,
            &SiteImportOptions {
                target_id: None,
                target_domain: None,
            },
        )
        .unwrap();
        assert_eq!(applied.site_id, "forum");
        assert!(applied.is_default);
        assert!(applied.shared_users_restored);
        assert_eq!(applied.local_users_count, 1);
        assert_eq!(fs::read_to_string(dst.join("content/posts/hello.md")).unwrap(), "# 你好\n");
        assert_eq!(fs::read_to_string(dst.join("data/stats.json")).unwrap(), "{\"visits\":3}");
        let restored_db = dst.join("data/forum.db");
        let mut conn = SqliteConnection::connect_with(
            &SqliteConnectOptions::new().filename(&restored_db),
        )
        .await
        .unwrap();
        let row: (String,) = sqlx::query_as("SELECT name FROM t WHERE id = 1")
            .fetch_one(&mut conn)
            .await
            .unwrap();
        assert_eq!(row.0, "snapshot-ok");
        let _ = conn.close().await;
        let restored_cfg = Config::from_file(&dst_cfg_path).unwrap();
        assert!(restored_cfg.setup_completed);
        assert_eq!(restored_cfg.sites.len(), 1);
        assert_eq!(restored_cfg.sites[0].id, "forum");

        let _ = fs::remove_dir_all(&src);
        let _ = fs::remove_dir_all(&dst);
    }

    #[tokio::test]
    async fn instance_snapshot_roundtrip_preview_and_replace() {
        let src = temp_root("inst-src");
        let dst = temp_root("inst-dst");
        for base in [&src, &dst] {
            fs::create_dir_all(base.join("templates/blank")).unwrap();
            fs::write(
                base.join("templates/blank/template.toml"),
                "display_name = \"空白\"\n",
            )
            .unwrap();
        }
        fs::create_dir_all(src.join("content-main/posts")).unwrap();
        fs::write(src.join("content-main/posts/a.md"), "# main\n").unwrap();
        fs::create_dir_all(src.join("content-forum")).unwrap();
        fs::write(src.join("content-forum/topic.md"), "# forum\n").unwrap();
        fs::create_dir_all(src.join("data/sites/forum")).unwrap();
        fs::write(
            src.join("data/users.json"),
            r#"{"users":[{"id":"u1","username":"root","display_name":"Root","password_hash":"x","email":"a@b.c","role":"admin","created_at":0,"bio":null,"avatar":null}],"last_updated":0}"#,
        )
        .unwrap();
        fs::write(src.join("data/sites/forum/stats.json"), "{\"visits\":7}").unwrap();
        fs::create_dir_all(src.join("public/navcathi/index")).unwrap();
        fs::write(src.join("public/navcathi/index/all.json"), "{\"sites\":[]}").unwrap();

        let db_path = src.join("data/sites/forum/forum.db");
        let opts = SqliteConnectOptions::new()
            .filename(&db_path)
            .create_if_missing(true);
        let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
        sqlx::query("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)")
            .execute(&mut conn)
            .await
            .unwrap();
        sqlx::query("INSERT INTO t (name) VALUES ('inst-ok')")
            .execute(&mut conn)
            .await
            .unwrap();
        let _ = conn.close().await;

        let mut src_cfg = Config::default();
        src_cfg.setup_completed = true;
        src_cfg.sites = vec![
            SiteEntry {
                id: "main".into(),
                domain: "main.example.com".into(),
                default: true,
                title: "主站".into(),
                content_dir: PathBuf::from("content-main"),
                template: "blank".into(),
                ..Default::default()
            },
            SiteEntry {
                id: "forum".into(),
                domain: "bbs.example.com".into(),
                default: false,
                title: "论坛".into(),
                content_dir: PathBuf::from("content-forum"),
                template: "blank".into(),
                ..Default::default()
            },
        ];
        let src_cfg_path = src.join("config.toml");
        fs::write(&src_cfg_path, toml::to_string(&src_cfg).unwrap()).unwrap();

        let archive = src.join("instance.zip");
        let exported = export_instance(&src, &src_cfg_path, &archive).await.unwrap();
        assert_eq!(exported.site_count, 2);
        assert_eq!(exported.site_ids, vec!["main".to_string(), "forum".to_string()]);
        assert!(exported.includes_users);
        assert!(exported.nav_files >= 1);
        let inspected = inspect_instance_archive(&archive).unwrap();
        assert_eq!(inspected.users_count, 1);

        let mut dst_cfg = Config::default();
        dst_cfg.setup_completed = false;
        dst_cfg.server.port = 3999;
        let dst_cfg_path = dst.join("config.toml");
        fs::write(&dst_cfg_path, toml::to_string(&dst_cfg).unwrap()).unwrap();

        let preview = preview_instance_archive(&dst, &dst_cfg_path, &archive, false).unwrap();
        assert_eq!(preview.kind, "instance");
        assert!(preview.fresh);
        assert!(preview.can_import);
        assert_eq!(preview.sites.len(), 2);

        let applied = apply_instance_archive(
            &dst,
            &dst_cfg_path,
            &archive,
            &InstanceImportOptions { allow_replace: false },
        )
        .unwrap();
        assert_eq!(applied.site_count, 2);
        assert_eq!(applied.local_users_count, 1);
        assert_eq!(applied.admin_usernames, vec!["root".to_string()]);
        assert_eq!(fs::read_to_string(dst.join("content-main/posts/a.md")).unwrap(), "# main\n");
        assert_eq!(fs::read_to_string(dst.join("content-forum/topic.md")).unwrap(), "# forum\n");
        assert_eq!(fs::read_to_string(dst.join("data/sites/forum/stats.json")).unwrap(), "{\"visits\":7}");
        assert_eq!(fs::read_to_string(dst.join("public/navcathi/index/all.json")).unwrap(), "{\"sites\":[]}");
        let restored_cfg = Config::from_file(&dst_cfg_path).unwrap();
        assert!(restored_cfg.setup_completed);
        assert_eq!(restored_cfg.sites.len(), 2);
        assert_eq!(restored_cfg.server.port, 3999, "整实例恢复应保留当前部署的监听端口");
        let restored_db = dst.join("data/sites/forum/forum.db");
        let mut conn = SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&restored_db))
            .await
            .unwrap();
        let row: (String,) = sqlx::query_as("SELECT name FROM t WHERE id = 1")
            .fetch_one(&mut conn)
            .await
            .unwrap();
        assert_eq!(row.0, "inst-ok");
        let _ = conn.close().await;

        // 已初始化实例：未授权覆盖时预览应报 instance_initialized 错误。
        let blocked = preview_instance_archive(&dst, &dst_cfg_path, &archive, false).unwrap();
        assert!(!blocked.can_import);
        assert!(blocked.conflicts.iter().any(|c| c.kind == "instance_initialized"));
        let allowed = preview_instance_archive(&dst, &dst_cfg_path, &archive, true).unwrap();
        assert!(allowed.can_import);
        assert!(allowed.conflicts.iter().any(|c| c.severity == "warning"));
        assert!(apply_instance_archive(
            &dst,
            &dst_cfg_path,
            &archive,
            &InstanceImportOptions { allow_replace: false },
        )
        .is_err());
        let replaced = apply_instance_archive(
            &dst,
            &dst_cfg_path,
            &archive,
            &InstanceImportOptions { allow_replace: true },
        )
        .unwrap();
        assert!(replaced.replaced);
        assert_eq!(replaced.site_count, 2);

        let _ = fs::remove_dir_all(&src);
        let _ = fs::remove_dir_all(&dst);
    }
}