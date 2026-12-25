use pulldown_cmark::{Event, Parser, Tag, TagEnd};
use regex::Regex;
use std::collections::HashMap;

pub mod frontmatter;
pub mod obsidian;

pub use frontmatter::parse_frontmatter;
pub use obsidian::{ObsidianParser, ObsidianSyntax};

#[derive(Debug, Clone, serde::Serialize)]
pub struct MarkdownDocument {
    pub frontmatter: HashMap<String, serde_yaml::Value>,
    pub content: String,
    pub html: String,
    pub title: Option<String>,
    pub excerpt: Option<String>,
    pub toc: Vec<TocItem>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct TocItem {
    pub level: u8,
    pub title: String,
    pub anchor: String,
}

pub struct MarkdownParser {
    obsidian_support: bool,
}

impl Default for MarkdownParser {
    fn default() -> Self {
        Self {
            obsidian_support: true,
        }
    }
}

impl MarkdownParser {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_obsidian(mut self, enabled: bool) -> Self {
        self.obsidian_support = enabled;
        self
    }

    pub fn parse(&self, input: &str) -> crate::Result<MarkdownDocument> {
        // Parse frontmatter
        let (frontmatter, content) = parse_frontmatter(input)?;

        // Process Obsidian syntax if enabled
        let processed_content = if self.obsidian_support {
            let obsidian = ObsidianParser::new();
            obsidian.process(content)?
        } else {
            content.to_string()
        };

        // Parse markdown to HTML
        let (html, toc) = self.markdown_to_html(&processed_content)?;

        // Extract title from first h1 or frontmatter
        let title = frontmatter
            .get("title")
            .and_then(|v| v.as_str().map(|s| s.to_string()))
            .or_else(|| extract_first_heading(&processed_content));

        // Generate excerpt
        let excerpt = frontmatter
            .get("excerpt")
            .and_then(|v| v.as_str().map(|s| s.to_string()))
            .or_else(|| generate_excerpt(&processed_content, 200));

        Ok(MarkdownDocument {
            frontmatter,
            content: processed_content,
            html,
            title,
            excerpt,
            toc,
        })
    }

    fn markdown_to_html(&self, input: &str) -> crate::Result<(String, Vec<TocItem>)> {
        let mut html = String::new();
        let mut toc = Vec::new();

        let parser = Parser::new(input);
        let mut in_heading = false;
        let mut heading_level = 0;
        let mut heading_content = String::new();

        for event in parser {
            match &event {
                Event::Start(Tag::Heading { level, .. }) => {
                    in_heading = true;
                    heading_level = *level as u8;
                    heading_content.clear();
                }
                Event::End(TagEnd::Heading(_)) => {
                    if in_heading {
                        let anchor = slugify(&heading_content);
                        toc.push(TocItem {
                            level: heading_level,
                            title: heading_content.clone(),
                            anchor: anchor.clone(),
                        });

                        // Add anchor id to heading（标题内容需转义，防止存储型 XSS）
                        html.push_str(&format!(
                            r#"<h{} id="{}">{}</h{}>"#,
                            heading_level,
                            html_escape(&anchor),
                            html_escape(&heading_content),
                            heading_level
                        ));

                        in_heading = false;
                    }
                    continue;
                }
                Event::Text(text) if in_heading => {
                    heading_content.push_str(text);
                }
                _ => {}
            }

            if !in_heading {
                pulldown_cmark::html::push_html(&mut html, std::iter::once(event));
            }
        }

        Ok((html, toc))
    }
}

fn extract_first_heading(content: &str) -> Option<String> {
    let re = Regex::new(r"^#\s+(.+)$").ok()?;
    for line in content.lines() {
        if let Some(caps) = re.captures(line.trim()) {
            return Some(caps[1].to_string());
        }
    }
    None
}

/// 转义 HTML 特殊字符，防止将用户文本直接拼入 HTML 时产生 XSS。
fn html_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

fn generate_excerpt(content: &str, max_length: usize) -> Option<String> {
    let text = strip_markdown(content);
    if text.len() <= max_length {
        Some(text)
    } else {
        let mut end = max_length;
        while end > 0 && !text.is_char_boundary(end) {
            end -= 1;
        }
        Some(format!("{}...", &text[..end]))
    }
}

fn strip_markdown(content: &str) -> String {
    let mut result = String::new();
    let parser = Parser::new(content);

    for event in parser {
        match event {
            Event::Text(text) | Event::Code(text) => result.push_str(&text),
            Event::SoftBreak | Event::HardBreak => result.push(' '),
            _ => {}
        }
    }

    result.trim().to_string()
}

fn slugify(text: &str) -> String {
    text.to_lowercase()
        .replace(|c: char| !c.is_alphanumeric() && c != '-', "-")
        .replace("--", "-")
        .trim_matches('-')
        .to_string()
}
