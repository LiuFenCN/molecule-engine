use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};

use axum::body::Body;
use axum::http::Request;
use axum::response::Response;
use tower::Service;

use crate::server::AppState;

#[derive(Clone)]
pub struct StatsMiddleware<S> {
    inner: S,
    state: AppState,
}

impl<S> StatsMiddleware<S> {
    pub fn new(inner: S, state: AppState) -> Self {
        Self { inner, state }
    }
}

impl<S> Service<Request<Body>> for StatsMiddleware<S>
where
    S: Service<Request<Body>, Response = Response> + Clone + Send + 'static,
    S::Future: Send + 'static,
{
    type Response = S::Response;
    type Error = S::Error;
    type Future = Pin<Box<dyn Future<Output = Result<Self::Response, Self::Error>> + Send + 'static>>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        self.inner.poll_ready(cx)
    }

    fn call(&mut self, req: Request<Body>) -> Self::Future {
        let state = self.state.clone();
        let path = req.uri().path().to_string();
        let method = req.method().clone();
        let ip = get_client_ip(&req);
        let user_agent = req.headers()
            .get("user-agent")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let referer = req.headers()
            .get("referer")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();

        let mut inner = self.inner.clone();
        Box::pin(async move {
            if method == axum::http::Method::GET
                && !path.starts_with("/api/")
                && !path.starts_with("/admin/")
                && !path.starts_with("/static/")
                && !path.starts_with("/gallery-img/")
                && !path.starts_with("/gallery-uploads/")
                && !path.starts_with("/collection-images/")
                && !path.ends_with(".xml")
                && !path.ends_with(".json")
            {
                let host = req.headers()
                    .get(axum::http::header::HOST)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or_default()
                    .to_string();
                state.stats_store(&host).record_visit_with_ua(&path, &ip, &user_agent, &referer).await;
            }

            inner.call(req).await
        })
    }
}

#[derive(Clone)]
pub struct StatsLayer {
    state: AppState,
}

impl StatsLayer {
    pub fn new(state: AppState) -> Self {
        Self { state }
    }
}

impl<S> tower::Layer<S> for StatsLayer {
    type Service = StatsMiddleware<S>;

    fn layer(&self, inner: S) -> Self::Service {
        StatsMiddleware::new(inner, self.state.clone())
    }
}

fn get_client_ip(request: &Request<Body>) -> String {
    // 与限流共用同一套解析：X-Real-IP 优先，其次 XFF 最右项。
    // （旧实现取 XFF 最左值，可被客户端伪造。）
    crate::middleware::security::extract_client_ip(request)
}
