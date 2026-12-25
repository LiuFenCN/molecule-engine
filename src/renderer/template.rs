use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub struct TemplateEngine {
    templates: HashMap<String, String>,
    partials: HashMap<String, String>,
    layouts: HashMap<String, String>,
    styles: HashMap<String, String>,
    scripts: HashMap<String, String>,
    templates_dir: Option<PathBuf>,
    dev_mode: bool,
}

impl TemplateEngine {
    pub fn new() -> Self {
        Self {
            templates: HashMap::new(),
            partials: HashMap::new(),
            layouts: HashMap::new(),
            styles: HashMap::new(),
            scripts: HashMap::new(),
            templates_dir: None,
            dev_mode: false,
        }
    }

    pub fn set_dev_mode(&mut self, dev: bool) {
        self.dev_mode = dev;
    }

    pub fn is_dev_mode(&self) -> bool {
        self.dev_mode
    }

    pub fn with_templates_dir(dir: &Path) -> crate::Result<Self> {
        let mut engine = Self::new();
        engine.templates_dir = Some(dir.to_path_buf());
        engine.load_templates(dir)?;
        Ok(engine)
    }

    pub fn with_theme(theme: &crate::theme::Theme) -> Self {
        let mut engine = Self::new();
        engine.load_from_theme(theme);
        let templates_dir = theme.path.join("templates");
        if templates_dir.exists() {
            engine.templates_dir = Some(templates_dir);
        }
        engine
    }

    pub fn load_from_theme(&mut self, theme: &crate::theme::Theme) {
        self.templates = theme.templates.clone();
        self.partials = theme.partials.clone();
        self.layouts = theme.layouts.clone();
        self.styles = theme.styles.clone();
        self.scripts = theme.scripts.clone();
    }

    fn load_templates(&mut self, dir: &Path) -> crate::Result<()> {
        if !dir.exists() {
            return Ok(());
        }

        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();

            if path.is_file() {
                let name = path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("unknown")
                    .to_string();
                let content = std::fs::read_to_string(&path)?;
                self.templates.insert(name, content);
            }
        }

        Ok(())
    }

    pub fn render(&self, name: &str, data: &HashMap<String, serde_json::Value>) -> crate::Result<String> {
        let template = if self.dev_mode {
            self.load_template_from_disk(name)
                .or_else(|| self.templates.get(name).cloned())
                    .or_else(|| self.layouts.get(name).cloned())
                    .or_else(|| self.load_builtin_template(name))
                    .ok_or_else(|| crate::Error::Render(format!("Template not found: {}", name)))?
        } else {
            self.templates.get(name)
                .cloned()
                .or_else(|| self.layouts.get(name).cloned())
                .or_else(|| self.load_builtin_template(name))
                .ok_or_else(|| crate::Error::Render(format!("Template not found: {}", name)))?
        };

        self.render_template(&template, data)
    }

    fn load_template_from_disk(&self, name: &str) -> Option<String> {
        if let Some(dir) = &self.templates_dir {
            let path = dir.join(format!("{}.html", name));
            if path.exists() {
                return std::fs::read_to_string(&path).ok();
            }
        }
        None
    }

    fn load_partial_from_disk(&self, name: &str) -> Option<String> {
        if let Some(dir) = &self.templates_dir {
            let partials_dir = dir.join("../partials");
            let path = partials_dir.join(format!("{}.html", name));
            if path.exists() {
                return std::fs::read_to_string(&path).ok();
            }
        }
        None
    }

    fn render_template(
        &self,
        template: &str,
        data: &HashMap<String, serde_json::Value>,
    ) -> crate::Result<String> {
        let mut result = template.to_string();

        // Process partials: {{> partial_name}}
        let partial_re = regex::Regex::new(r"(?s)\{\{>\s*([\w.]+)\s*\}\}").unwrap();
        result = partial_re
            .replace_all(&result, |caps: &regex::Captures| {
                let name = &caps[1];
                if self.dev_mode {
                    if let Some(content) = self.load_partial_from_disk(name) {
                        return content;
                    }
                }
                self.partials.get(name)
                    .cloned()
                    .unwrap_or_default()
            })
            .to_string();

        // Process loops from innermost out (handles nesting correctly)
        result = self.process_loops(&result, data);

        // Conditionals: handle {% if %}...{% else %}...{% endif %} and {% if %}...{% endif %}
        result = self.process_conditionals(&result, data);

        // Simple variable substitution: {{key}} or {{key.subkey}}
        let re = regex::Regex::new(r"\{\{\s*([\w.]+)\s*\}\}").unwrap();
        result = re
            .replace_all(&result, |caps: &regex::Captures| {
                let key = &caps[1];
                self.get_value(data, key)
                    .unwrap_or_default()
                    .to_string()
            })
            .to_string();

        Ok(result)
    }

    fn get_value(&self, data: &HashMap<String, serde_json::Value>, key: &str) -> Option<String> {
        if key.contains('.') {
            let parts: Vec<&str> = key.split('.').collect();
            let mut current = data.get(parts[0])?;

            // Navigate through the path - intermediate values can be any JSON type
            for part in &parts[1..parts.len()-1] {
                current = current.get(part)?;
            }

            // Get the final value and convert to string
            let final_val = current.get(parts.last()?)?;
            Some(match final_val {
                serde_json::Value::String(s) => s.clone(),
                serde_json::Value::Bool(b) => b.to_string(),
                serde_json::Value::Number(n) => n.to_string(),
                serde_json::Value::Null => String::new(),
                _ => final_val.to_string(),
            })
        } else {
            data.get(key).and_then(|v| {
                match v {
                    serde_json::Value::String(s) => Some(s.clone()),
                    serde_json::Value::Bool(b) => Some(b.to_string()),
                    serde_json::Value::Number(n) => Some(n.to_string()),
                    serde_json::Value::Null => Some(String::new()),
                    _ => Some(v.to_string()),
                }
            })
        }
    }

    fn resolve_dot_path<'a>(&self, data: &'a HashMap<String, serde_json::Value>, path: &str) -> Option<&'a serde_json::Value> {
        if path.contains('.') {
            let parts: Vec<&str> = path.split('.').collect();
            let mut current = data.get(parts[0])?;

            for part in &parts[1..] {
                current = current.get(part)?;
            }

            Some(current)
        } else {
            data.get(path)
        }
    }

    fn evaluate_condition(&self, data: &HashMap<String, serde_json::Value>, condition: &str) -> bool {
        if condition.contains(" and ") {
            return condition.split(" and ").all(|part| self.evaluate_condition(data, part.trim()));
        }
        if condition.contains(" or ") {
            return condition.split(" or ").any(|part| self.evaluate_condition(data, part.trim()));
        }
        let (negated, key) = if condition.starts_with("not ") {
            (true, &condition[4..])
        } else {
            (false, condition)
        };

        let val = self.resolve_dot_path(data, key.trim());
        let result = val.is_some()
            && !matches!(val, Some(serde_json::Value::Bool(false)) | Some(serde_json::Value::Null))
            && !val.as_ref().and_then(|v| v.as_str()).map_or(false, |s| s.is_empty())
            && !val.as_ref().and_then(|v| v.as_array()).map_or(false, |a| a.is_empty());

        if negated {
            !result
        } else {
            result
        }
    }

    fn process_conditionals(&self, template: &str, data: &HashMap<String, serde_json::Value>) -> String {
        let if_re = regex::Regex::new(r"\{%\s*if\s+(.+?)\s*\%\}").unwrap();
        let else_re = regex::Regex::new(r"\{%\s*else\s*\%\}").unwrap();
        let endif_re = regex::Regex::new(r"\{%\s*endif\s*\%\}").unwrap();

        let mut result = template.to_string();

        loop {
            let Some(if_match) = if_re.captures(&result) else { break };
            let cond = if_match[1].trim().to_string();

            let body_start = if_match.get(0).unwrap().end();
            let body = &result[body_start..];

            let else_match = else_re.find(body);
            let endif_match = endif_re.find(body);

            let Some(endif_m) = endif_match else { break };

            let (if_part, else_part) = if let Some(em) = else_match {
                if em.start() < endif_m.start() {
                    (
                        self.render_template(&body[..em.start()], data).unwrap_or_default(),
                        Some(self.render_template(&body[em.end()..endif_m.start()], data).unwrap_or_default()),
                    )
                } else {
                    (self.render_template(&body[..endif_m.start()], data).unwrap_or_default(), None)
                }
            } else {
                (self.render_template(&body[..endif_m.start()], data).unwrap_or_default(), None)
            };

            let output = if self.evaluate_condition(data, &cond) {
                if_part
            } else {
                else_part.unwrap_or_default()
            };

            let total_end = body_start + endif_m.end();
            result.replace_range(if_match.get(0).unwrap().start()..total_end, &output);
        }

        result
    }

    fn process_loops(&self, template: &str, data: &HashMap<String, serde_json::Value>) -> String {
        let for_re = regex::Regex::new(r"\{%\s*for\s+(\w+)\s+in\s+([\w.]+)\s*\%\}").unwrap();
        let tag_re = regex::Regex::new(r"\{%\s*(for|endfor)\s").unwrap();
        let endfor_re = regex::Regex::new(r"\{%\s*endfor\s*\%\}").unwrap();

        let mut result = template.to_string();

        loop {
            // Find the first for (outermost)
            let Some(first_for) = for_re.find(&result) else { break };
            let for_start = first_for.start();

            // Find matching endfor by depth counting
            let after_for = &result[first_for.end()..];
            let mut depth = 1;
            let mut match_start = 0usize;
            let mut found = false;

            for cap in tag_re.captures_iter(after_for) {
                let tag_type = cap.get(1).unwrap().as_str();
                if tag_type == "for" {
                    depth += 1;
                } else if tag_type == "endfor" {
                    depth -= 1;
                    if depth == 0 {
                        match_start = cap.get(0).unwrap().start();
                        found = true;
                        break;
                    }
                }
            }

            if !found { break; }

            let for_tag_end = first_for.end();
            let endfor_abs_start = first_for.end() + match_start;
            let Some(endfor_match) = endfor_re.find(&result[endfor_abs_start..]) else { break };
            let endfor_abs_end = endfor_abs_start + endfor_match.end();

            let for_caps = for_re.captures(&result[for_start..]).unwrap();
            let item_name = &for_caps[1];
            let list_path = &for_caps[2];
            let loop_template = &result[for_tag_end..endfor_abs_start];

            let items_value = self.resolve_dot_path(data, list_path);
            let expanded = if let Some(serde_json::Value::Array(items)) = items_value {
                items.iter()
                    .map(|item| self.render_loop_item(loop_template, item, item_name, data))
                    .collect::<String>()
            } else {
                String::new()
            };

            result.replace_range(for_start..endfor_abs_end, &expanded);
        }

        result
    }

    fn render_loop_item(&self, template: &str, item: &serde_json::Value, item_name: &str, parent_data: &HashMap<String, serde_json::Value>) -> String {
        let mut item_data = parent_data.clone();
        
        if let serde_json::Value::Object(map) = item {
            for (k, v) in map {
                item_data.insert(k.clone(), v.clone());
            }
        }
        
        item_data.insert(item_name.to_string(), item.clone());
        
        self.render_template(template, &item_data).unwrap_or_default()
    }

    fn load_builtin_template(&self, name: &str) -> Option<String> {
        match name {
            "index" => Some(include_str!("../templates/index.html").to_string()),
            "post" => Some(include_str!("../templates/post.html").to_string()),
            "layout" => Some(include_str!("../templates/layout.html").to_string()),
            _ => None,
        }
    }

    pub fn get_style(&self, name: &str) -> Option<&String> {
        self.styles.get(name)
    }

    pub fn get_script(&self, name: &str) -> Option<&String> {
        self.scripts.get(name)
    }

    pub fn styles(&self) -> &HashMap<String, String> {
        &self.styles
    }

    pub fn scripts(&self) -> &HashMap<String, String> {
        &self.scripts
    }
}

impl Default for TemplateEngine {
    fn default() -> Self {
        Self::new()
    }
}
