use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::Request,
    http::{header, HeaderMap},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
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

/// 会话有效期：30 天，并在每次命中时滑窗续期。
pub const SESSION_TTL_SECS: u64 = 30 * 24 * 3600;
/// 会话距上次续期超过 1 天才再次下发 Cookie / 落盘，避免每个请求都写盘。
const SESSION_RENEW_INTERVAL_SECS: u64 = 24 * 3600;
const SESSION_FILE_NAME: &str = "sessions.json";
const SESSION_FILE_VERSION: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionData {
    pub username: String,
    /// Unix 时间戳（秒）。用绝对时间才能跨进程重启恢复。
    pub expires_at: u64,
}

/// 落盘格式：v2 使用 `{version, sessions}`，key 为 token 的 SHA-256（不落明文 token）。
/// 旧版是扁平的 `{token: SessionData}`，加载时兼容迁移。
#[derive(Serialize, Deserialize)]
struct PersistedSessions {
    version: u32,
    sessions: HashMap<String, SessionData>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum SessionFile {
    V2(PersistedSessions),
    Legacy(HashMap<String, SessionData>),
}

/// 登录会话存储：内存表 + `data/sessions.json` 落盘。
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

/// 会话 token 只以 SHA-256 形式保存（内存 key 与落盘 key 一致），
/// 即使 `sessions.json` 泄露也无法直接拿它冒充登录会话。
fn session_key(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hasher.finalize().iter().map(|b| format!("{:02x}", b)).collect()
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
    let mut migrated = false;
    let raw_sessions: HashMap<String, SessionData> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<SessionFile>(&raw).ok())
        .map(|parsed| match parsed {
            SessionFile::V2(p) if p.version >= SESSION_FILE_VERSION => p.sessions,
            SessionFile::V2(p) => {
                // 未来不会出现更低版本；保守处理为旧式键
                migrated = true;
                p.sessions
                    .into_iter()
                    .map(|(k, v)| (session_key(&k), v))
                    .collect()
            }
            SessionFile::Legacy(map) => {
                migrated = true;
                map.into_iter()
                    .map(|(token, data)| (session_key(&token), data))
                    .collect()
            }
        })
        .unwrap_or_default();
    let sessions: HashMap<String, SessionData> = raw_sessions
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
    if migrated || !store.path.as_ref().map(|p| p.exists()).unwrap_or(false) {
        save_sessions(&store);
    }
    store
}

fn save_sessions(store: &SessionStore) {
    let Some(path) = &store.path else { return };
    let guard = match store.sessions.lock() {
        Ok(g) => g,
        Err(e) => e.into_inner(),
    };
    let persisted = PersistedSessions {
        version: SESSION_FILE_VERSION,
        sessions: guard.clone(),
    };
    let Ok(json) = serde_json::to_string(&persisted) else { return };
    drop(guard);
    // atomic_write_private 会以 0600 创建临时文件（Unix），并处理 Windows 覆盖问题。
    if crate::fs_util::atomic_write_private(path, &json).is_err() {
        // 兜底：Windows 下 rename 偶发失败时先删除再替换（正常情况下不会走到）。
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, &json).is_ok() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
            }
            let _ = std::fs::remove_file(path);
            let _ = std::fs::rename(&tmp, path);
        }
    }
}

pub fn generate_session_token() -> String {
    let bytes: Vec<u8> = (0..SESSION_TOKEN_LENGTH)
        .map(|_| rand::random::<u8>())
        .collect();
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// 从 Cookie 头中提取原始会话 token（未哈希，仅用于回传/日志定位）。
pub fn session_token_from_headers(headers: &HeaderMap) -> Option<String> {
    let cookies = headers.get(header::COOKIE)?;
    let cookie_str = cookies.to_str().ok()?;
    cookie_str
        .split(';')
        .map(|s| s.trim())
        .find(|s| s.starts_with(&format!("{}=", SESSION_COOKIE_NAME)))
        .map(|s| s[SESSION_COOKIE_NAME.len() + 1..].to_string())
        .filter(|t| !t.is_empty())
}

/// 供鉴权中间件在「会话指向的用户已不存在」时定位并作废对应 token。
pub fn extract_session_token(request: &Request) -> Option<String> {
    session_token_from_headers(request.headers())
}

/// 登记一个新会话。
pub async fn insert_session(sessions: &ActiveSessions, token: &str, username: &str) {
    {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(
            session_key(token),
            SessionData {
                username: username.to_string(),
                expires_at: now_unix() + SESSION_TTL_SECS,
            },
        );
    }
    save_sessions(sessions);
}

/// 校验并续期：返回用户名以及是否需要重新下发 Cookie（至少 1 天未续期）。
/// 已过期则顺手删除；命中后把有效期滑到 30 天后，但落盘最多每天一次。
pub async fn lookup_session_info(sessions: &ActiveSessions, token: &str) -> Option<(String, bool)> {
    let now = now_unix();
    let key = session_key(token);
    let mut removed_expired = false;
    let mut should_renew = false;
    let result = {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        match guard.get_mut(&key) {
            Some(data) if data.expires_at > now => {
                let target = now + SESSION_TTL_SECS;
                should_renew = data.expires_at < target.saturating_sub(SESSION_RENEW_INTERVAL_SECS);
                data.expires_at = target;
                Some((data.username.clone(), should_renew))
            }
            Some(_) => {
                guard.remove(&key);
                removed_expired = true;
                None
            }
            None => None,
        }
    };
    if removed_expired || should_renew {
        save_sessions(sessions);
    }
    result
}

pub async fn lookup_session(sessions: &ActiveSessions, token: &str) -> Option<String> {
    lookup_session_info(sessions, token).await.map(|(username, _)| username)
}

/// 滑动续期中间件：登录态访问时自动延长服务端会话，并按天重新下发 30 天 Max-Age 的 Cookie。
/// 登录、登出、注册接口跳过，避免覆盖这些接口自己下发的 Set-Cookie。
pub async fn refresh_session_cookie_middleware(
    axum::extract::State(state): axum::extract::State<crate::server::AppState>,
    request: Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let path = request.uri().path();
    let skip = matches!(
        path,
        "/api/auth/login" | "/api/auth/logout" | "/api/auth/register"
    );
    let mut renewed_cookie = None;
    if !skip {
        if let Some(token) = extract_session_token(&request) {
            if let Some((_, should_renew)) =
                lookup_session_info(&state.sessions, &token).await
            {
                if should_renew {
                    renewed_cookie = Some(session_cookie(&token, state.config.server.force_https));
                }
            }
        }
    }
    let mut response = next.run(request).await;
    if let Some(cookie) = renewed_cookie {
        if let Ok(value) = axum::http::HeaderValue::from_str(&cookie) {
            response.headers_mut().append(header::SET_COOKIE, value);
        }
    }
    response
}

pub async fn remove_session(sessions: &ActiveSessions, token: &str) {
    {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(&session_key(token));
    }
    save_sessions(sessions);
}

/// 吊销指定用户名的全部会话（改密、删号、管理员重置时调用），返回吊销数量。
pub async fn revoke_user_sessions(sessions: &ActiveSessions, username: &str) -> usize {
    let removed = {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let before = guard.len();
        guard.retain(|_, data| data.username != username);
        before - guard.len()
    };
    if removed > 0 {
        save_sessions(sessions);
    }
    removed
}

/// 吊销指定用户的其他会话，保留当前会话（改密后自己不掉线）。
/// `keep_token` 为原始 Cookie token；为空则视为吊销全部。
pub async fn revoke_other_sessions(
    sessions: &ActiveSessions,
    username: &str,
    keep_token: Option<&str>,
) -> usize {
    let keep_key = keep_token.map(session_key);
    let removed = {
        let mut guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let before = guard.len();
        guard.retain(|key, data| {
            if data.username != username {
                return true;
            }
            keep_key.as_deref().map(|k| k == key).unwrap_or(false)
        });
        before - guard.len()
    };
    if removed > 0 {
        save_sessions(sessions);
    }
    removed
}

/// 某个用户当前的有效会话数量。
pub async fn count_user_sessions(sessions: &ActiveSessions, username: &str) -> usize {
    let now = now_unix();
    let guard = sessions.sessions.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .values()
        .filter(|d| d.username == username && d.expires_at > now)
        .count()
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
                session_key("stale"),
                SessionData {
                    username: "bob".to_string(),
                    expires_at: now_unix().saturating_sub(1),
                },
            );
        }
        assert_eq!(lookup_session(&store, "stale").await, None);
        // 过期条目应被顺手清掉，不再占用内存
        assert!(store.sessions.lock().unwrap().get(&session_key("stale")).is_none());
    }

    #[tokio::test]
    async fn session_survives_store_reopen_and_token_not_stored_in_plaintext() {
        let dir = std::env::temp_dir().join(format!(
            "molecule-engine-session-test-{}-{}",
            now_unix(),
            rand::random::<u32>()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        {
            let store = open_session_store(&dir);
            insert_session(&store, "persist-token", "alice").await;
        }
        let raw = std::fs::read_to_string(dir.join(SESSION_FILE_NAME)).unwrap();
        assert!(!raw.contains("persist-token"), "明文 token 不应落盘");
        assert!(raw.contains(&session_key("persist-token")), "应保存哈希后的会话键");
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

    #[tokio::test]
    async fn legacy_plaintext_session_file_is_migrated_on_open() {
        let dir = std::env::temp_dir().join(format!(
            "molecule-engine-session-legacy-{}-{}",
            now_unix(),
            rand::random::<u32>()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let legacy = serde_json::json!({
            "legacy-token": { "username": "olduser", "expires_at": now_unix() + 3600 }
        });
        std::fs::write(dir.join(SESSION_FILE_NAME), legacy.to_string()).unwrap();
        let store = open_session_store(&dir);
        assert_eq!(
            lookup_session(&store, "legacy-token").await.as_deref(),
            Some("olduser")
        );
        let raw = std::fs::read_to_string(dir.join(SESSION_FILE_NAME)).unwrap();
        assert!(!raw.contains("legacy-token"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn revoke_other_sessions_keeps_current_and_revoke_all_clears() {
        let store = create_session_store();
        insert_session(&store, "t1", "alice").await;
        insert_session(&store, "t2", "alice").await;
        insert_session(&store, "t3", "bob").await;
        let removed = revoke_other_sessions(&store, "alice", Some("t1")).await;
        assert_eq!(removed, 1);
        assert!(lookup_session(&store, "t1").await.is_some());
        assert!(lookup_session(&store, "t2").await.is_none());
        assert!(lookup_session(&store, "t3").await.is_some());
        assert_eq!(revoke_user_sessions(&store, "alice").await, 1);
        assert!(lookup_session(&store, "t1").await.is_none());
        assert!(lookup_session(&store, "t3").await.is_some());
    }

    #[test]
    fn cookie_carries_ttl_and_optional_secure() {
        let c = session_cookie("abc", false);
        assert!(c.contains("Max-Age=2592000"), "{c}");
        assert!(!c.contains("Secure"), "{c}");
        assert!(session_cookie("abc", true).contains("Secure"));
    }
}