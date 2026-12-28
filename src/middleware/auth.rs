use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::Request,
    http::header,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn hash_password(password: &str) -> String {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    let hash = argon2.hash_password(password.as_bytes(), &salt).unwrap();
    hash.to_string()
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    if let Ok(parsed_hash) = PasswordHash::new(hash) {
        Argon2::default().verify_password(password.as_bytes(), &parsed_hash).is_ok()
    } else {
        false
    }
}

const SESSION_COOKIE_NAME: &str = "site_admin_session";
const SESSION_TOKEN_LENGTH: usize = 32;

/// 会话有效期。原实现的 token 永不过期：只要 cookie 还在，被盗/遗留在公共机上
/// 的会话就能一直改文章、加管理员。这里给 12 小时绝对过期，并在每次命中时滑窗续期
/// （有活动才续，闲置超过 TTL 即失效），与 Cookie 上的 Max-Age 保持一致。
pub const SESSION_TTL_SECS: u64 = 12 * 3600;
const SESSION_FILE_NAME: &str = "sessions.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionData {
    pub username: String,
    /// Unix 时间戳（秒）。用绝对时间才能跨进程重启恢复。
    pub expires_at: u64,
}

/// 登录会话存储：内存表 + `data/sessions.json` 落盘。
///
/// 之前会话只放内存里，每次部署、重启或进程崩溃都会把所有已登录用户踢下线，
/// 表现为“刷新一下登录态就没了”。现在登录/登出/清理时原子落盘，启动时自动恢复，
/// 同时保留 12 小时过期与滑窗续期。
pub struct SessionStore {
    path: Option<PathBuf>,
    sessions: Mutex<HashMap<String, SessionData>>,
}

pub type ActiveSessions = Arc<SessionStore>;

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn create_session_store() -> ActiveSessions {
    Arc::new(SessionStore {
        path: None,
        sessions: Mutex::new(HashMap::new()),
    })
}

/// 打开指定数据目录下的持久化会话存储；文件损坏时按空会话处理，不阻塞启动。
pub fn open_session_store(data_dir: &Path) -> ActiveSessions {
    let path = data_dir.join(SESSION_FILE_NAME);
    let now = now_unix();
    let sessions: HashMap<String, SessionData> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<HashMap<String, SessionData>>(&raw).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|(_, data)| data.expires_at > now)
        .collect();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let store = Arc::new(SessionStore {
        path: Some(path),
        sessions: Mutex::new(sessions),
    });
    save_sessions(&store);
    store
}

fn save_sessions(store: &SessionStore) {
    let Some(path) = &store.path else { return };
    let guard = match store.sessions.lock() {
        Ok(g) => g,
        Err(e) => e.into_inner(),
    };
    let Ok(json) = serde_json::to_string(&*guard) else { return };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, json).is_err() {
        return;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    if std::fs::rename(&tmp, path).is_err() {
        // Windows 下目标文件存在时 rename 可能失败：先删除再替换。
        let _ = std::fs::remove_file(path);
        let _ = std::fs::rename(&tmp, path);
    }
}

pub fn generate_session_token() -> String {
    let bytes: Vec<u8> = (0..SESSION_TOKEN_LENGTH)
        .map(|_| rand::random::<u8>())
        .collect();
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// 供鉴权中间件在「会话指向的用户已不存在」时定位并作废对应 token。
pub fn extract_session_token(request: &Request) -> Option<String> {
    let cookies = request.headers().get(header::COOKIE)?;
    let cookie_str = cookies.to_str().ok()?;
    
    let token = cookie_str
        .split(';')
        .map(|s| s.trim())
        .find(|s| s.starts_with(&format!("{}=", SESSION_COOKIE_NAME)))
        .map(|s| &s[SESSION_COOKIE_NAME.len() + 1..])?;

    Some(token.to_string())
}

/// 登记一个新会话。
pub async fn insert_session(sessions: &ActiveSessions, token: &str, username: &str) {
    {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(
            token.to_string(),
            SessionData {
                username: username.to_string(),
                expires_at: now_unix() + SESSION_TTL_SECS,
            },
        );
    }
    save_sessions(sessions);
}

/// 校验并续期：命中且未过期则返回用户名（同时把有效期滑到 TTL 之后）；
/// 已过期则顺手删除该 token。锁竞争下不再像旧的 `try_read` 那样误判为未登录。
/// 续期只改内存值，不每次请求都写盘；登录时的过期时间已经落盘，重启后仍保持 12 小时会话。
pub async fn lookup_session(sessions: &ActiveSessions, token: &str) -> Option<String> {
    let now = now_unix();
    let mut removed_expired = false;
    let result = {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        match guard.get_mut(token) {
            Some(data) if data.expires_at > now => {
                data.expires_at = now + SESSION_TTL_SECS;
                Some(data.username.clone())
            }
            Some(_) => {
                guard.remove(token);
                removed_expired = true;
                None
            }
            None => None,
        }
    };
    if removed_expired {
        save_sessions(sessions);
    }
    result
}

pub async fn remove_session(sessions: &ActiveSessions, token: &str) {
    {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(token);
    }
    save_sessions(sessions);
}

/// 丢弃已过期的会话（由后台清理任务周期调用）。
pub async fn cleanup_sessions(sessions: &ActiveSessions) {
    let now = now_unix();
    {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard.retain(|_, data| data.expires_at > now);
    }
    save_sessions(sessions);
}

/// 已通过鉴权的登录用户，由鉴权中间件写入请求扩展，供 handler 读取。
///
/// 之前 `check_session` 定义了却从未被调用，导致约 80 个 `/admin/*` 接口完全裸奔：
/// 任何人都能改文章、加管理员、下载备份、读取 config.toml。
#[derive(Debug, Clone)]
pub struct AuthUser {
    pub username: String,
    pub role: crate::user::UserRole,
}

impl AuthUser {
    pub fn is_admin(&self) -> bool {
        matches!(self.role, crate::user::UserRole::Admin)
    }
}

/// 构造 Set-Cookie 头。未启用 HTTPS 时不下发 Secure，避免本地开发直接登录不上。
pub fn session_cookie(token: &str, force_https: bool) -> String {
    let mut cookie = format!(
        "{}={}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}",
        SESSION_COOKIE_NAME, token, SESSION_TTL_SECS
    );
    if force_https {
        cookie.push_str("; Secure");
    }
    cookie
}

pub fn expired_session_cookie(force_https: bool) -> &'static str {
    if force_https {
        "site_admin_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure"
    } else {
        "site_admin_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn session_round_trip_and_remove() {
        let store = create_session_store();
        insert_session(&store, "tok1", "alice").await;
        assert_eq!(lookup_session(&store, "tok1").await.as_deref(), Some("alice"));
        remove_session(&store, "tok1").await;
        assert_eq!(lookup_session(&store, "tok1").await, None);
    }

    #[tokio::test]
    async fn expired_session_is_rejected_and_purged() {
        let store = create_session_store();
        {
            let mut guard = store.sessions.lock().unwrap();
            guard.insert(
                "stale".to_string(),
                SessionData {
                    username: "bob".to_string(),
                    expires_at: now_unix().saturating_sub(1),
                },
            );
        }
        assert_eq!(lookup_session(&store, "stale").await, None);
        // 过期条目应被顺手清掉，不再占用内存
        assert!(store.sessions.lock().unwrap().get("stale").is_none());
    }

    #[tokio::test]
    async fn session_survives_store_reopen() {
        let dir = std::env::temp_dir().join(format!(
            "molecule-engine-session-test-{}",
            now_unix()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        {
            let store = open_session_store(&dir);
            insert_session(&store, "persist-token", "alice").await;
        }
        let reopened = open_session_store(&dir);
        assert_eq!(
            lookup_session(&reopened, "persist-token").await.as_deref(),
            Some("alice")
        );
        remove_session(&reopened, "persist-token").await;
        let after_logout = open_session_store(&dir);
        assert_eq!(lookup_session(&after_logout, "persist-token").await, None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cookie_carries_ttl_and_optional_secure() {
        let c = session_cookie("abc", false);
        assert!(c.contains("Max-Age=43200"), "{c}");
        assert!(!c.contains("Secure"), "{c}");
        assert!(session_cookie("abc", true).contains("Secure"));
    }
}
