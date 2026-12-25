use std::collections::HashMap;

pub fn parse_frontmatter(content: &str) -> crate::Result<(HashMap<String, serde_yaml::Value>, &str)> {
    let trimmed = content.trim_start();

    // Check for YAML frontmatter (---)
    if trimmed.starts_with("---") {
        if let Some(end) = trimmed[3..].find("---") {
            let yaml_content = &trimmed[3..end + 3];
            let body = &trimmed[end + 6..];

            let frontmatter: HashMap<String, serde_yaml::Value> =
                serde_yaml::from_str(yaml_content)
                    .map_err(|e| crate::Error::Markdown(format!("YAML parse error: {}", e)))?;

            return Ok((frontmatter, body));
        }
    }

    // Check for TOML frontmatter (+++)
    if trimmed.starts_with("+++") {
        if let Some(end) = trimmed[3..].find("+++") {
            let toml_content = &trimmed[3..end + 3];
            let body = &trimmed[end + 6..];

            let frontmatter: HashMap<String, serde_yaml::Value> =
                toml::from_str(toml_content)
                    .map_err(|e| crate::Error::Markdown(format!("TOML parse error: {}", e)))?;

            return Ok((frontmatter, body));
        }
    }

    // No frontmatter found
    Ok((HashMap::new(), content))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_yaml_frontmatter() {
        let content = r#"---
title: Hello World
author: John Doe
---
# Content here
"#;

        let (frontmatter, body) = parse_frontmatter(content).unwrap();
        assert_eq!(frontmatter.get("title").unwrap().as_str().unwrap(), "Hello World");
        assert_eq!(frontmatter.get("author").unwrap().as_str().unwrap(), "John Doe");
        assert!(body.contains("# Content here"));
    }

    #[test]
    fn test_no_frontmatter() {
        let content = "# Just content\nNo frontmatter here.";

        let (frontmatter, body) = parse_frontmatter(content).unwrap();
        assert!(frontmatter.is_empty());
        assert_eq!(body, content);
    }
}
