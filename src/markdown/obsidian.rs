use regex::Regex;

pub struct ObsidianParser {
    link_patterns: Vec<(Regex, Box<dyn Fn(&regex::Captures) -> String + Send + Sync>)>,
}

#[derive(Debug, Clone)]
pub enum ObsidianSyntax {
    WikiLink { target: String, alias: Option<String> },
    Embed { target: String },
    Callout { kind: String, title: String, content: String },
    Highlight(String),
    Tag(String),
}

impl ObsidianParser {
    pub fn new() -> Self {
        let mut parser = Self {
            link_patterns: Vec::new(),
        };
        parser.init_patterns();
        parser
    }

    fn init_patterns(&mut self) {
        // WikiLink: [[Page Title]] or [[Page Title|Display Text]]
        let wiki_link = Regex::new(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]").unwrap();
        Self::add_pattern(&mut self.link_patterns, wiki_link, |caps| {
            let target = caps[1].trim().to_string();
            let alias = caps.get(2).map(|m| m.as_str().trim().to_string());
            let display = alias.as_ref().unwrap_or(&target);
            let slug = slugify(&target);
            format!(r#"<a href="/posts/{}" class="wiki-link">{}</a>"#, slug, display)
        });

        // Embed: ![[Image.png]] or ![[Document]]
        let embed = Regex::new(r"!\[\[([^\]]+)\]\]").unwrap();
        Self::add_pattern(&mut self.link_patterns, embed, |caps| {
            let target = caps[1].trim().to_string();
            if is_image(&target) {
                format!(
                    r#"<img src="/assets/images/{}" alt="{}" class="obsidian-embed" />"#,
                    target, target
                )
            } else {
                format!(
                    r#"<div class="obsidian-embed" data-src="{}"></div>"#,
                    target
                )
            }
        });

        // Highlight: ==text==
        let highlight = Regex::new(r"==([^=]+)==").unwrap();
        Self::add_pattern(&mut self.link_patterns, highlight, |caps| {
            format!(r#"<mark>{}</mark>"#, &caps[1])
        });

        // Tag: #tag
        let tag = Regex::new(r"#([a-zA-Z0-9_\-\u4e00-\u9fa5]+)").unwrap();
        Self::add_pattern(&mut self.link_patterns, tag, |caps| {
            let tag_name = &caps[1];
            format!(
                r#"<a href="/tags/{}" class="tag">#{}</a>"#,
                tag_name, tag_name
            )
        });
    }

    fn add_pattern<F>(patterns: &mut Vec<(Regex, Box<dyn Fn(&regex::Captures) -> String + Send + Sync>)>, regex: Regex, replacer: F)
    where
        F: Fn(&regex::Captures) -> String + Send + Sync + 'static,
    {
        patterns.push((regex, Box::new(replacer)));
    }

    pub fn process(&self, content: &str) -> crate::Result<String> {
        let mut result = content.to_string();

        // Process callouts first (multi-line)
        result = self.process_callouts(&result)?;

        // Process other patterns
        for (regex, replacer) in &self.link_patterns {
            result = regex.replace_all(&result, |caps: &regex::Captures| replacer(caps)).to_string();
        }

        Ok(result)
    }

    fn process_callouts(&self, content: &str) -> crate::Result<String> {
        let callout_regex = Regex::new(
            r"(?m)^>\s*\[!([a-zA-Z]+)\](?:\s*(.+))?\n((?:>.*\n?)+)"
        ).unwrap();

        let result = callout_regex.replace_all(content, |caps: &regex::Captures| {
            let kind = &caps[1];
            let title = caps.get(2).map(|m| m.as_str().trim()).unwrap_or(kind);
            let content_lines = &caps[3];

            let processed_content: String = content_lines
                .lines()
                .map(|line| {
                    if line.starts_with("> ") {
                        &line[2..]
                    } else if line.starts_with(">") {
                        &line[1..]
                    } else {
                        line
                    }
                })
                .collect::<Vec<_>>()
                .join("\n");

            let icon = callout_icon(kind);
            let css_class = format!("callout callout-{}", kind.to_lowercase());

            format!(
                r#"<div class="{}">
    <div class="callout-title">
        <span class="callout-icon">{}</span>
        <span class="callout-title-text">{}</span>
    </div>
    <div class="callout-content">
        {}
    </div>
</div>"#,
                css_class, icon, title, processed_content.trim()
            )
        });

        Ok(result.to_string())
    }

    pub fn parse_wiki_links(&self, content: &str) -> Vec<ObsidianSyntax> {
        let mut results = Vec::new();

        let wiki_link = Regex::new(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]").unwrap();
        for caps in wiki_link.captures_iter(content) {
            let target = caps[1].trim().to_string();
            let alias = caps.get(2).map(|m| m.as_str().trim().to_string());
            results.push(ObsidianSyntax::WikiLink { target, alias });
        }

        let embed = Regex::new(r"!\[\[([^\]]+)\]\]").unwrap();
        for caps in embed.captures_iter(content) {
            let target = caps[1].trim().to_string();
            results.push(ObsidianSyntax::Embed { target });
        }

        results
    }
}

fn is_image(filename: &str) -> bool {
    let ext = filename.split('.').last().unwrap_or("").to_lowercase();
    matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp")
}

fn callout_icon(kind: &str) -> &'static str {
    match kind.to_lowercase().as_str() {
        "note" => "📝",
        "abstract" | "summary" | "tldr" => "📋",
        "info" => "ℹ️",
        "todo" => "☑️",
        "tip" | "hint" | "important" => "💡",
        "success" | "check" | "done" => "✅",
        "question" | "help" | "faq" => "❓",
        "warning" | "caution" | "attention" => "⚠️",
        "failure" | "fail" | "missing" => "❌",
        "danger" | "error" => "🚨",
        "bug" => "🐛",
        "example" => "📄",
        "quote" | "cite" => "💬",
        _ => "📌",
    }
}

fn slugify(text: &str) -> String {
    text.to_lowercase()
        .replace(|c: char| !c.is_alphanumeric() && c != '-', "-")
        .replace("--", "-")
        .trim_matches('-')
        .to_string()
}
