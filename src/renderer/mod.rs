use crate::router::{Route, RouteMatch};
use std::collections::HashMap;

pub mod html;
pub mod template;

pub use html::HtmlRenderer;
pub use template::TemplateEngine;

#[derive(Debug, Clone)]
pub struct RenderContext {
    pub route: Route,
    pub params: HashMap<String, String>,
    pub data: HashMap<String, serde_json::Value>,
    pub meta: PageMeta,
}

#[derive(Debug, Clone, Default)]
pub struct PageMeta {
    pub title: String,
    pub description: String,
    pub keywords: Vec<String>,
    pub og_image: Option<String>,
    pub canonical: Option<String>,
}

pub trait Renderer {
    fn render(&self, context: RenderContext) -> crate::Result<String>;
}

pub struct PageRenderer {
    template_engine: TemplateEngine,
    html_renderer: HtmlRenderer,
    theme: Option<crate::theme::Theme>,
}

impl PageRenderer {
    pub fn new() -> Self {
        Self {
            template_engine: TemplateEngine::new(),
            html_renderer: HtmlRenderer::new(),
            theme: None,
        }
    }

    pub fn with_templates_dir(mut self, dir: &std::path::Path) -> crate::Result<Self> {
        self.template_engine = TemplateEngine::with_templates_dir(dir)?;
        Ok(self)
    }

    pub fn with_theme(mut self, theme: &crate::theme::Theme) -> Self {
        self.template_engine = TemplateEngine::with_theme(theme);
        self.theme = Some(theme.clone());
        self
    }

    pub fn set_dev_mode(&mut self, dev: bool) {
        self.template_engine.set_dev_mode(dev);
    }

    pub fn render_page(
        &self,
        route_match: &RouteMatch,
        data: HashMap<String, serde_json::Value>,
    ) -> crate::Result<String> {
        let context = RenderContext {
            route: route_match.route.clone(),
            params: route_match.params.clone(),
            data,
            meta: PageMeta::default(),
        };

        match &route_match.route.handler {
            crate::router::RouteHandler::Static { file_path } => {
                self.render_static_file(file_path, &context)
            }
            crate::router::RouteHandler::Dynamic { component } => {
                self.render_dynamic_component(component, &context)
            }
            _ => Err(crate::Error::Render("Unsupported handler type".to_string())),
        }
    }

    pub fn render_index(&self, data: &HashMap<String, serde_json::Value>) -> crate::Result<String> {
        self.template_engine.render("index", data)
    }

    pub fn render_template(&self, name: &str, data: &HashMap<String, serde_json::Value>) -> crate::Result<String> {
        self.template_engine.render(name, data)
    }

    fn render_static_file(
        &self,
        file_path: &std::path::Path,
        context: &RenderContext,
    ) -> crate::Result<String> {
        let ext = file_path.extension().and_then(|e| e.to_str());

        match ext {
            Some("md") | Some("mdx") => {
                let content = std::fs::read_to_string(file_path)?;
                let parser = crate::markdown::MarkdownParser::new();
                let doc = parser.parse(&content)?;

                // Render with template
                let mut data = context.data.clone();
                data.insert("content".to_string(), serde_json::Value::String(doc.html));
                data.insert(
                    "title".to_string(),
                    serde_json::Value::String(doc.title.unwrap_or_default()),
                );
                data.insert(
                    "excerpt".to_string(),
                    serde_json::Value::String(doc.excerpt.unwrap_or_default()),
                );
                data.insert(
                    "toc".to_string(),
                    serde_json::to_value(&doc.toc)?,
                );

                self.template_engine.render("post", &data)
            }
            Some("html") => {
                let content = std::fs::read_to_string(file_path)?;
                self.html_renderer.render(&content, context)
            }
            _ => Err(crate::Error::Render(format!(
                "Unsupported file type: {:?}",
                ext
            ))),
        }
    }

    fn render_dynamic_component(
        &self,
        _component: &str,
        context: &RenderContext,
    ) -> crate::Result<String> {
        let template_name = context
            .route
            .path
            .trim_matches('/')
            .replace('/', "_");
        
        let template_name = if template_name.is_empty() {
            "index"
        } else {
            &template_name
        };

        self.template_engine.render(template_name, &context.data)
    }

    pub fn template_engine(&self) -> &TemplateEngine {
        &self.template_engine
    }

    pub fn theme(&self) -> Option<&crate::theme::Theme> {
        self.theme.as_ref()
    }
}

impl Default for PageRenderer {
    fn default() -> Self {
        Self::new()
    }
}
