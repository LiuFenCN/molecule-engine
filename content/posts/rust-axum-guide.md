---
title: "Rust Axum 入门：构建高性能 Web 服务"
date: 2026-07-26
---

## 为什么选择 Axum

Axum 是 Tokio 团队出品的 Web 框架，基于 Tower 生态，具有以下优势：

- **零魔法** — 没有宏展开，代码完全可预测
- **类型安全** — 利用 Rust 的类型系统在编译期捕获错误
- **异步原生** — 基于 Tokio，天然支持高并发
- **性能卓越** — 基准测试中名列前茅

## 快速开始

### 定义路由

```rust
use axum::{routing::get, Router};

async fn hello() -> &'static str {
    "Hello, World!"
}

#[tokio::main]
async fn main() {
    let app = Router::new().route("/", get(hello));
    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000")
        .await
        .unwrap();
    axum::serve(listener, app).await.unwrap();
}
```

### 提取请求参数

```rust
use axum::extract::{Path, Query};
use std::collections::HashMap;

async fn get_user(
    Path(id): Path<u32>,
    Query(params): Query<HashMap<String, String>>,
) -> String {
    format!("User ID: {}, Name: {}", id, params.get("name").unwrap_or(&"unknown".into()))
}
```

## 实战经验

在构建这个博客的过程中，我总结了几点经验：

1. **状态管理用 `Arc<T>`** — 多个 handler 共享同一份数据
2. **中间件用 Tower** — 生态成熟，组合灵活
3. **错误处理用 `Result`** — 别用 unwrap，用 `?` 传播
4. **静态文件直接返回文件** — 不需要额外的 crate

> 好的代码不是写得少，而是改得少。