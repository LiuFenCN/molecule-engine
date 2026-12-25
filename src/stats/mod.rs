use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DailyStats {
    pub date: String,
    pub page_views: u64,
    pub unique_visitors: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PageStats {
    pub path: String,
    pub views: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SiteStats {
    pub total_page_views: u64,
    pub total_unique_visitors: u64,
    pub daily_stats: Vec<DailyStats>,
    pub top_pages: Vec<PageStats>,
    pub device_stats: DeviceStats,
    pub browser_stats: Vec<NameCount>,
    pub os_stats: Vec<NameCount>,
    pub referrer_stats: Vec<NameCount>,
    pub last_updated: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DeviceStats {
    pub desktop: u64,
    pub mobile: u64,
    pub tablet: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct NameCount {
    pub name: String,
    pub count: u64,
}

pub struct StatsStore {
    data_path: PathBuf,
    stats: Arc<RwLock<SiteStats>>,
    ip_tracker: Arc<RwLock<HashMap<String, HashMap<String, bool>>>>, // date -> ip -> visited
}

impl StatsStore {
    pub fn new(data_dir: &Path) -> Self {
        let _ = std::fs::create_dir_all(data_dir);
        let data_path = data_dir.join("stats.json");
        let stats = if data_path.exists() {
            std::fs::read_to_string(&data_path)
                .ok()
                .and_then(|s| serde_json::from_str::<SiteStats>(&s).ok())
                .unwrap_or_default()
        } else {
            SiteStats::default()
        };

        let mut ip_tracker: HashMap<String, HashMap<String, bool>> = HashMap::new();
        for day in &stats.daily_stats {
            ip_tracker.insert(day.date.clone(), HashMap::new());
        }

        Self {
            data_path,
            stats: Arc::new(RwLock::new(stats)),
            ip_tracker: Arc::new(RwLock::new(ip_tracker)),
        }
    }

    pub async fn record_visit(&self, path: &str, ip: &str) {
        self.record_visit_with_ua(path, ip, "", "").await
    }

    pub async fn record_visit_with_ua(&self, path: &str, ip: &str, user_agent: &str, referer: &str) {
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let mut stats = self.stats.write().await;
        let mut ip_tracker = self.ip_tracker.write().await;

        stats.total_page_views += 1;

        let is_new_visitor = {
            let day_ips = ip_tracker.entry(today.clone()).or_default();
            if !day_ips.contains_key(ip) {
                day_ips.insert(ip.to_string(), true);
                true
            } else {
                false
            }
        };

        let mut found_day = false;
        for day in &mut stats.daily_stats {
            if day.date == today {
                day.page_views += 1;
                if is_new_visitor {
                    day.unique_visitors += 1;
                }
                found_day = true;
                break;
            }
        }

        if !found_day {
            stats.daily_stats.push(DailyStats {
                date: today.clone(),
                page_views: 1,
                unique_visitors: if is_new_visitor { 1 } else { 0 },
            });
        }

        if is_new_visitor {
            stats.total_unique_visitors += 1;
        }

        let mut found_page = false;
        for page in &mut stats.top_pages {
            if page.path == path {
                page.views += 1;
                found_page = true;
                break;
            }
        }
        if !found_page {
            stats.top_pages.push(PageStats {
                path: path.to_string(),
                views: 1,
            });
        }

        stats.top_pages.sort_by(|a, b| b.views.cmp(&a.views));
        stats.top_pages.truncate(50);

        if !user_agent.is_empty() {
            let ua = user_agent.to_lowercase();
            if ua.contains("mobile") || ua.contains("android") || ua.contains("iphone") {
                stats.device_stats.mobile += 1;
            } else if ua.contains("ipad") || ua.contains("tablet") {
                stats.device_stats.tablet += 1;
            } else {
                stats.device_stats.desktop += 1;
            }

            let browser = if ua.contains("edg/") { "Edge" }
                else if ua.contains("chrome/") && !ua.contains("edg/") { "Chrome" }
                else if ua.contains("safari/") && !ua.contains("chrome/") { "Safari" }
                else if ua.contains("firefox/") { "Firefox" }
                else if ua.contains("opera/") || ua.contains("opr/") { "Opera" }
                else { "Other" };
            Self::increment_name_count(&mut stats.browser_stats, browser, 10);

            let os = if ua.contains("windows") { "Windows" }
                else if ua.contains("mac os") { "macOS" }
                else if ua.contains("linux") && !ua.contains("android") { "Linux" }
                else if ua.contains("android") { "Android" }
                else if ua.contains("iphone") || ua.contains("ipad") { "iOS" }
                else { "Other" };
            Self::increment_name_count(&mut stats.os_stats, os, 10);
        }

        if !referer.is_empty() {
            let ref_name = if referer.contains("baidu.com") { "百度" }
                else if referer.contains("google.com") || referer.contains("google.") { "Google" }
                else if referer.contains("bing.com") { "Bing" }
                else if referer.contains("sogou.com") { "搜狗" }
                else if referer.contains("so.com") { "360搜索" }
                else if referer.contains("weibo.com") { "微博" }
                else if referer.contains("zhihu.com") { "知乎" }
                else if referer.contains("github.com") { "GitHub" }
                else if referer.contains("t.co") { "Twitter" }
                else if referer.starts_with('/') || referer.is_empty() { "直接访问" }
                else { "其他来源" };
            Self::increment_name_count(&mut stats.referrer_stats, ref_name, 15);
        }

        stats.last_updated = chrono::Utc::now().timestamp();

        if let Err(e) = self.save(&stats) {
            tracing::error!("Failed to save stats: {}", e);
        }
    }

    fn increment_name_count(list: &mut Vec<NameCount>, name: &str, max_len: usize) {
        if let Some(item) = list.iter_mut().find(|i| i.name == name) {
            item.count += 1;
        } else {
            list.push(NameCount { name: name.to_string(), count: 1 });
        }
        list.sort_by(|a, b| b.count.cmp(&a.count));
        list.truncate(max_len);
    }

    fn save(&self, stats: &SiteStats) -> crate::Result<()> {
        let json = serde_json::to_string_pretty(stats)?;
        let tmp_path = self.data_path.with_extension("json.tmp");
        std::fs::write(&tmp_path, &json)?;
        if cfg!(windows) {
            let _ = std::fs::remove_file(&self.data_path);
        }
        std::fs::rename(&tmp_path, &self.data_path)?;
        Ok(())
    }

    pub async fn get_stats(&self) -> SiteStats {
        self.stats.read().await.clone()
    }

    pub async fn get_today_stats(&self) -> DailyStats {
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let stats = self.stats.read().await;
        for day in &stats.daily_stats {
            if day.date == today {
                return day.clone();
            }
        }
        DailyStats {
            date: today,
            page_views: 0,
            unique_visitors: 0,
        }
    }

    pub async fn get_page_views(&self, path: &str) -> u64 {
        let stats = self.stats.read().await;
        for page in &stats.top_pages {
            if page.path == path {
                return page.views;
            }
        }
        0
    }
}
