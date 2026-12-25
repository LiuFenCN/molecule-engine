use crate::cache::CacheRef;
use crate::config::Config;
use crate::db::DatabaseRef;
use crate::renderer::PageRenderer;
use crate::router::{Route, Router as AppRouter};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::task::JoinSet;
use tracing::{error, info};

pub struct StaticSiteGenerator {
    config: Arc<Config>,
    router: Arc<AppRouter>,
    renderer: Arc<PageRenderer>,
    cache: Option<CacheRef>,
    db: Option<DatabaseRef>,
}

impl StaticSiteGenerator {
    pub fn new(config: Config) -> crate::Result<Self> {
        let config = Arc::new(config);

        // Initialize router
        let pages_dir = config.build.pages_dir.clone();
        let router = Arc::new(AppRouter::new().with_filesystem(&pages_dir)?);

        // Initialize renderer
        let renderer = Arc::new(PageRenderer::new());

        Ok(Self {
            config,
            router,
            renderer,
            cache: None,
            db: None,
        })
    }

    pub fn with_cache(mut self, cache: CacheRef) -> Self {
        self.cache = Some(cache);
        self
    }

    pub fn with_database(mut self, db: DatabaseRef) -> Self {
        self.db = Some(db);
        self
    }

    pub fn with_theme(mut self, theme: &crate::theme::Theme) -> Self {
        let renderer = PageRenderer::new().with_theme(theme);
        self.renderer = Arc::new(renderer);
        self
    }

    pub async fn generate(&self) -> crate::Result<()> {
        info!("Starting static site generation...");

        let output_dir = &self.config.build.output_dir;

        // Clean output directory
        if output_dir.exists() {
            fs::remove_dir_all(output_dir)?;
        }
        fs::create_dir_all(output_dir)?;

        // Copy public assets
        self.copy_public_assets().await?;

        // Generate pages
        self.generate_pages().await?;

        // Generate styles from theme
        self.generate_styles().await?;

        // Generate scripts from theme
        self.generate_scripts().await?;

        info!("Static site generation complete!");
        Ok(())
    }

    async fn copy_public_assets(&self) -> crate::Result<()> {
        let public_dir = &self.config.build.public_dir;
        let output_dir = &self.config.build.output_dir;

        if !public_dir.exists() {
            return Ok(());
        }

        info!("Copying public assets...");

        for entry in walkdir::WalkDir::new(public_dir) {
            let entry = entry?;
            let path = entry.path();

            if path.is_file() {
                let relative_path = path.strip_prefix(public_dir).map_err(|e| {
                    crate::Error::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
                })?;
                let dest_path = output_dir.join(relative_path);

                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent)?;
                }

                fs::copy(path, dest_path)?;
            }
        }

        Ok(())
    }

    async fn generate_pages(&self) -> crate::Result<()> {
        info!("Generating pages...");

        let routes = self.router.routes().to_vec();
        let concurrency = self.config.build.concurrency;

        // Process routes in batches
        let mut tasks = JoinSet::new();

        for route in routes {
            let renderer = self.renderer.clone();
            let output_dir = self.config.build.output_dir.clone();
            let cache = self.cache.clone();

            tasks.spawn(async move {
                if let Err(e) = generate_single_page(route, renderer, output_dir, cache).await {
                    error!("Failed to generate page: {}", e);
                }
            });

            if tasks.len() >= concurrency {
                tasks.join_next().await;
            }
        }

        while tasks.join_next().await.is_some() {}

        Ok(())
    }

    async fn generate_styles(&self) -> crate::Result<()> {
        let output_dir = &self.config.build.output_dir;
        let styles_dir = output_dir.join("styles");
        fs::create_dir_all(&styles_dir)?;

        // If theme has styles, use them
        let theme_styles = self.renderer.template_engine().styles();
        if !theme_styles.is_empty() {
            info!("Generating theme styles...");
            for (name, content) in theme_styles {
                let file_name = if name.ends_with(".css") {
                    name.clone()
                } else {
                    format!("{}.css", name)
                };
                fs::write(styles_dir.join(&file_name), content)?;
                info!("Generated style: {}", file_name);
            }
        } else {
            // Generate default CSS
            let css = generate_default_css();
            fs::write(styles_dir.join("main.css"), css)?;
        }

        Ok(())
    }

    async fn generate_scripts(&self) -> crate::Result<()> {
        let output_dir = &self.config.build.output_dir;
        let scripts_dir = output_dir.join("scripts");

        let theme_scripts = self.renderer.template_engine().scripts();
        if !theme_scripts.is_empty() {
            fs::create_dir_all(&scripts_dir)?;
            info!("Generating theme scripts...");
            for (name, content) in theme_scripts {
                let file_name = if name.ends_with(".js") {
                    name.clone()
                } else {
                    format!("{}.js", name)
                };
                fs::write(scripts_dir.join(&file_name), content)?;
                info!("Generated script: {}", file_name);
            }
        }

        Ok(())
    }
}

async fn generate_single_page(
    route: Route,
    renderer: Arc<PageRenderer>,
    output_dir: PathBuf,
    cache: Option<CacheRef>,
) -> crate::Result<()> {
    let path = &route.path;
    let data = HashMap::new();

    // Check cache
    if let Some(cache) = &cache {
        let cache_key = format!("page:{}", path);
        if let Ok(Some(_)) = cache.get::<String>(&cache_key).await {
            info!("Page cached: {}", path);
            return Ok(());
        }
    }

    // Render page
    let route_match = crate::router::RouteMatch {
        route: route.clone(),
        params: HashMap::new(),
    };

    let html = renderer.render_page(&route_match, data)?;

    // Write to file
    let file_path = if path == "/" {
        output_dir.join("index.html")
    } else {
        let clean_path = path.trim_matches('/');
        output_dir.join(clean_path).join("index.html")
    };

    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent)?;
    }

    fs::write(&file_path, html)?;

    info!("Generated: {} -> {}", path, file_path.display());

    Ok(())
}

fn generate_default_css() -> String {
    r#"
:root {
    --color-bg: #ffffff;
    --color-text: #1a1a1a;
    --color-text-secondary: #666666;
    --color-border: #e5e5e5;
    --color-accent: #0066cc;
    --color-accent-hover: #0052a3;
    --font-sans: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    --font-mono: 'SF Mono', Monaco, 'Cascadia Code', monospace;
    --max-width: 1200px;
    --spacing-xs: 0.25rem;
    --spacing-sm: 0.5rem;
    --spacing-md: 1rem;
    --spacing-lg: 2rem;
    --spacing-xl: 4rem;
}

[data-theme="dark"] {
    --color-bg: #0d1117;
    --color-text: #c9d1d9;
    --color-text-secondary: #8b949e;
    --color-border: #30363d;
    --color-accent: #58a6ff;
    --color-accent-hover: #79c0ff;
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
    transition: background 0.3s, color 0.3s;
}

a {
    color: var(--color-accent);
    text-decoration: none;
}

a:hover {
    color: var(--color-accent-hover);
    text-decoration: underline;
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

.nav-links a {
    color: var(--color-text-secondary);
}

.nav-links a:hover {
    color: var(--color-text);
}

.main-content {
    max-width: var(--max-width);
    margin: 0 auto;
    padding: var(--spacing-xl) var(--spacing-md);
}

.hero {
    text-align: center;
    padding: var(--spacing-xl) 0;
}

.hero h1 {
    font-size: 3rem;
    margin-bottom: var(--spacing-md);
}

.hero-description {
    font-size: 1.25rem;
    color: var(--color-text-secondary);
}

.post-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: var(--spacing-lg);
    margin-top: var(--spacing-lg);
}

.post-card {
    border: 1px solid var(--color-border);
    border-radius: 8px;
    padding: var(--spacing-lg);
    transition: box-shadow 0.2s;
}

.post-card:hover {
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.site-footer {
    border-top: 1px solid var(--color-border);
    padding: var(--spacing-lg) 0;
    text-align: center;
    color: var(--color-text-secondary);
}
"#.to_string()
}
