use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::Request,
    http::header,
};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use std::time::{Duration, Instant};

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

#[derive(Debug, Clone)]
pub struct SessionData {
    pub username: String,
    pub expires_at: Instant,
}

pub type ActiveSessions = Arc<RwLock<HashMap<String, SessionData>>>;

pub fn create_session_store() -> ActiveSessions {
    Arc::new(RwLock::new(HashMap::new()))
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
    let mut guard = sessions.write().await;
    guard.insert(
        token.to_string(),
        SessionData {
            username: username.to_string(),
            expires_at: Instant::now() + Duration::from_secs(SESSION_TTL_SECS),
        },
    );
}

/// 校验并续期：命中且未过期则返回用户名（同时把有效期滑到 TTL 之后）；
/// 已过期则顺手删除该 token。锁竞争下不再像旧的 `try_read` 那样误判为未登录。
pub async fn lookup_session(sessions: &ActiveSessions, token: &str) -> Option<String> {
    let mut guard = sessions.write().await;
    match guard.get_mut(token) {
        Some(data) if data.expires_at > Instant::now() => {
            data.expires_at = Instant::now() + Duration::from_secs(SESSION_TTL_SECS);
            Some(data.username.clone())
        }
        Some(_) => {
            guard.remove(token);
            None
        }
        None => None,
    }
}

pub async fn remove_session(sessions: &ActiveSessions, token: &str) {
    sessions.write().await.remove(token);
}

/// 丢弃已过期的会话（由后台清理任务周期调用）。
pub async fn cleanup_sessions(sessions: &ActiveSessions) {
    let mut guard = sessions.write().await;
    let now = Instant::now();
    guard.retain(|_, data| data.expires_at > now);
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
            let mut guard = store.write().await;
            guard.insert(
                "stale".to_string(),
                SessionData {
                    username: "bob".to_string(),
                    expires_at: Instant::now() - Duration::from_secs(1),
                },
            );
        }
        assert_eq!(lookup_session(&store, "stale").await, None);
        // 过期条目应被顺手清掉，不再占用内存
        assert!(store.read().await.get("stale").is_none());
    }

    #[test]
    fn cookie_carries_ttl_and_optional_secure() {
        let c = session_cookie("abc", false);
        assert!(c.contains("Max-Age=43200"), "{c}");
        assert!(!c.contains("Secure"), "{c}");
        assert!(session_cookie("abc", true).contains("Secure"));
    }
}
