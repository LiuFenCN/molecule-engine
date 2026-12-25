use super::{Plugin, PluginConfig};
use std::path::Path;

pub struct PluginLoader;

impl PluginLoader {
    /// 从目录加载插件
    pub fn load(plugin_dir: &Path) -> crate::Result<Plugin> {
        // 加载插件配置
        let config_path = plugin_dir.join("plugin.toml");
        if !config_path.exists() {
            return Err(crate::Error::Config(
                format!("Plugin config not found: {:?}", config_path)
            ));
        }

        let config_content = std::fs::read_to_string(&config_path)?;
        let config: PluginConfig = toml::from_str(&config_content)
            .map_err(|e| crate::Error::Config(format!("Invalid plugin config: {}", e)))?;

        let mut plugin = Plugin::new(plugin_dir.to_path_buf(), config);

        // 加载插件数据（如果有）
        let data_path = plugin_dir.join("data.json");
        if data_path.exists() {
            let data_content = std::fs::read_to_string(&data_path)?;
            let data: serde_json::Value = serde_json::from_str(&data_content)?;
            if let serde_json::Value::Object(map) = data {
                for (key, value) in map {
                    plugin.set_data(key, value);
                }
            }
        }

        Ok(plugin)
    }

    /// 创建示例插件
    pub fn create_example_plugin(plugins_dir: &Path, name: &str) -> crate::Result<()> {
        let plugin_dir = plugins_dir.join(name);
        std::fs::create_dir_all(&plugin_dir)?;

        // 创建插件配置
        let config = format!(r#"name = "{}"
version = "1.0.0"
description = "Example plugin"
author = "molecule-engine"
homepage = ""
license = "MIT"
dependencies = []
hooks = ["render.before", "render.after"]

[settings]
enabled = true
custom_setting = "value"
"#, name);
        std::fs::write(plugin_dir.join("plugin.toml"), config)?;

        // 创建插件 README
        let readme = format!(r#"# {}

An example plugin for molecule-engine.

## Features

- Hook into render.before
- Hook into render.after

## Configuration

Edit `plugin.toml` to configure this plugin.
"#, name);
        std::fs::write(plugin_dir.join("README.md"), readme)?;

        Ok(())
    }
}
