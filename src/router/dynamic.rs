use super::RouteParams;
use std::collections::HashMap;

pub struct DynamicRoute {
    pub pattern: String,
    pub handler: Box<dyn Fn(RouteParams) -> String + Send + Sync>,
}

impl DynamicRoute {
    pub fn new<F>(pattern: &str, handler: F) -> Self
    where
        F: Fn(RouteParams) -> String + Send + Sync + 'static,
    {
        Self {
            pattern: pattern.to_string(),
            handler: Box::new(handler),
        }
    }

    pub fn match_path(&self, path: &str) -> Option<RouteParams> {
        super::match_route_pattern(&self.pattern, path)
    }

    pub fn render(&self, params: RouteParams) -> String {
        (self.handler)(params)
    }
}

pub struct DynamicRouter {
    routes: Vec<DynamicRoute>,
}

impl DynamicRouter {
    pub fn new() -> Self {
        Self { routes: Vec::new() }
    }

    pub fn add_route(&mut self, route: DynamicRoute) {
        self.routes.push(route);
    }

    pub fn match_and_render(&self, path: &str) -> Option<String> {
        for route in &self.routes {
            if let Some(params) = route.match_path(path) {
                return Some(route.render(params));
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_dynamic_route() {
        let route = DynamicRoute::new("/posts/[slug]", |params| {
            let slug = params.get("slug").unwrap();
            format!("<h1>Post: {}</h1>", slug)
        });

        let params = route.match_path("/posts/hello-world").unwrap();
        assert_eq!(params.get("slug").unwrap(), "hello-world");

        let html = route.render(params);
        assert_eq!(html, "<h1>Post: hello-world</h1>");
    }
}
