use tower_http::cors::{Any, CorsLayer};

pub struct CorsMiddleware;

impl CorsMiddleware {
    pub fn layer() -> CorsLayer {
        CorsLayer::new()
            .allow_origin(Any)
            .allow_methods(Any)
            .allow_headers(Any)
    }
}
