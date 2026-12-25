use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

pub mod loader;

pub use loader::ThemeLoader;

/// 主题配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThemeConfig {
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    #[serde(default)]
    pub homepage: String,
    #[serde(default)]
    pub license: String,
    #[serde(default)]
    pub preview: Option<String>,
}

/// 主题定义
#[derive(Debug, Clone)]
pub struct Theme {
    pub config: ThemeConfig,
    pub path: PathBuf,
    pub templates: HashMap<String, String>,
    pub styles: HashMap<String, String>,
    pub scripts: HashMap<String, String>,
    pub assets: HashMap<String, Vec<u8>>,
    pub partials: HashMap<String, String>,
    pub layouts: HashMap<String, String>,
}

impl Theme {
    pub fn new(path: PathBuf) -> Self {
        Self {
            config: ThemeConfig {
                name: "default".to_string(),
                version: "1.0.0".to_string(),
                description: "Default theme".to_string(),
                author: "Unknown".to_string(),
                homepage: String::new(),
                license: String::new(),
                preview: None,
            },
            path,
            templates: HashMap::new(),
            styles: HashMap::new(),
            scripts: HashMap::new(),
            assets: HashMap::new(),
            partials: HashMap::new(),
            layouts: HashMap::new(),
        }
    }

    /// 获取模板
    pub fn get_template(&self, name: &str) -> Option<&String> {
        self.templates.get(name)
            .or_else(|| self.layouts.get(name))
    }

    /// 获取样式
    pub fn get_style(&self, name: &str) -> Option<&String> {
        self.styles.get(name)
    }

    /// 获取脚本
    pub fn get_script(&self, name: &str) -> Option<&String> {
        self.scripts.get(name)
    }

    /// 获取片段
    pub fn get_partial(&self, name: &str) -> Option<&String> {
        self.partials.get(name)
    }

    /// 获取布局
    pub fn get_layout(&self, name: &str) -> Option<&String> {
        self.layouts.get(name)
    }

    /// 合并主题（继承机制）
    pub fn merge(&mut self, parent: &Theme) {
        // 父主题的模板被子主题覆盖
        for (key, value) in &parent.templates {
            self.templates.entry(key.clone()).or_insert_with(|| value.clone());
        }
        for (key, value) in &parent.styles {
            self.styles.entry(key.clone()).or_insert_with(|| value.clone());
        }
        for (key, value) in &parent.scripts {
            self.scripts.entry(key.clone()).or_insert_with(|| value.clone());
        }
        for (key, value) in &parent.partials {
            self.partials.entry(key.clone()).or_insert_with(|| value.clone());
        }
        for (key, value) in &parent.layouts {
            self.layouts.entry(key.clone()).or_insert_with(|| value.clone());
        }
    }
}

/// 主题管理器
pub struct ThemeManager {
    themes: HashMap<String, Theme>,
    active_theme: String,
    themes_dir: PathBuf,
}

impl ThemeManager {
    pub fn new(themes_dir: impl Into<PathBuf>) -> Self {
        Self {
            themes: HashMap::new(),
            active_theme: "default".to_string(),
            themes_dir: themes_dir.into(),
        }
    }

    /// 加载所有主题
    pub fn load_themes(&mut self) -> crate::Result<()> {
        if !self.themes_dir.exists() {
            std::fs::create_dir_all(&self.themes_dir)?;
            return Ok(());
        }

        for entry in std::fs::read_dir(&self.themes_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                let theme_name = path.file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("unknown")
                    .to_string();
                
                match ThemeLoader::load(&path) {
                    Ok(theme) => {
                        self.themes.insert(theme_name, theme);
                    }
                    Err(e) => {
                        tracing::warn!("Failed to load theme from {:?}: {}", path, e);
                    }
                }
            }
        }

        Ok(())
    }

    /// 获取当前激活的主题
    pub fn active_theme(&self) -> Option<&Theme> {
        self.themes.get(&self.active_theme)
    }

    /// 切换主题
    pub fn switch_theme(&mut self, name: &str) -> crate::Result<()> {
        if self.themes.contains_key(name) {
            self.active_theme = name.to_string();
            Ok(())
        } else {
            Err(crate::Error::Config(format!("Theme '{}' not found", name)))
        }
    }

    /// 注册主题
    pub fn register_theme(&mut self, name: String, theme: Theme) {
        self.themes.insert(name, theme);
    }

    /// 获取主题列表
    pub fn list_themes(&self) -> Vec<&Theme> {
        self.themes.values().collect()
    }

    /// 获取主题名称列表
    pub fn list_theme_names(&self) -> Vec<&String> {
        self.themes.keys().collect()
    }

    /// 检查主题是否存在
    pub fn has_theme(&self, name: &str) -> bool {
        self.themes.contains_key(name)
    }

    /// 获取主题
    pub fn get_theme(&self, name: &str) -> Option<&Theme> {
        self.themes.get(name)
    }
}

impl Default for ThemeManager {
    fn default() -> Self {
        Self::new("themes")
    }
}
