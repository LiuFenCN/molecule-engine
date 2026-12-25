use std::collections::HashMap;

/// 钩子上下文，用于在钩子间传递数据
#[derive(Debug, Clone)]
pub struct HookContext {
    pub data: HashMap<String, serde_json::Value>,
    pub metadata: HashMap<String, String>,
}

impl HookContext {
    pub fn new() -> Self {
        Self {
            data: HashMap::new(),
            metadata: HashMap::new(),
        }
    }

    pub fn with_data(mut self, key: impl Into<String>, value: impl Into<serde_json::Value>) -> Self {
        self.data.insert(key.into(), value.into());
        self
    }

    pub fn get(&self, key: &str) -> Option<&serde_json::Value> {
        self.data.get(key)
    }

    pub fn set(&mut self, key: impl Into<String>, value: impl Into<serde_json::Value>) {
        self.data.insert(key.into(), value.into());
    }

    pub fn get_string(&self, key: &str) -> Option<String> {
        self.data.get(key).and_then(|v| v.as_str().map(|s| s.to_string()))
    }
}

impl Default for HookContext {
    fn default() -> Self {
        Self::new()
    }
}

/// 钩子注册表
#[derive(Debug, Clone)]
pub struct HookRegistry {
    /// 钩子名称 -> 插件名称列表
    hooks: HashMap<String, Vec<String>>,
}

impl HookRegistry {
    pub fn new() -> Self {
        Self {
            hooks: HashMap::new(),
        }
    }

    /// 注册钩子处理器
    pub fn register(&mut self, hook_name: impl Into<String>, plugin_name: impl Into<String>) {
        let hook_name = hook_name.into();
        let plugin_name = plugin_name.into();
        
        self.hooks
            .entry(hook_name)
            .or_insert_with(Vec::new)
            .push(plugin_name);
    }

    /// 注销钩子处理器
    pub fn unregister(&mut self, hook_name: &str, plugin_name: &str) {
        if let Some(handlers) = self.hooks.get_mut(hook_name) {
            handlers.retain(|name| name != plugin_name);
        }
    }

    /// 获取钩子的处理器列表
    pub fn get_handlers(&self, hook_name: &str) -> Option<&Vec<String>> {
        self.hooks.get(hook_name)
    }

    /// 检查钩子是否存在
    pub fn has_hook(&self, hook_name: &str) -> bool {
        self.hooks.contains_key(hook_name)
    }

    /// 获取所有钩子名称
    pub fn list_hooks(&self) -> Vec<&String> {
        self.hooks.keys().collect()
    }

    /// 添加钩子（如果不存在）
    pub fn add_hook(&mut self, hook_name: impl Into<String>) {
        let hook_name = hook_name.into();
        self.hooks.entry(hook_name).or_insert_with(Vec::new);
    }
}

impl Default for HookRegistry {
    fn default() -> Self {
        Self::new()
    }
}

/// 预定义的钩子名称
pub mod hook_names {
    /// 站点初始化时触发
    pub const SITE_INIT: &str = "site.init";
    /// 页面渲染前触发
    pub const BEFORE_RENDER: &str = "render.before";
    /// 页面渲染后触发
    pub const AFTER_RENDER: &str = "render.after";
    /// 内容加载前触发
    pub const BEFORE_LOAD_CONTENT: &str = "content.load.before";
    /// 内容加载后触发
    pub const AFTER_LOAD_CONTENT: &str = "content.load.after";
    /// 构建开始前触发
    pub const BEFORE_BUILD: &str = "build.before";
    /// 构建完成后触发
    pub const AFTER_BUILD: &str = "build.after";
    /// 服务器启动时触发
    pub const SERVER_START: &str = "server.start";
    /// 请求处理前触发
    pub const BEFORE_REQUEST: &str = "request.before";
    /// 请求处理后触发
    pub const AFTER_REQUEST: &str = "request.after";
    /// 主题切换时触发
    pub const THEME_SWITCH: &str = "theme.switch";
    /// 数据保存前触发
    pub const BEFORE_SAVE: &str = "save.before";
    /// 数据保存后触发
    pub const AFTER_SAVE: &str = "save.after";
}
