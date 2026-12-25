use super::{PageMeta, RenderContext};
use regex::Regex;

pub struct HtmlRenderer;

impl HtmlRenderer {
    pub fn new() -> Self {
        Self
    }

    pub fn render(&self, template: &str, context: &RenderContext) -> crate::Result<String> {
        let mut html = template.to_string();

        // Replace placeholders
        html = self.replace_placeholders(&html, context)?;

        // Inject meta tags
        html = self.inject_meta(&html, &context.meta)?;

        // Inject data
        html = self.inject_data(&html, &context.data)?;

        Ok(html)
    }

    fn replace_placeholders(&self, template: &str, context: &RenderContext) -> crate::Result<String> {
        let mut result = template.to_string();

        // Replace {{variable}} syntax
        let re = Regex::new(r"\{\{\s*(\w+)\s*\}\}").unwrap();
        result = re
            .replace_all(&result, |caps: &regex::Captures| {
                let var_name = &caps[1];
                context
                    .data
                    .get(var_name)
                    .and_then(|v| v.as_str().map(|s| s.to_string()))
                    .unwrap_or_default()
            })
            .to_string();

        // Replace params
        let re = Regex::new(r"\{\{\s*params\.(\w+)\s*\}\}").unwrap();
        result = re
            .replace_all(&result, |caps: &regex::Captures| {
                let param_name = &caps[1];
                context
                    .params
                    .get(param_name)
                    .cloned()
                    .unwrap_or_default()
            })
            .to_string();

        Ok(result)
    }

    fn inject_meta(&self, html: &str, meta: &PageMeta) -> crate::Result<String> {
        let mut meta_tags = String::new();

        if !meta.title.is_empty() {
            meta_tags.push_str(&format!(
                r#"<title>{}</title>
<meta property="og:title" content="{}" />
<meta name="twitter:title" content="{}" />
"#,
                meta.title, meta.title, meta.title
            ));
        }

        if !meta.description.is_empty() {
            meta_tags.push_str(&format!(
                r#"<meta name="description" content="{}" />
<meta property="og:description" content="{}" />
<meta name="twitter:description" content="{}" />
"#,
                meta.description, meta.description, meta.description
            ));
        }

        if !meta.keywords.is_empty() {
            meta_tags.push_str(&format!(
                r#"<meta name="keywords" content="{}" />
"#,
                meta.keywords.join(", ")
            ));
        }

        if let Some(og_image) = &meta.og_image {
            meta_tags.push_str(&format!(
                r#"<meta property="og:image" content="{}" />
<meta name="twitter:image" content="{}" />
"#,
                og_image, og_image
            ));
        }

        if let Some(canonical) = &meta.canonical {
            meta_tags.push_str(&format!(
                r#"<link rel="canonical" href="{}" />
"#,
                canonical
            ));
        }

        // Inject into <head>
        if let Some(head_end) = html.find("</head>") {
            let mut result = html[..head_end].to_string();
            result.push_str(&meta_tags);
            result.push_str(&html[head_end..]);
            Ok(result)
        } else {
            Ok(html.to_string())
        }
    }

    fn inject_data(&self, html: &str, data: &std::collections::HashMap<String, serde_json::Value>) -> crate::Result<String> {
        let json_data = serde_json::to_string(data)?;
        let script = format!(
            r#"<script id="__DATA__" type="application/json">{}</script>"#,
            json_data
        );

        if let Some(body_end) = html.rfind("</body>") {
            let mut result = html[..body_end].to_string();
            result.push_str(&script);
            result.push_str(&html[body_end..]);
            Ok(result)
        } else {
            Ok(format!("{}\n{}", html, script))
        }
    }
}

impl Default for HtmlRenderer {
    fn default() -> Self {
        Self::new()
    }
}
