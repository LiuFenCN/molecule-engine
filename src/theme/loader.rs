use super::Theme;
use std::collections::HashMap;
use std::path::Path;
use walkdir::WalkDir;

pub struct ThemeLoader;

impl ThemeLoader {
    /// 从目录加载主题
    pub fn load(theme_dir: &Path) -> crate::Result<Theme> {
        let mut theme = Theme::new(theme_dir.to_path_buf());

        // 加载主题配置
        let config_path = theme_dir.join("theme.toml");
        if config_path.exists() {
            let config_content = std::fs::read_to_string(&config_path)?;
            theme.config = toml::from_str(&config_content)
                .map_err(|e| crate::Error::Config(format!("Invalid theme config: {}", e)))?;
        }

        // 加载模板
        let templates_dir = theme_dir.join("templates");
        if templates_dir.exists() {
            theme.templates = Self::load_text_files(&templates_dir, &["html", "htm", "md"])?;
        }

        // 加载布局
        let layouts_dir = theme_dir.join("layouts");
        if layouts_dir.exists() {
            theme.layouts = Self::load_text_files(&layouts_dir, &["html", "htm"])?;
        }

        // 加载片段
        let partials_dir = theme_dir.join("partials");
        if partials_dir.exists() {
            theme.partials = Self::load_text_files(&partials_dir, &["html", "htm"])?;
        }

        // 加载样式
        let styles_dir = theme_dir.join("styles");
        if styles_dir.exists() {
            theme.styles = Self::load_text_files(&styles_dir, &["css", "scss", "less"])?;
        }

        // 加载脚本
        let scripts_dir = theme_dir.join("scripts");
        if scripts_dir.exists() {
            theme.scripts = Self::load_text_files(&scripts_dir, &["js", "ts"])?;
        }

        // 加载静态资源
        let assets_dir = theme_dir.join("assets");
        if assets_dir.exists() {
            theme.assets = Self::load_binary_files(&assets_dir)?;
        }

        Ok(theme)
    }

    /// 加载文本文件
    fn load_text_files(dir: &Path, extensions: &[&str]) -> crate::Result<HashMap<String, String>> {
        let mut files = HashMap::new();

        for entry in WalkDir::new(dir)
            .follow_links(true)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }

            let ext = path.extension().and_then(|e| e.to_str());
            if !extensions.contains(&ext.unwrap_or("")) {
                continue;
            }

            let relative_path = path.strip_prefix(dir)
                .map_err(|e| crate::Error::Io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            
            let name = relative_path.to_string_lossy()
                .replace('\\', "/")
                .trim_end_matches(|c| c == '.')
                .to_string();
            
            // 去掉扩展名
            let name = if let Some(dot_pos) = name.rfind('.') {
                name[..dot_pos].to_string()
            } else {
                name
            };

            let content = std::fs::read_to_string(path)?;
            files.insert(name, content);
        }

        Ok(files)
    }

    /// 加载二进制文件（图片、字体等）
    fn load_binary_files(dir: &Path) -> crate::Result<HashMap<String, Vec<u8>>> {
        let mut files = HashMap::new();

        for entry in WalkDir::new(dir)
            .follow_links(true)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }

            let relative_path = path.strip_prefix(dir)
                .map_err(|e| crate::Error::Io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            
            let name = relative_path.to_string_lossy()
                .replace('\\', "/")
                .to_string();

            let content = std::fs::read(path)?;
            files.insert(name, content);
        }

        Ok(files)
    }

    /// 创建默认主题
    pub fn create_default_theme(themes_dir: &Path) -> crate::Result<()> {
        let default_dir = themes_dir.join("default");
        std::fs::create_dir_all(&default_dir)?;

        // 创建主题配置
        let config = r#"name = "Default"
version = "1.0.0"
description = "Default theme for molecule-engine"
author = "molecule-engine"
homepage = ""
license = "MIT"
"#;
        std::fs::write(default_dir.join("theme.toml"), config)?;

        // 创建模板目录和文件
        let templates_dir = default_dir.join("templates");
        std::fs::create_dir_all(&templates_dir)?;

        let index_template = r#"<!DOCTYPE html>
<html lang="{{lang}}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{{title}}</title>
    <link rel="stylesheet" href="/styles/main.css">
</head>
<body>
    {{> header}}
    <main>
        {{content}}
    </main>
    {{> footer}}
    <script src="/scripts/main.js"></script>
</body>
</html>
"#;
        std::fs::write(templates_dir.join("index.html"), index_template)?;

        let page_template = r#"<!DOCTYPE html>
<html lang="{{lang}}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{{title}}</title>
    <link rel="stylesheet" href="/styles/main.css">
</head>
<body>
    {{> header}}
    <main class="page-content">
        <h1>{{title}}</h1>
        {{content}}
    </main>
    {{> footer}}
    <script src="/scripts/main.js"></script>
</body>
</html>
"#;
        std::fs::write(templates_dir.join("page.html"), page_template)?;

        // 创建布局
        let layouts_dir = default_dir.join("layouts");
        std::fs::create_dir_all(&layouts_dir)?;

        let base_layout = r#"<!DOCTYPE html>
<html lang="{{lang}}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{{title}}</title>
    <link rel="stylesheet" href="/styles/main.css">
</head>
<body>
    {{> header}}
    <main>
        {{{content}}}
    </main>
    {{> footer}}
    <script src="/scripts/main.js"></script>
</body>
</html>
"#;
        std::fs::write(layouts_dir.join("base.html"), base_layout)?;

        // 创建片段
        let partials_dir = default_dir.join("partials");
        std::fs::create_dir_all(&partials_dir)?;

        let header = r#"<header class="site-header">
    <nav class="nav">
        <a href="/" class="logo">{{site_name}}</a>
        <ul class="nav-links">
            <li><a href="/">首页</a></li>
        </ul>
    </nav>
</header>
"#;
        std::fs::write(partials_dir.join("header.html"), header)?;

        let footer = r#"<footer class="site-footer">
    <p>&copy; {{year}} {{site_name}}</p>
</footer>
"#;
        std::fs::write(partials_dir.join("footer.html"), footer)?;

        // 创建样式
        let styles_dir = default_dir.join("styles");
        std::fs::create_dir_all(&styles_dir)?;

        let main_css = r#":root {
    --color-bg: #ffffff;
    --color-text: #1a1a1a;
    --color-text-secondary: #666666;
    --color-border: #e5e5e5;
    --color-accent: #0066cc;
    --font-sans: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    --max-width: 1200px;
    --spacing-md: 1rem;
    --spacing-lg: 2rem;
    --spacing-xl: 4rem;
}

* {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
}

body {
    font-family: var(--font-sans);
    background: var(--color-bg);
    color: var(--color-text);
    line-height: 1.6;
}

a {
    color: var(--color-accent);
    text-decoration: none;
}

.site-header {
    border-bottom: 1px solid var(--color-border);
    padding: var(--spacing-md) 0;
}

.nav {
    max-width: var(--max-width);
    margin: 0 auto;
    padding: 0 var(--spacing-md);
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.logo {
    font-size: 1.5rem;
    font-weight: bold;
    color: var(--color-text);
}

.nav-links {
    display: flex;
    list-style: none;
    gap: var(--spacing-lg);
}

main {
    max-width: var(--max-width);
    margin: 0 auto;
    padding: var(--spacing-xl) var(--spacing-md);
}

.site-footer {
    border-top: 1px solid var(--color-border);
    padding: var(--spacing-lg) 0;
    text-align: center;
    color: var(--color-text-secondary);
}
"#;
        std::fs::write(styles_dir.join("main.css"), main_css)?;

        // 创建脚本
        let scripts_dir = default_dir.join("scripts");
        std::fs::create_dir_all(&scripts_dir)?;

        let main_js = r#"// Main theme script
console.log('Theme loaded');
"#;
        std::fs::write(scripts_dir.join("main.js"), main_js)?;

        Ok(())
    }
}
