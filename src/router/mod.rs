use std::collections::HashMap;
use std::path::PathBuf;

pub mod filesystem;

pub use filesystem::FileSystemRouter;

#[derive(Debug, Clone)]
pub struct Route {
    pub path: String,
    pub pattern: String,
    pub handler: RouteHandler,
    pub layout: Option<String>,
    pub middleware: Vec<String>,
    pub is_dynamic: bool,
    pub priority: i32,
}

#[derive(Debug, Clone)]
pub enum RouteHandler {
    Static { file_path: PathBuf },
    Dynamic { component: String },
    Api { handler: String },
    Redirect { target: String, permanent: bool },
}

#[derive(Debug, Clone)]
pub struct RouteMatch {
    pub route: Route,
    pub params: RouteParams,
}

pub type RouteParams = HashMap<String, String>;

pub struct Router {
    routes: Vec<Route>,
    fs_router: Option<FileSystemRouter>,
}

impl Router {
    pub fn new() -> Self {
        Self {
            routes: Vec::new(),
            fs_router: None,
        }
    }

    pub fn with_filesystem(mut self, pages_dir: &PathBuf) -> crate::Result<Self> {
        let fs_router = FileSystemRouter::new(pages_dir)?;
        self.fs_router = Some(fs_router);
        self.rebuild_routes()?;
        Ok(self)
    }

    pub fn add_route(&mut self, route: Route) {
        self.routes.push(route);
        self.routes.sort_by(|a, b| b.priority.cmp(&a.priority));
    }

    pub fn match_route(&self, path: &str) -> Option<RouteMatch> {
        // First try static routes
        for route in &self.routes {
            if let Some(params) = match_route_pattern(&route.pattern, path) {
                return Some(RouteMatch {
                    route: route.clone(),
                    params,
                });
            }
        }

        None
    }

    pub fn rebuild_routes(&mut self) -> crate::Result<()> {
        if let Some(fs_router) = &self.fs_router {
            let fs_routes = fs_router.scan()?;
            for route in fs_routes {
                self.add_route(route);
            }
        }
        Ok(())
    }

    pub fn routes(&self) -> &[Route] {
        &self.routes
    }
}

fn match_route_pattern(pattern: &str, path: &str) -> Option<RouteParams> {
    let pattern_parts: Vec<&str> = pattern.trim_matches('/').split('/').collect();
    let path_parts: Vec<&str> = path.trim_matches('/').split('/').collect();

    if pattern_parts.len() != path_parts.len() && !pattern.contains('[') {
        return None;
    }

    let mut params = RouteParams::new();
    let mut pattern_idx = 0;
    let mut path_idx = 0;

    while pattern_idx < pattern_parts.len() && path_idx < path_parts.len() {
        let pattern_part = pattern_parts[pattern_idx];
        let path_part = path_parts[path_idx];

        if pattern_part.starts_with('[') && pattern_part.ends_with(']') {
            // Dynamic segment
            let param_name = pattern_part.trim_matches(&['[', ']'][..]);
            
            if param_name.starts_with("...") {
                // Catch-all segment
                let param_name = &param_name[3..];
                let remaining: Vec<&str> = path_parts[path_idx..].iter().cloned().collect();
                params.insert(param_name.to_string(), remaining.join("/"));
                return Some(params);
            } else {
                params.insert(param_name.to_string(), path_part.to_string());
            }
        } else if pattern_part != path_part {
            return None;
        }

        pattern_idx += 1;
        path_idx += 1;
    }

    // Check if we've consumed all parts
    if pattern_idx == pattern_parts.len() && path_idx == path_parts.len() {
        Some(params)
    } else {
        None
    }
}

pub fn generate_slug(title: &str) -> String {
    title
        .to_lowercase()
        .replace(|c: char| !c.is_alphanumeric() && c != ' ', "")
        .replace(" ", "-")
        .replace("--", "-")
        .trim_matches('-')
        .to_string()
}
