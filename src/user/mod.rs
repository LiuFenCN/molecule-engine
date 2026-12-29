use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum UserRole {
    Admin,
    Editor,
    Author,
    Subscriber,
}

impl UserRole {
    pub fn can_publish(&self) -> bool {
        matches!(self, UserRole::Admin | UserRole::Editor | UserRole::Author)
    }

    pub fn can_manage_users(&self) -> bool {
        matches!(self, UserRole::Admin)
    }

    pub fn can_moderate(&self) -> bool {
        matches!(self, UserRole::Admin | UserRole::Editor)
    }

    pub fn display_name(&self) -> &str {
        match self {
            UserRole::Admin => "管理员",
            UserRole::Editor => "编辑",
            UserRole::Author => "作者",
            UserRole::Subscriber => "订阅者",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub password_hash: String,
    pub email: String,
    pub role: UserRole,
    pub created_at: i64,
    pub bio: Option<String>,
    pub avatar: Option<String>,
}

/// 对外安全的用户视图：剥离 `password_hash` 等敏感字段，避免密码哈希
/// 随用户列表 / 新增 / 更新响应泄露（原 `handle_users_*` 直接序列化 `User`）。
#[derive(Debug, Clone, Serialize)]
pub struct PublicUser {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub email: String,
    pub role: UserRole,
    pub created_at: i64,
    pub bio: Option<String>,
    pub avatar: Option<String>,
}

impl User {
    pub fn to_public(&self) -> PublicUser {
        PublicUser {
            id: self.id.clone(),
            username: self.username.clone(),
            display_name: self.display_name.clone(),
            email: self.email.clone(),
            role: self.role.clone(),
            created_at: self.created_at,
            bio: self.bio.clone(),
            avatar: self.avatar.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct UsersData {
    users: Vec<User>,
    last_updated: i64,
}

pub struct UserStore {
    data_path: PathBuf,
    users: Arc<RwLock<UsersData>>,
}

impl UserStore {
    pub fn new(data_dir: &Path) -> Self {
        let data_path = data_dir.join("users.json");
        let mut users = if data_path.exists() {
            match std::fs::read_to_string(&data_path) {
                Ok(raw) => serde_json::from_str::<UsersData>(&raw).unwrap_or_else(|e| {
                    let backup = Self::move_corrupt_aside(&data_path);
                    tracing::error!(
                        "users.json 解析失败（{e}），已移动到 {} 保存为取证副本；本次以空用户表启动，不会自动创建管理员",
                        backup.map(|p| p.display().to_string()).unwrap_or_else(|| "<备份失败，原文件仍在原位>".to_string())
                    );
                    UsersData::default()
                }),
                Err(e) => {
                    tracing::error!("users.json 读取失败（{e}），本次以空用户表启动，不会自动创建管理员");
                    UsersData::default()
                }
            }
        } else {
            UsersData::default()
        };

        if users.users.is_empty() {
            if let Some(admin) = bootstrap_admin_from_env() {
                tracing::warn!(
                    "已按环境变量引导创建管理员 {}，请登录后台立即改密并清空 ADMIN_BOOTSTRAP_* 环境变量",
                    admin.username
                );
                users.users.push(admin);
                users.last_updated = chrono::Utc::now().timestamp();
                // 引导出来的账号必须立刻落盘，否则重启后又要重新引导一次。
                let json = serde_json::to_string_pretty(&users)
                    .map_err(|e| e.to_string())
                    .and_then(|j| crate::fs_util::atomic_write_private(&data_path, &j).map_err(|e| e.to_string()));
                if let Err(e) = json {
                    tracing::error!("引导管理员落盘失败: {e}");
                }
            } else {
                tracing::error!(
                    "没有任何管理员账号且未设置 ADMIN_BOOTSTRAP_USERNAME/ADMIN_BOOTSTRAP_PASSWORD，\
                     后台将无法登录。请在站点 .env 里设置这两个变量后重启，\
                     或在服务器上执行 `molecule-engine admin reset --username <用户名>`。"
                );
            }
        }

        Self {
            data_path,
            users: Arc::new(RwLock::new(users)),
        }
    }

    /// 把损坏的 `users.json` 整体挪到带时间戳的副本，避免后续写入覆盖掉取证证据。
    fn move_corrupt_aside(path: &Path) -> Option<PathBuf> {
        let stamp = chrono::Local::now().format("%Y%m%d%H%M%S");
        let name = path.file_name()?.to_string_lossy().to_string();
        let backup = path.with_file_name(format!("{name}.corrupt-{stamp}"));
        if std::fs::rename(path, &backup).is_ok() {
            Some(backup)
        } else {
            None
        }
    }

    pub async fn authenticate(&self, username: &str, password: &str) -> Option<User> {
        let mut data = self.users.write().await;
        let mut found: Option<User> = None;
        for user in data.users.iter_mut() {
            // Support both username and email login
            let matches = user.username == username
                || user.email.to_lowercase() == username.to_lowercase();
            if !matches {
                continue;
            }
            if !verify_password(&user.password_hash, password) {
                return None;
            }
            // 静默升级：旧 SHA256 哈希在首次成功登录后迁移到 argon2
            if !user.password_hash.starts_with("$argon2") {
                user.password_hash = hash_password(password);
            }
            found = Some(user.clone());
            break;
        }
        if found.is_some() {
            let snapshot = UsersData {
                users: data.users.clone(),
                last_updated: chrono::Utc::now().timestamp(),
            };
            drop(data);
            let _ = self.save(&snapshot);
        }
        found
    }

    pub async fn get_user(&self, id: &str) -> Option<User> {
        let data = self.users.read().await;
        data.users.iter().find(|u| u.id == id).cloned()
    }

    pub async fn get_user_by_username(&self, username: &str) -> Option<User> {
        let data = self.users.read().await;
        data.users.iter().find(|u| u.username == username).cloned()
    }

    pub async fn get_user_by_email(&self, email: &str) -> Option<User> {
        let data = self.users.read().await;
        data.users.iter().find(|u| u.email.to_lowercase() == email.to_lowercase()).cloned()
    }

    pub async fn reset_password_by_email(&self, email: &str, new_password: &str) -> Result<(), String> {
        use argon2::{Argon2, password_hash::{SaltString, PasswordHasher}};
        
        let mut data = self.users.write().await;
        if let Some(user) = data.users.iter_mut().find(|u| u.email.to_lowercase() == email.to_lowercase()) {
            let salt = SaltString::generate(&mut rand::rngs::OsRng);
            let argon2 = Argon2::default();
            match argon2.hash_password(new_password.as_bytes(), &salt) {
                Ok(hash) => {
                    user.password_hash = hash.to_string();
                    Ok(())
                }
                Err(e) => Err(format!("密码加密失败: {}", e))
            }
        } else {
            Err("用户不存在".to_string())
        }
    }

    pub async fn list_users(&self) -> Vec<User> {
        let data = self.users.read().await;
        data.users.clone()
    }

    pub async fn add_user(
        &self,
        username: &str,
        display_name: &str,
        password: &str,
        email: &str,
        role: UserRole,
    ) -> crate::Result<User> {
        {
            let data = self.users.read().await;
            if data.users.iter().any(|u| u.username == username) {
                return Err(crate::Error::Internal(format!("用户名已存在: {}", username)));
            }
        }

        let now = chrono::Utc::now().timestamp();
        let id = format!("u{}{}", now, rand::random::<u32>());
        let user = User {
            id: id.clone(),
            username: username.to_string(),
            display_name: display_name.to_string(),
            password_hash: hash_password(password),
            email: email.to_string(),
            role,
            created_at: now,
            bio: None,
            avatar: None,
        };

        let mut data = self.users.write().await;
        data.users.push(user.clone());
        data.last_updated = now;
        let users_clone = data.users.clone();
        drop(data);
        let _ = self.save(&UsersData {
            users: users_clone,
            last_updated: now,
        });
        Ok(user)
    }

    pub async fn update_user(&self, id: &str, updates: UserUpdate) -> crate::Result<User> {
        {
            let data = self.users.read().await;
            if !data.users.iter().any(|u| u.id == id) {
                return Err(crate::Error::Internal("用户不存在".to_string()));
            }
        }

        let now = chrono::Utc::now().timestamp();
        let un = updates.username.clone();
        let dn = updates.display_name.clone();
        let em = updates.email.clone();
        let pw = updates.password.clone();
        let r = updates.role.clone();
        let b = updates.bio.clone();
        let av = updates.avatar.clone();

        {
            let mut data = self.users.write().await;
            let user = data.users.iter_mut().find(|u| u.id == id).unwrap();
            if let Some(val) = un { user.username = val; }
            if let Some(val) = dn { user.display_name = val; }
            if let Some(val) = em { user.email = val; }
            if let Some(val) = pw { user.password_hash = hash_password(&val); }
            if let Some(val) = r { user.role = val; }
            if let Some(val) = b { user.bio = Some(val); }
            if let Some(val) = av { user.avatar = if val.trim().is_empty() { None } else { Some(val) }; }
            data.last_updated = now;
        }

        let data = self.users.read().await;
        let user = data.users.iter().find(|u| u.id == id).unwrap().clone();
        let users_clone = data.users.clone();
        drop(data);
        let _ = self.save(&UsersData {
            users: users_clone,
            last_updated: now,
        });
        Ok(user)
    }

    pub async fn delete_user(&self, id: &str) -> crate::Result<()> {
        if id == "admin" {
            return Err(crate::Error::Internal("不能删除默认管理员".to_string()));
        }
        let users_clone;
        let now;
        {
            let mut data = self.users.write().await;
            data.users.retain(|u| u.id != id);
            now = chrono::Utc::now().timestamp();
            data.last_updated = now;
            users_clone = data.users.clone();
        }
        let _ = self.save(&UsersData {
            users: users_clone,
            last_updated: now,
        });
        Ok(())
    }

    fn save(&self, data: &UsersData) -> crate::Result<()> {
        let json = serde_json::to_string_pretty(data)?;
        crate::fs_util::atomic_write_private(&self.data_path, &json)?;
        Ok(())
    }
}

#[derive(Debug, Clone, Default)]
pub struct UserUpdate {
    pub username: Option<String>,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub password: Option<String>,
    pub role: Option<UserRole>,
    pub bio: Option<String>,
    pub avatar: Option<String>,
}

/// 从外部论坛（如 Flarum MySQL）批量迁入的账号。
/// `id` 建议使用稳定的外部命名空间（例如 `flarum-123`），方便重复导入时幂等更新。
#[derive(Debug, Clone)]
pub struct ImportedUser {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub email: String,
    /// 原站密码哈希（Flarum 为 bcrypt `$2y$...`）；首次登录成功后升级为 argon2。
    pub password_hash: String,
    pub created_at: i64,
    pub bio: Option<String>,
    pub avatar: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ImportUserLink {
    /// 传入的 `ImportedUser.id`
    pub imported_id: String,
    /// 最终对应的引擎账号 id（新账号或同邮箱已有账号）
    pub user_id: String,
    /// 新建了引擎账号
    pub created: bool,
    /// 通过同邮箱并入已有引擎账号（保留已有密码与角色）
    pub linked: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ImportUsersSummary {
    pub inserted: usize,
    pub updated: usize,
    pub linked: usize,
    pub skipped: usize,
    pub skipped_names: Vec<String>,
    pub links: Vec<ImportUserLink>,
}

impl UserStore {
    /// 批量导入外部账号（单次落盘）。按以下顺序幂等匹配：
    /// 1. id 相同 → 更新资料与迁移密码（不覆盖已升级为 argon2 的密码）；
    /// 2. 邮箱相同 → 并入已有账号，保留其密码与角色，只补全空白资料；
    /// 3. 用户名被其他邮箱占用 → 跳过并记录；
    /// 4. 其余新建 `Subscriber` 账号。
    pub async fn import_users(&self, incoming: Vec<ImportedUser>) -> crate::Result<ImportUsersSummary> {
        use std::collections::HashMap;
        let mut data = self.users.write().await;
        let mut summary = ImportUsersSummary::default();
        let mut changed = false;
        let mut by_id: HashMap<String, usize> = HashMap::new();
        let mut by_username: HashMap<String, usize> = HashMap::new();
        let mut by_email: HashMap<String, usize> = HashMap::new();
        for (idx, u) in data.users.iter().enumerate() {
            by_id.insert(u.id.clone(), idx);
            by_username.insert(u.username.to_lowercase(), idx);
            by_email.insert(u.email.to_lowercase(), idx);
        }

        for raw in incoming {
            let username = raw.username.trim().to_string();
            let email = raw.email.trim().to_string();
            let display_name = raw.display_name.trim().to_string();
            let valid_hash = raw.password_hash.starts_with("$2a$")
                || raw.password_hash.starts_with("$2b$")
                || raw.password_hash.starts_with("$2y$")
                || raw.password_hash.starts_with("$P$")
                || raw.password_hash.starts_with("$H$")
                || raw.password_hash.starts_with("$argon2");
            if raw.id.trim().is_empty()
                || username.is_empty()
                || !email.contains('@')
                || !valid_hash
            {
                summary.skipped += 1;
                if !username.is_empty() {
                    summary.skipped_names.push(username);
                }
                continue;
            }

            if let Some(&idx) = by_id.get(&raw.id) {
                let user = &mut data.users[idx];
                if !display_name.is_empty() {
                    user.display_name = display_name;
                }
                if let Some(bio) = raw.bio.filter(|s| !s.trim().is_empty()) {
                    user.bio = Some(bio);
                }
                if let Some(avatar) = raw.avatar.filter(|s| !s.trim().is_empty()) {
                    user.avatar = Some(avatar);
                }
                if raw.created_at > 0 && user.created_at == 0 {
                    user.created_at = raw.created_at;
                }
                // 仅在尚未升级为 argon2 时同步原站密码（首次登录后自动升级，不再回退）。
                if !user.password_hash.starts_with("$argon2")
                    && (raw.password_hash.starts_with("$2")
                        || raw.password_hash.starts_with("$P$")
                        || raw.password_hash.starts_with("$H$"))
                {
                    user.password_hash = raw.password_hash.clone();
                }
                summary.links.push(ImportUserLink {
                    imported_id: raw.id,
                    user_id: user.id.clone(),
                    created: false,
                    linked: false,
                });
                summary.updated += 1;
                changed = true;
                continue;
            }

            if let Some(&idx) = by_email.get(&email.to_lowercase()) {
                let user = &mut data.users[idx];
                if user.display_name.trim().is_empty() && !display_name.is_empty() {
                    user.display_name = display_name;
                }
                if user.bio.as_deref().unwrap_or("").trim().is_empty() {
                    if let Some(bio) = raw.bio.filter(|s| !s.trim().is_empty()) {
                        user.bio = Some(bio);
                    }
                }
                if user.avatar.as_deref().unwrap_or("").trim().is_empty() {
                    if let Some(avatar) = raw.avatar.filter(|s| !s.trim().is_empty()) {
                        user.avatar = Some(avatar);
                    }
                }
                summary.links.push(ImportUserLink {
                    imported_id: raw.id,
                    user_id: user.id.clone(),
                    created: false,
                    linked: true,
                });
                summary.linked += 1;
                changed = true;
                continue;
            }

            // 用户名不能新建重复（登录按用户名/邮箱匹配），用户名冲突时跳过，交由管理员处理。
            if by_username.contains_key(&username.to_lowercase()) {
                summary.skipped += 1;
                summary.skipped_names.push(username);
                continue;
            }

            let now = chrono::Utc::now().timestamp();
            let user = User {
                id: raw.id.clone(),
                username: username.clone(),
                display_name: if display_name.is_empty() {
                    username.clone()
                } else {
                    display_name
                },
                password_hash: raw.password_hash,
                email,
                role: UserRole::Subscriber,
                created_at: if raw.created_at > 0 { raw.created_at } else { now },
                bio: raw.bio.filter(|s| !s.trim().is_empty()),
                avatar: raw.avatar.filter(|s| !s.trim().is_empty()),
            };
            let idx = data.users.len();
            by_id.insert(user.id.clone(), idx);
            by_username.insert(username.to_lowercase(), idx);
            by_email.insert(user.email.to_lowercase(), idx);
            summary.links.push(ImportUserLink {
                imported_id: raw.id,
                user_id: user.id.clone(),
                created: true,
                linked: false,
            });
            data.users.push(user);
            summary.inserted += 1;
            changed = true;
        }

        if changed {
            data.last_updated = chrono::Utc::now().timestamp();
            let snapshot = UsersData {
                users: data.users.clone(),
                last_updated: data.last_updated,
            };
            drop(data);
            self.save(&snapshot)?;
        }
        Ok(summary)
    }
}

/// 仅从环境变量引导管理员账号，替代原先硬编码的 `admin`/`admin123` 自愈逻辑。
/// 三个变量必须齐全且非空，避免误建空口令/无邮件（无法走邮件找回）的账号。
fn bootstrap_admin_from_env() -> Option<User> {
    let username = std::env::var("ADMIN_BOOTSTRAP_USERNAME").ok()?;
    let password = std::env::var("ADMIN_BOOTSTRAP_PASSWORD").ok()?;
    let email = std::env::var("ADMIN_BOOTSTRAP_EMAIL").ok()?;
    admin_from_values(&username, &password, &email)
}

/// `bootstrap_admin_from_env` 的纯校验+构造部分，单独拆出来是为了能在不改动
/// 进程环境变量（测试里并发共享）的情况下验证拒绝规则。
fn admin_from_values(username: &str, password: &str, email: &str) -> Option<User> {
    let username = username.trim();
    let email = email.trim();
    if username.is_empty()
        || username.len() > 64
        || username.chars().any(|c| c.is_control() || c.is_whitespace())
        || password.is_empty()
        || !email.contains('@')
    {
        tracing::error!(
            "ADMIN_BOOTSTRAP_* 不完整或不合法（需用户名/密码/含 @ 的邮箱），不创建管理员"
        );
        return None;
    }
    let now = chrono::Utc::now().timestamp();
    Some(User {
        id: format!("u{now}bootstrap"),
        username: username.to_string(),
        display_name: username.to_string(),
        password_hash: hash_password(password),
        email: email.to_string(),
        role: UserRole::Admin,
        created_at: now,
        bio: None,
        avatar: None,
    })
}

// 密码哈希统一使用 argon2（OWASP 推荐），废除原先 SHA256 + 硬编码盐的弱实现。
// 为兼容已存在的用户数据（旧哈希为 SHA256），`verify_password` 先尝试 argon2，
// 失败再回退 SHA256 比对；`authenticate` 在登录成功后静默升级为 argon2。
fn hash_password(password: &str) -> String {
    use argon2::{password_hash::SaltString, Argon2, PasswordHasher};
    let salt = SaltString::generate(&mut rand::rngs::OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .unwrap_or_else(|_| legacy_sha256_hash(password))
}

fn verify_password(hash: &str, password: &str) -> bool {
    if hash.starts_with("$argon2") {
        return verify_argon2(hash, password);
    }
    // Flarum 迁移账号保留原 bcrypt 哈希（PHP 的 $2y$ 前缀），校验成功后由
    // `authenticate` 静默升级为 argon2。
    if hash.starts_with("$2a$") || hash.starts_with("$2b$") || hash.starts_with("$2y$") {
        return bcrypt::verify(password, hash).unwrap_or(false);
    }
    // 早期从 WordPress/phpass 体系迁入的老账号使用 `$P$B...` 便携哈希；
    // 同样校验成功后由 `authenticate` 静默升级为 argon2。
    if hash.starts_with("$P$") || hash.starts_with("$H$") {
        return verify_phpass(hash, password);
    }
    // 旧格式：SHA256 + 硬编码盐（仅用于已存数据的平滑迁移）
    legacy_sha256_hash(password) == hash
}

/// 校验 portable phpass 哈希（`$P$`/`$H$`，WordPress 及老 Flarum 站点常见）。
/// 格式：`$P$` + 1 位迭代次数 log2 字符 + 8 位盐 + 22 位哈希，共 34 字符。
fn verify_phpass(hash: &str, password: &str) -> bool {
    use md5::{Digest, Md5};
    const ITOA64: &[u8] = b"./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    let bytes = hash.as_bytes();
    if bytes.len() != 34
        || !hash.is_ascii()
        || !(hash.starts_with("$P$") || hash.starts_with("$H$"))
    {
        return false;
    }
    let Some(count_log2) = ITOA64.iter().position(|&c| c == bytes[3]) else {
        return false;
    };
    if !(7..=30).contains(&count_log2) {
        return false;
    }
    let salt = &hash[4..12];
    let mut digest = {
        let mut h = Md5::new();
        h.update(salt.as_bytes());
        h.update(password.as_bytes());
        h.finalize().to_vec()
    };
    let count = 1usize << count_log2;
    for _ in 0..count {
        let mut h = Md5::new();
        h.update(&digest);
        h.update(password.as_bytes());
        digest = h.finalize().to_vec();
    }
    let encoded = phpass_encode64(&digest[..16]);
    encoded.len() == 22 && encoded.as_str() == &hash[12..]
}

/// phpass 自定义 base64 编码（16 字节 → 22 字符），与 `verify_phpass` 配套。
fn phpass_encode64(input: &[u8]) -> String {
    const ITOA64: &[u8] = b"./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    let count = input.len();
    let mut out = String::with_capacity(22);
    let mut i = 0usize;
    while i < count {
        let mut value = input[i] as usize;
        i += 1;
        out.push(ITOA64[value & 0x3f] as char);
        if i < count {
            value |= (input[i] as usize) << 8;
        }
        out.push(ITOA64[(value >> 6) & 0x3f] as char);
        if i >= count {
            break;
        }
        i += 1;
        if i < count {
            value |= (input[i] as usize) << 16;
        }
        out.push(ITOA64[(value >> 12) & 0x3f] as char);
        if i >= count {
            break;
        }
        i += 1;
        out.push(ITOA64[(value >> 18) & 0x3f] as char);
    }
    out
}

fn verify_argon2(hash: &str, password: &str) -> bool {
    use argon2::{password_hash::{PasswordHash, PasswordVerifier}, Argon2};
    match PasswordHash::new(hash) {
        Ok(parsed) => Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok(),
        Err(_) => false,
    }
}

fn legacy_sha256_hash(password: &str) -> String {
    use sha2::{Digest, Sha256};
    const SALT: &str = "site_engine_default_salt_change_me";
    let mut hasher = Sha256::new();
    hasher.update(format!("{}{}", password, SALT));
    format!("{:x}", hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每个用例一个独立临时目录，避免用例之间互相污染 users.json。
    fn temp_data_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "molecule-engine-user-store-{tag}-{}-{}",
            std::process::id(),
            rand::random::<u32>()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 安全不变量：任何情况下都不能凭空出现能用 `admin123` 登录的账号。
    fn assert_no_default_admin(store: &UserStore) {
        let data = store.users.try_read().expect("新建的 store 不该被占用");
        for u in &data.users {
            assert!(
                !(u.username == "admin" && verify_password(&u.password_hash, "admin123")),
                "users.json 异常时不得自动创建 admin/admin123"
            );
        }
    }

    #[test]
    fn missing_users_json_never_yields_default_admin() {
        let dir = temp_data_dir("missing");
        let store = UserStore::new(&dir);
        assert_no_default_admin(&store);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_users_json_is_moved_aside_not_silently_replaced() {
        let dir = temp_data_dir("corrupt");
        std::fs::write(dir.join("users.json"), "{ this is not json").unwrap();
        let store = UserStore::new(&dir);

        assert!(
            !dir.join("users.json").exists(),
            "损坏文件应被挪走，避免后续写入覆盖取证证据"
        );
        let backups: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with("users.json.corrupt-"))
            .collect();
        assert_eq!(backups.len(), 1, "应留下恰好一个取证副本: {backups:?}");
        assert_no_default_admin(&store);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bootstrap_rejects_incomplete_or_invalid_credentials() {
        // 用户名/密码/邮箱任一不合格都不能建号
        assert!(admin_from_values("", "pw", "a@b.co").is_none());
        assert!(admin_from_values("ops", "", "a@b.co").is_none());
        assert!(admin_from_values("ops", "pw", "no-at-sign").is_none());
        assert!(admin_from_values("two words", "pw", "a@b.co").is_none());
        assert!(admin_from_values(&"x".repeat(65), "pw", "a@b.co").is_none());
    }

    #[test]
    fn bootstrap_creates_single_argon2_admin() {
        let admin = admin_from_values("  ops  ", "sup3r-secret", " ops@example.com ")
            .expect("合格凭据应能引导管理员");
        assert_eq!(admin.username, "ops", "用户名应去掉首尾空白");
        assert_eq!(admin.role, UserRole::Admin);
        assert!(admin.password_hash.starts_with("$argon2"));
        assert!(verify_password(&admin.password_hash, "sup3r-secret"));
        assert!(!verify_password(&admin.password_hash, "admin123"));
    }

    #[test]
    fn verifies_flarum_2y_bcrypt_hash() {
        let hash = "$2y$10$cepaDdsWqmhKYHZUpm342eg2J3LC89jRwVt3BgWcuVoLHI3Q1UAJ2";
        assert!(verify_password(hash, "ForumTest123!"));
        assert!(!verify_password(hash, "wrong"));
    }

    #[test]
    fn verifies_phpass_p_hash() {
        // 参考向量由 PHP portable phpass 实现生成
        let hash = "$P$Babcdefghx/yNDUqhjzalSZ/q97Kdr0";
        assert!(verify_password(hash, "CorrectHorse!9"));
        assert!(!verify_password(hash, "wrong"));
        let high = "$P$9zzzzzzzzmC8GV6laW/fVVDPROx5u1.";
        assert!(verify_password(high, "x"));
        assert!(!verify_password(high, "x!"));
    }

    #[tokio::test]
    async fn phpass_login_upgrades_to_argon2_and_import_accepts_p_hash() {
        let dir = temp_data_dir("phpass-upgrade");
        let store = UserStore::new(&dir);
        let summary = store
            .import_users(vec![ImportedUser {
                id: "flarum-179".to_string(),
                username: "li17".to_string(),
                display_name: "Li17".to_string(),
                email: "li17@example.com".to_string(),
                password_hash: "$P$Babcdefghx/yNDUqhjzalSZ/q97Kdr0".to_string(),
                created_at: 1700000000,
                bio: None,
                avatar: None,
            }])
            .await
            .unwrap();
        assert_eq!(summary.inserted, 1);
        assert_eq!(summary.skipped, 0);
        assert!(store.authenticate("li17", "wrong").await.is_none());
        let logged = store.authenticate("li17", "CorrectHorse!9").await.expect("phpass 旧密码应可登录");
        assert!(logged.password_hash.starts_with("$argon2"), "登录后应升级为 argon2");
        assert_eq!(store.get_user("flarum-179").await.unwrap().password_hash, logged.password_hash);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn flarum_bcrypt_login_upgrades_to_argon2_and_persists() {
        let dir = temp_data_dir("bcrypt-upgrade");
        let store = UserStore::new(&dir);
        let summary = store
            .import_users(vec![ImportedUser {
                id: "flarum-1".to_string(),
                username: "alice".to_string(),
                display_name: "小爱".to_string(),
                email: "alice@example.com".to_string(),
                password_hash: "$2y$10$cepaDdsWqmhKYHZUpm342eg2J3LC89jRwVt3BgWcuVoLHI3Q1UAJ2".to_string(),
                created_at: 1700000000,
                bio: Some("Flarum 老用户".to_string()),
                avatar: None,
            }])
            .await
            .unwrap();
        assert_eq!(summary.inserted, 1);
        assert_eq!(summary.links[0].user_id, "flarum-1");

        assert!(store.authenticate("alice", "wrong").await.is_none());
        let logged = store.authenticate("alice", "ForumTest123!").await.expect("bcrypt 旧密码应可登录");
        assert_eq!(logged.id, "flarum-1");
        assert!(logged.password_hash.starts_with("$argon2"), "登录后应升级为 argon2");

        let reloaded = UserStore::new(&dir);
        let persisted = reloaded.get_user("flarum-1").await.unwrap();
        assert!(persisted.password_hash.starts_with("$argon2"));
        assert!(reloaded.authenticate("alice@example.com", "ForumTest123!").await.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn import_users_is_idempotent_and_links_by_email_without_overwriting_password() {
        let dir = temp_data_dir("import-dedupe");
        let store = UserStore::new(&dir);
        let bob_existing = store
            .add_user("bob", "Bob", "LocalPass123!", "bob@example.com", UserRole::Subscriber)
            .await
            .unwrap();
        let bcrypt_hash = "$2y$10$cepaDdsWqmhKYHZUpm342eg2J3LC89jRwVt3BgWcuVoLHI3Q1UAJ2".to_string();
        let first = store
            .import_users(vec![
                ImportedUser {
                    id: "flarum-1".to_string(),
                    username: "alice".to_string(),
                    display_name: "Alice".to_string(),
                    email: "alice@example.com".to_string(),
                    password_hash: bcrypt_hash.clone(),
                    created_at: 0,
                    bio: None,
                    avatar: None,
                },
                ImportedUser {
                    id: "flarum-2".to_string(),
                    username: "bob_old".to_string(),
                    display_name: "Old Bob".to_string(),
                    email: "BOB@example.com".to_string(),
                    password_hash: bcrypt_hash.clone(),
                    created_at: 0,
                    bio: Some("补全简介".to_string()),
                    avatar: None,
                },
                ImportedUser {
                    id: "flarum-3".to_string(),
                    username: "alice".to_string(),
                    display_name: "抢名".to_string(),
                    email: "other@example.com".to_string(),
                    password_hash: bcrypt_hash.clone(),
                    created_at: 0,
                    bio: None,
                    avatar: None,
                },
            ])
            .await
            .unwrap();
        assert_eq!(first.inserted, 1);
        assert_eq!(first.linked, 1);
        assert_eq!(first.skipped, 1);
        assert_eq!(first.links.iter().find(|l| l.imported_id == "flarum-2").unwrap().user_id, bob_existing.id);
        assert!(store.authenticate("bob", "LocalPass123!").await.is_some());
        assert!(store.authenticate("bob", "ForumTest123!").await.is_none());

        let second = store
            .import_users(vec![ImportedUser {
                id: "flarum-1".to_string(),
                username: "alice".to_string(),
                display_name: "Alice 新名字".to_string(),
                email: "alice@example.com".to_string(),
                password_hash: bcrypt_hash.clone(),
                created_at: 0,
                bio: None,
                avatar: None,
            }])
            .await
            .unwrap();
        assert_eq!(second.updated, 1);
        assert_eq!(second.inserted, 0);
        let alice = store.get_user("flarum-1").await.unwrap();
        assert_eq!(alice.display_name, "Alice 新名字");
        assert_eq!(store.list_users().await.len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
