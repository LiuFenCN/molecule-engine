use super::{Route, RouteHandler};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

pub struct FileSystemRouter {
    pages_dir: PathBuf,
}

impl FileSystemRouter {
    pub fn new(pages_dir: &PathBuf) -> crate::Result<Self> {
        Ok(Self {
            pages_dir: pages_dir.clone(),
        })
    }

    pub fn scan(&self) -> crate::Result<Vec<Route>> {
        let mut routes = Vec::new();

        if !self.pages_dir.exists() {
            return Ok(routes);
        }

        for entry in WalkDir::new(&self.pages_dir)
            .follow_links(true)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let path = entry.path();
            
            if !path.is_file() {
                continue;
            }

            let ext = path.extension().and_then(|e| e.to_str());
            if !matches!(ext, Some("html") | Some("md") | Some("mdx") | Some("rsx")) {
                continue;
            }

            if let Some(route) = self.file_to_route(path)? {
                routes.push(route);
            }
        }

        // Sort by priority (static routes first)
        routes.sort_by(|a, b| b.priority.cmp(&a.priority));

        Ok(routes)
    }

    fn file_to_route(&self, file_path: &Path) -> crate::Result<Option<Route>> {
        let relative_path = file_path.strip_prefix(&self.pages_dir).map_err(|e| {
            crate::Error::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
        })?;
        let route_path = self.path_to_route(relative_path);

        // Skip layout files and special files
        if relative_path.file_stem() == Some(std::ffi::OsStr::new("layout"))
            || relative_path.file_stem() == Some(std::ffi::OsStr::new("_app"))
        {
            return Ok(None);
        }

        let is_dynamic = route_path.contains('[');
        let priority = if is_dynamic { 0 } else { 100 };

        let handler = RouteHandler::Static {
            file_path: file_path.to_path_buf(),
        };

        // Find layout if exists
        let layout = self.find_layout(relative_path);

        Ok(Some(Route {
            path: route_path.clone(),
            pattern: route_path,
            handler,
            layout,
            middleware: Vec::new(),
            is_dynamic,
            priority,
        }))
    }

    fn path_to_route(&self, path: &Path) -> String {
        let mut parts: Vec<String> = path
            .components()
            .map(|c| {
                let name = c.as_os_str().to_string_lossy();
                // Remove file extension
                if let Some(dot_pos) = name.rfind('.') {
                    name[..dot_pos].to_string()
                } else {
                    name.to_string()
                }
            })
            .collect();

        // Handle index files
        if let Some(last) = parts.last() {
            if last == "index" {
                parts.pop();
            }
        }

        let route = parts.join("/");
        if route.is_empty() {
            "/".to_string()
        } else {
            format!("/{}/", route)
        }
    }

    fn find_layout(&self, relative_path: &Path) -> Option<String> {
        let mut current = relative_path.parent();

        while let Some(dir) = current {
            let layout_path = self.pages_dir.join(dir).join("layout.rsx");
            if layout_path.exists() {
                return Some(layout_path.to_string_lossy().to_string());
            }

            let layout_html = self.pages_dir.join(dir).join("layout.html");
            if layout_html.exists() {
                return Some(layout_html.to_string_lossy().to_string());
            }

            current = dir.parent();
        }

        None
    }
}
