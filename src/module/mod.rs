use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Module {
    pub id: String,
    pub name: String,
    pub description: String,
    pub icon: String,
    pub enabled: bool,
    pub slug: String,
    pub template: String,
    pub show_in_nav: bool,
    pub nav_label: String,
    pub nav_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ModuleConfig {
    pub modules: Vec<Module>,
}

pub struct ModuleStore {
    path: PathBuf,
    data: RwLock<ModuleConfig>,
}

impl ModuleStore {
    pub fn new(data_dir: &std::path::Path) -> Self {
        let path = data_dir.join("modules.json");
        let initial = if let Some(existing) = Self::load_from_disk(&path) {
            let defaults = Self::default_modules();
            let mut modules = existing.modules;
            for def in defaults {
                if !modules.iter().any(|m| m.id == def.id) {
                    modules.push(def);
                }
            }
            ModuleConfig { modules }
        } else {
            ModuleConfig {
                modules: Self::default_modules(),
            }
        };
        Self {
            path,
            data: RwLock::new(initial),
        }
    }

    fn default_modules() -> Vec<Module> {
        vec![
            Module {
                id: "articles".into(),
                name: "文章".into(),
                description: "支持Markdown编写、分类标签、评论互动".into(),
                icon: "blue".into(),
                enabled: true,
                slug: "articles".into(),
                template: "articles".into(),
                show_in_nav: true,
                nav_label: "文章".into(),
                nav_order: 1,
            },
            Module {
                id: "gallery".into(),
                name: "相册".into(),
                description: "图片画廊，支持多相册分类与瀑布流展示".into(),
                icon: "purple".into(),
                enabled: true,
                slug: "gallery".into(),
                template: "gallery".into(),
                show_in_nav: true,
                nav_label: "画廊".into(),
                nav_order: 2,
            },
            Module {
                id: "timeline".into(),
                name: "时间轴".into(),
                description: "按时间线展示生活与创作轨迹".into(),
                icon: "green".into(),
                enabled: false,
                slug: "timeline".into(),
                template: "timeline".into(),
                show_in_nav: false,
                nav_label: "时间轴".into(),
                nav_order: 3,
            },
            Module {
                id: "diary".into(),
                name: "日记".into(),
                description: "私密或公开的日常记录空间".into(),
                icon: "yellow".into(),
                enabled: false,
                slug: "diary".into(),
                template: "diary".into(),
                show_in_nav: false,
                nav_label: "日记".into(),
                nav_order: 4,
            },
            Module {
                id: "movies".into(),
                name: "影视".into(),
                description: "影评、观影记录与推荐".into(),
                icon: "red".into(),
                enabled: false,
                slug: "movies".into(),
                template: "movies".into(),
                show_in_nav: false,
                nav_label: "影视".into(),
                nav_order: 5,
            },
            Module {
                id: "games".into(),
                name: "游戏".into(),
                description: "游戏评测、攻略与心得分享".into(),
                icon: "cyan".into(),
                enabled: false,
                slug: "games".into(),
                template: "games".into(),
                show_in_nav: false,
                nav_label: "游戏".into(),
                nav_order: 6,
            },
            Module {
                id: "projects".into(),
                name: "项目".into(),
                description: "个人项目展示与技术文档".into(),
                icon: "indigo".into(),
                enabled: false,
                slug: "projects".into(),
                template: "projects".into(),
                show_in_nav: false,
                nav_label: "项目".into(),
                nav_order: 7,
            },
            Module {
                id: "links".into(),
                name: "链接".into(),
                description: "收藏的网站、工具与资源".into(),
                icon: "pink".into(),
                enabled: false,
                slug: "links".into(),
                template: "links".into(),
                show_in_nav: false,
                nav_label: "链接".into(),
                nav_order: 8,
            },
            Module {
                id: "products".into(),
                name: "商品".into(),
                description: "好物推荐与使用体验".into(),
                icon: "orange".into(),
                enabled: false,
                slug: "products".into(),
                template: "products".into(),
                show_in_nav: false,
                nav_label: "商品".into(),
                nav_order: 9,
            },
        ]
    }

    fn load_from_disk(path: &std::path::Path) -> Option<ModuleConfig> {
        let content = std::fs::read_to_string(path).ok()?;
        serde_json::from_str(&content).ok()
    }

    async fn save_to_disk(&self) {
        let data = self.data.read().await;
        if let Ok(json) = serde_json::to_string_pretty(&*data) {
            let _ = crate::fs_util::atomic_write(&self.path, &json);
        }
    }

    pub async fn get_modules(&self) -> Vec<Module> {
        self.data.read().await.modules.clone()
    }

    pub async fn get_enabled_modules(&self) -> Vec<Module> {
        self.data
            .read()
            .await
            .modules
            .iter()
            .filter(|m| m.enabled)
            .cloned()
            .collect()
    }

    pub async fn get_nav_modules(&self) -> Vec<Module> {
        let mut mods: Vec<Module> = self
            .data
            .read()
            .await
            .modules
            .iter()
            .filter(|m| m.enabled && m.show_in_nav)
            .cloned()
            .collect();
        mods.sort_by_key(|m| m.nav_order);
        mods
    }

    pub async fn update_module(&self, id: &str, enabled: bool) -> Option<Module> {
        let mut data = self.data.write().await;
        let module = data.modules.iter_mut().find(|m| m.id == id)?;
        module.enabled = enabled;
        module.show_in_nav = enabled;
        let result = module.clone();
        drop(data);
        self.save_to_disk().await;
        Some(result)
    }

    pub async fn update_module_nav(&self, id: &str, show_in_nav: bool) -> Option<Module> {
        let mut data = self.data.write().await;
        let module = data.modules.iter_mut().find(|m| m.id == id)?;
        module.show_in_nav = show_in_nav;
        let result = module.clone();
        drop(data);
        self.save_to_disk().await;
        Some(result)
    }

    pub fn get_modules_sync(&self) -> Vec<Module> {
        self.data.try_read().map(|d| d.modules.clone()).unwrap_or_default()
    }
}
