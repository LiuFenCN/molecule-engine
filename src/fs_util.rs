use std::path::{Component, Path, PathBuf};

/// 将用户可控的相对路径安全拼接到受信任的 `base` 目录下。
///
/// 这是修复路径穿越（CWE-22）的统一入口：
/// 1. 规范化 `base`（要求真实存在）。
/// 2. 拒绝空路径或含 NUL 的恶意输入。
/// 3. `base + user_path` 后 `canonicalize()` 解析 `..` / `./`。
/// 4. 校验最终真实路径仍以 `base` 为祖先，否则返回 `None`。
///
/// 适用于目标文件**已存在**的场景（如静态资源读取）；
/// 对尚不存在的路径（如删除/写入）请用 [`safe_child`]。
pub fn safe_join(base: impl AsRef<Path>, user_path: &str) -> Option<PathBuf> {
    let base = base.as_ref();
    let base_canonical = base.canonicalize().ok()?;
    if user_path.is_empty() || user_path.contains('\0') {
        return None;
    }
    let joined = base_canonical.join(user_path);
    let canonical = joined.canonicalize().ok()?;
    canonical
        .starts_with(&base_canonical)
        .then_some(canonical)
}

/// 将用户传入的「文件名」（不含目录分量）安全拼接到 `base` 下。
///
/// 拒绝包含路径分隔符、`..`、NUL 或为绝对路径的文件名，
/// 防止越界写/删（如备份文件删除）。目标文件可不存在。
pub fn safe_child(base: impl AsRef<Path>, name: &str) -> Option<PathBuf> {
    let base = base.as_ref();
    if name.is_empty()
        || name.contains('\0')
        || name.contains("..")
        || name.contains('/')
        || name.contains('\\')
        || Path::new(name).is_absolute()
    {
        return None;
    }
    let base_canonical = base.canonicalize().ok()?;
    let candidate = base_canonical.join(name);
    // 若目标已存在，用 canonicalize 做最终祖先校验；
    // 不存在时，因已排除 `..` 与分隔符，join 不会越出 base。
    if let Ok(canon) = candidate.canonicalize() {
        return canon.starts_with(&base_canonical).then_some(canon);
    }
    Some(candidate)
}

/// 将用户可控的相对路径安全拼接到 `base` 下，**允许目标文件不存在**。
///
/// 用于删除这类「拿不到 canonicalize 结果才是常态」的场景：[`safe_join`] 依赖
/// `canonicalize()` 判越界，文件不存在时一律返回 `None`，调用方无法区分
/// 「路径越界」和「文件本就不在」，也就没法既拦住 `../../` 又正常删掉相册子目录。
///
/// 这里改为逐分量校验：拒绝空串、NUL、绝对路径、盘符/UNC，以及任何 `..` 分量，
/// 只允许普通名字分量（可含子目录）。
pub fn safe_join_optional(base: impl AsRef<Path>, user_path: &str) -> Option<PathBuf> {
    let base = base.as_ref();
    if user_path.is_empty() || user_path.contains('\0') {
        return None;
    }
    let rel = Path::new(user_path);
    if rel.is_absolute() {
        return None;
    }
    if !rel
        .components()
        .all(|c| matches!(c, Component::Normal(_)))
    {
        return None;
    }
    let joined = base.join(rel);
    joined.starts_with(base).then_some(joined)
}

/// 原子写文件：先写同目录临时文件，再 `rename` 覆盖目标。
/// 避免并发读写或中途崩溃导致目标文件被截断/损坏（JSON 数据尤其脆弱）。
pub fn atomic_write(path: impl AsRef<Path>, content: &str) -> std::io::Result<()> {
    let path = path.as_ref();
    let dir = path.parent().unwrap_or_else(|| std::path::Path::new("."));
    // 确保父目录存在：按站点隔离时目标目录（如 data/sites/<id>/）可能尚未创建，
    // 否则首次写入会因「系统找不到指定的路径」(os error 3) 而失败。
    let _ = std::fs::create_dir_all(dir);
    let tmp = dir.join(format!(
        ".{}.tmp.{}",
        path.file_name().map(|f| f.to_string_lossy()).unwrap_or_default(),
        std::process::id()
    ));
    std::fs::write(&tmp, content)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

/// 敏感文件（账号库、会话库）专用原子写：Unix 下临时文件以 0600 创建，
/// 避免 rename 前出现短暂的可被同机其他用户读取的窗口。
pub fn atomic_write_private(path: impl AsRef<Path>, content: &str) -> std::io::Result<()> {
    let path = path.as_ref();
    let dir = path.parent().unwrap_or_else(|| std::path::Path::new("."));
    let _ = std::fs::create_dir_all(dir);
    let tmp = dir.join(format!(
        ".{}.tmp.{}",
        path.file_name().map(|f| f.to_string_lossy()).unwrap_or_default(),
        std::process::id()
    ));
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all().ok();
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&tmp, content)?;
    }
    std::fs::rename(&tmp, path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_base(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "molecule-engine-fsutil-{tag}-{}-{}",
            std::process::id(),
            rand::random::<u32>()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn safe_join_optional_allows_nested_paths_that_do_not_exist_yet() {
        let base = temp_base("ok");
        let p = safe_join_optional(&base, "GTA-5/IMG-20260427020637268.png").unwrap();
        assert!(p.starts_with(&base));
        assert!(!p.exists(), "允许目标不存在是这条函数的用途");

        // 真实存在的文件同样能解析
        std::fs::create_dir_all(base.join("GTA-5")).unwrap();
        std::fs::write(base.join("GTA-5").join("real.png"), b"x").unwrap();
        assert!(safe_join_optional(&base, "GTA-5/real.png").unwrap().exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn safe_join_optional_rejects_traversal_and_absolute_paths() {
        let base = temp_base("reject");
        for bad in [
            "../../config.toml",
            "GTA-5/../../../../../etc/passwd",
            "/absolute/from/root",
            "",
            "a\0b",
            "..",
            ".",
        ] {
            assert!(
                safe_join_optional(&base, bad).is_none(),
                "应拒绝越界/异常输入: {bad:?}"
            );
        }
        if cfg!(windows) {
            for bad in ["C:\\Windows\\win.ini", "C:/Windows/win.ini", "\\\\host\\share\\x"] {
                assert!(safe_join_optional(&base, bad).is_none(), "应拒绝绝对/UNC 路径: {bad:?}");
            }
            assert!(safe_join_optional(&base, "GTA-5\\..\\..\\x.png").is_none());
        }
        let _ = std::fs::remove_dir_all(&base);
    }
}
