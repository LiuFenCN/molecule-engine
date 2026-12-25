use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub mod loader;
pub mod hooks;

pub use loader::PluginLoader;
pub use hooks::*;

/// 插件配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginConfig {
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    #[serde(default)]
    pub homepage: String,
    #[serde(default)]
    pub license: String,
    /// 插件依赖
    #[serde(default)]
    pub dependencies: Vec<String>,
    /// 插件钩子注册
    #[serde(default)]
    pub hooks: Vec<String>,
    /// 插件配置项
    #[serde(default)]
    pub settings: HashMap<String, serde_json::Value>,
}

/// 插件状态
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PluginState {
    /// 已加载但未启用
    Loaded,
    /// 已启用
    Enabled,
    /// 已禁用
    Disabled,
    /// 加载出错
    Error,
}

/// 插件定义
#[derive(Debug, Clone)]
pub struct Plugin {
    pub config: PluginConfig,
    pub path: PathBuf,
    pub state: PluginState,
    pub error_message: Option<String>,
    /// 插件数据存储
    pub data: HashMap<String, serde_json::Value>,
}

impl Plugin {
    pub fn new(path: PathBuf, config: PluginConfig) -> Self {
        Self {
            config,
            path,
            state: PluginState::Loaded,
            error_message: None,
            data: HashMap::new(),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.state == PluginState::Enabled
    }

    pub fn enable(&mut self) {
        self.state = PluginState::Enabled;
        self.error_message = None;
    }

    pub fn disable(&mut self) {
        self.state = PluginState::Disabled;
    }

    pub fn set_error(&mut self, message: impl Into<String>) {
        self.state = PluginState::Error;
        self.error_message = Some(message.into());
    }

    /// 获取插件设置
    pub fn get_setting(&self, key: &str) -> Option<&serde_json::Value> {
        self.config.settings.get(key)
    }

    /// 设置插件数据
    pub fn set_data(&mut self, key: impl Into<String>, value: impl Into<serde_json::Value>) {
        self.data.insert(key.into(), value.into());
    }

    /// 获取插件数据
    pub fn get_data(&self, key: &str) -> Option<&serde_json::Value> {
        self.data.get(key)
    }
}

/// 插件管理器
pub struct PluginManager {
    plugins: HashMap<String, Plugin>,
    hooks: HookRegistry,
    plugins_dir: PathBuf,
}

impl PluginManager {
    pub fn new(plugins_dir: impl Into<PathBuf>) -> Self {
        Self {
            plugins: HashMap::new(),
            hooks: HookRegistry::new(),
            plugins_dir: plugins_dir.into(),
        }
    }

    /// 加载所有插件
    pub fn load_plugins(&mut self) -> crate::Result<()> {
        if !self.plugins_dir.exists() {
            std::fs::create_dir_all(&self.plugins_dir)?;
            return Ok(());
        }

        for entry in std::fs::read_dir(&self.plugins_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                let plugin_name = path.file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("unknown")
                    .to_string();
                
                match PluginLoader::load(&path) {
                    Ok(plugin) => {
                        self.plugins.insert(plugin_name, plugin);
                    }
                    Err(e) => {
                        tracing::warn!("Failed to load plugin from {:?}: {}", path, e);
                    }
                }
            }
        }

        Ok(())
    }

    /// 启用插件
    pub fn enable_plugin(&mut self, name: &str) -> crate::Result<()> {
        if let Some(plugin) = self.plugins.get_mut(name) {
            plugin.enable();
            
            // 注册插件钩子
            for hook_name in &plugin.config.hooks.clone() {
                self.hooks.register(hook_name.clone(), name.to_string());
            }
            
            tracing::info!("Plugin '{}' enabled", name);
            Ok(())
        } else {
            Err(crate::Error::Config(format!("Plugin '{}' not found", name)))
        }
    }

    /// 禁用插件
    pub fn disable_plugin(&mut self, name: &str) -> crate::Result<()> {
        if let Some(plugin) = self.plugins.get_mut(name) {
            plugin.disable();
            
            // 注销插件钩子
            for hook_name in &plugin.config.hooks.clone() {
                self.hooks.unregister(hook_name, name);
            }
            
            tracing::info!("Plugin '{}' disabled", name);
            Ok(())
        } else {
            Err(crate::Error::Config(format!("Plugin '{}' not found", name)))
        }
    }

    /// 获取插件
    pub fn get_plugin(&self, name: &str) -> Option<&Plugin> {
        self.plugins.get(name)
    }

    /// 获取可变插件
    pub fn get_plugin_mut(&mut self, name: &str) -> Option<&mut Plugin> {
        self.plugins.get_mut(name)
    }

    /// 获取所有插件
    pub fn list_plugins(&self) -> Vec<&Plugin> {
        self.plugins.values().collect()
    }

    /// 获取已启用的插件
    pub fn enabled_plugins(&self) -> Vec<&Plugin> {
        self.plugins.values()
            .filter(|p| p.is_enabled())
            .collect()
    }

    /// 检查插件是否存在
    pub fn has_plugin(&self, name: &str) -> bool {
        self.plugins.contains_key(name)
    }

    /// 检查插件是否启用
    pub fn is_plugin_enabled(&self, name: &str) -> bool {
        self.plugins.get(name)
            .map(|p| p.is_enabled())
            .unwrap_or(false)
    }

    /// 执行钩子
    pub fn execute_hook(&self, hook_name: &str, _context: &mut HookContext) {
        if let Some(handlers) = self.hooks.get_handlers(hook_name) {
            for plugin_name in handlers {
                if let Some(plugin) = self.plugins.get(plugin_name) {
                    if plugin.is_enabled() {
                        // 执行插件的钩子处理
                        // 这里可以根据需要调用插件特定的处理逻辑
                        tracing::debug!("Executing hook '{}' for plugin '{}'", hook_name, plugin_name);
                    }
                }
            }
        }
    }

    /// 获取钩子注册表
    pub fn hooks(&self) -> &HookRegistry {
        &self.hooks
    }

    /// 获取钩子注册表（可变）
    pub fn hooks_mut(&mut self) -> &mut HookRegistry {
        &mut self.hooks
    }

    /// 安装插件（从目录）
    pub fn install_plugin(&mut self, source_dir: &Path) -> crate::Result<String> {
        let plugin_name = source_dir.file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| crate::Error::Config("Invalid plugin directory name".to_string()))?;
        
        let target_dir = self.plugins_dir.join(plugin_name);
        
        if target_dir.exists() {
            return Err(crate::Error::Config(
                format!("Plugin '{}' already exists", plugin_name)
            ));
        }

        // 复制插件文件
        Self::copy_dir_all(source_dir, &target_dir)?;
        
        // 加载新插件
        let plugin = PluginLoader::load(&target_dir)?;
        self.plugins.insert(plugin_name.to_string(), plugin);
        
        tracing::info!("Plugin '{}' installed successfully", plugin_name);
        Ok(plugin_name.to_string())
    }

    /// 卸载插件
    pub fn uninstall_plugin(&mut self, name: &str) -> crate::Result<()> {
        if let Some(plugin) = self.plugins.remove(name) {
            if plugin.is_enabled() {
                // 注销钩子
                for hook_name in &plugin.config.hooks {
                    self.hooks.unregister(hook_name, name);
                }
            }
            
            // 删除插件目录
            let plugin_dir = self.plugins_dir.join(name);
            if plugin_dir.exists() {
                std::fs::remove_dir_all(&plugin_dir)?;
            }
            
            tracing::info!("Plugin '{}' uninstalled", name);
        }
        
        Ok(())
    }

    /// 递归复制目录
    fn copy_dir_all(src: &Path, dst: &Path) -> crate::Result<()> {
        std::fs::create_dir_all(dst)?;
        
        for entry in std::fs::read_dir(src)? {
            let entry = entry?;
            let src_path = entry.path();
            let dst_path = dst.join(entry.file_name());
            
            if src_path.is_dir() {
                Self::copy_dir_all(&src_path, &dst_path)?;
            } else {
                std::fs::copy(&src_path, &dst_path)?;
            }
        }
        
        Ok(())
    }
}

impl Default for PluginManager {
    fn default() -> Self {
        Self::new("plugins")
    }
}
