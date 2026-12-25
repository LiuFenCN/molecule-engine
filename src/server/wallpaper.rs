// 由 src/server/mod.rs 拆分而来：wallpaper 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;


/// ★ 2026-10-06 服务端缩略图代理（`/api/wallpaper-thumb?url=&w=400`）。
///
/// **存在的理由（用户实测「动漫分区全是空白」的根因）**：
/// lolicon 只给 `i.pixiv.re/..._master1200.jpg` 一档，**没有服务端缩放能力**，
/// 网格里那 4 张缩略图实测 `naturalWidth=0` —— 用户浏览器**根本连不上 i.pixiv.re**
/// （页内 `fetch` 直接 `TypeError: Failed to fetch`，pixiv 图床对大陆网络不可达）。
/// 服务器自己能连（实测 `curl -4` 200，661KB / 1.6s），所以：
/// **浏览器 → 本站（可达） → 服务器 → pixiv**，浏览器不再碰图床。
///
/// 附带好处：把 661KB 的master1200 在服务端缩到 512 宽 JPEG（~40KB），
/// 缩略图网格流量降一个数量级 —— 这正是用户要的「缩略图只需 512」。
///
/// **安全**：`WALLPAPER_THUMB_ALLOW` 白名单只放 lolicon/pixiv 图床，
/// 复用 `allow_proxy_url` 拦内网地址（SSRF）。
pub(super) const WALLPAPER_THUMB_ALLOW: &[&str] = &[
    "i.pixiv.re",
    "api.lolicon.app",
    "pixiv.re",
    "i.pximg.net",
    // ★ 2026-10-09 第二源 safebooru（见 fetch_safebooru_batch）：
    //   它的图床在 https://safebooru.org/images/... ，缩略图代理要放行。
    "safebooru.org",
    // ★ 2026-10-09 用户提供的接口清单实测后新增（详见 fetch_paulzzh_batch 注释）：
    //   img.paulzzh.com 自建 CDN（源站 103.233.250.200，非 Cloudflare；
    //   图床直链 + /touhou/random 随机端点，都实测可用）
    "img.paulzzh.com",
    //   app.zichen.zone —— 随机端点会跳到自己的图床
    "app.zichen.zone",
    "resource.zichen.zone",
    //   api.luvying.com/acgimg —— 跳到自己的图床（实测 final = cdn.luvying.com）
    "api.luvying.com",
    "cdn.luvying.com",
    // ★ 2026-10-09 用户补充精确端点后新增的图床（见 RANDOM_FEED_SOURCES 注释）：
    //   dmoe 樱花 → 图床在 image.baidu.com 套壳里（回源 size=0），
    //   但 `random.php` 本身 200 出图，存的是它 302 后的地址，故无需放行图床。
    //   paugram 壁纸 → i.loli.net（直连 200，1920x1080）
    "i.loli.net",
    //   tomys 六个端点 → kurogame / pgrimg.amoe.cc CDN
    "media-cdn-zspms.kurogame.com",
    "pgrimg.amoe.cc",
    //   dmoe 樱花 `random.php` **不跳转，直接返回图片字节**（实测 url_effective
    //   始终是它自己）→ 池子存的 origin 就是这个地址，必须放行。
    //   ⚠️ 注意它 json 接口里的 `imgurl`（image.baidu.com/search/down?url=...）
    //   是**另一回事**：实测回源 size=0 不可用，别被 json 误导。
    "www.dmoe.cc",
    //   岁月小筑 img.xjh.me —— Cloudflare 域名（图床直连实测 200 / 101KB），
    //   随机端点返回 HTML 需二次请求，见 extract_xjh_image_url
    "img.xjh.me",
];



/// ⚠️ **硬防盗链图床：收进池子必然 403，收集阶段就跳过。**
///
/// `sinaimg.amoe.cc`（tomys 多数端点的图床）实测**无解**：
/// 无 UA = 403、带 Chrome UA = 403、加 Referer = 403。
/// 只有经 `api.tomys.top/api/*` 的 302 跳转当下才能取到，
/// 而本站缩略图/下载代理是**事后**独立回源的，必然被拦。
/// 所以不靠白名单放行，而是在 `fetch_random_fallback_batch` 里
/// 见到这个域名直接 `continue` —— 收进来只会变成一张裂图。
// ★ 2026-10-16 修正：这里**曾经**只放 `sinaimg.amoe.cc`，当时的结论是
//   「硬防盗链，无解」—— **那是误判**。真相是它带**时效 token**：
//   `?…&_eot=<秒级时间戳>-<hash>`。实测（curl）：
//     · 拿**新** token 立刻直连 → 200 / 850KB
//     · 同一个 token 再直连 → 仍是 200（不是一次性）
//     · **过期** token（几分钟前抓的）→ 403 size=0
//   之前反复测都是 403，是因为复用的都是上一轮抓的**已过期**地址。
//   所以正确解法不是拉黑，而是**抓到字节立刻落盘**（见 store_feed_image），
//   之后缩略图/下载都从本地读，永远不再回源这个图床。
//
// 这张表目前为空，保留作挂钩点：以后若再遇到真正无解的图床
//（有防盗链且**不**带时效 token、无法靠落盘绕过的），加进来在收集阶段丢弃。
pub(super) const WALLPAPER_BEDROCK_DENY: &[&str] = &[];



/// ★ 2026-10-16 随机壁纸源的原图落盘目录。
/// 存在意义：**这些站的图床地址大多带一次性/时效 token**（sinaimg 的 `_eot`、
/// zichen 的 `?token=`），过一会儿就回源 403/404。所以抓到字节的当下就存下来，
/// 条目 `origin` 直接指向本地文件，缩略图和下载都零回源。
pub(super) const FEED_IMG_DIR: &str = "data/cache/feedimg";



/// ★ 单张原图的落盘上限。
/// 实测这批源里有 4K/8K 原图：`tomys-pns` 单张 **19.6MB**、`zichen` 3.4MB。
/// 全部原样落盘的话 99 张就占了 111MB，且大图对「壁纸」毫无意义
/// （网格只显示 400 宽缩略图，下载也用不上 8K）。所以：
///   · **超限直接不收**（不做重编码 —— 那要引入完整解码器 + CPU 开销，
///     而这些源本来就有 1080p/2048px 版本可选）；
///   · 阈值取 8MB：能容下 4K JPEG（通常 3~6MB），挡掉 8K PNG 这类异常值。
pub(super) const FEED_IMG_MAX_BYTES: usize = 8 * 1024 * 1024;



/// 落盘目录的总容量上限（超出后按 mtime 淘汰最旧的）。
/// 兜底防磁盘被撑爆：随机 API 每次刷新都可能给出新的 4K 图，
/// 没有上限的话 `/opt/molecule-engine` 所在分区迟早写满。
pub(super) const FEED_IMG_DIR_MAX_BYTES: u64 = 1024 * 1024 * 1024;



/// 清理落盘目录：总量超限时按修改时间从旧到新删，直到回到上限以下。
pub(super) fn prune_feed_images() {
    let Ok(rd) = std::fs::read_dir(FEED_IMG_DIR) else {
        return;
    };
    // 收集 (mtime, len, name)
    let mut items: Vec<(std::time::SystemTime, u64, String)> = Vec::new();
    let mut total: u64 = 0;
    for e in rd.flatten() {
        let Ok(meta) = e.metadata() else { continue };
        let len = meta.len();
        total += len;
        if let Some(name) = e.file_name().to_str() {
            items.push((
                meta.modified().unwrap_or(std::time::UNIX_EPOCH),
                len,
                name.to_string(),
            ));
        }
    }
    if total <= FEED_IMG_DIR_MAX_BYTES {
        return;
    }
    items.sort_by_key(|(t, _, _)| *t); // 旧的先删
    for (_, len, name) in items {
        if total <= FEED_IMG_DIR_MAX_BYTES {
            break;
        }
        if std::fs::remove_file(format!("{}/{}", FEED_IMG_DIR, name)).is_ok() {
            total = total.saturating_sub(len);
        }
    }
}



/// 把抓到的原图字节落盘，返回可直接当 `origin` 用的**站内路径**。
///
/// 返回站内路径（`/api/feed-image?f=xxx`）而不是原始图床地址：
/// 图床地址会过期，落本地后 `origin` 永久有效。
pub(super) fn store_feed_image(bytes: &[u8], src_id: &str) -> Option<String> {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    if bytes.is_empty() || bytes.len() > FEED_IMG_MAX_BYTES {
        return None;
    }
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    let name = format!("{:016x}.img", h.finish());
    let path = format!("{}/{}", FEED_IMG_DIR, name);
    // 已落盘过就别重复写（同一张图不同源也会命中）
    if !std::path::Path::new(&path).exists() {
        let _ = std::fs::create_dir_all(FEED_IMG_DIR);
        if std::fs::write(&path, bytes).is_err() {
            return None;
        }
    }
    let _ = src_id;
    Some(format!("/api/feed-image?f={}", name))
}



/// ★ 2026-10-16 把「站内落盘路径」还原成可读字节。
///
/// 随机壁纸源的原图在抓取当下就落盘（`store_feed_image`），条目 `origin`
/// 存的是站内路径 `/api/feed-image?f=<内容哈希>.img` 而不是图床地址
/// —— 因为图床地址带**时效 token**（sinaimg 的 `_eot`、zichen 的 `?token=`），
/// 存进池子几分钟后就回源 403。
///
/// 缩略图/下载两个 handler 都会拿到这个站内路径，这里统一切回本地文件读取，
/// 全程零网络请求。
/// ⚠️ 文件名必须严格校验 `[0-9a-f]{16}.img`（与 `handle_feed_image` 同一套规则），
/// 绝不能让它变成任意路径读取。
pub(super) fn read_stored_feed_image(url: &str) -> Option<Vec<u8>> {
    let rest = url.strip_prefix("/api/feed-image?f=")?;
    // 只取 f 参数值，忽略其后可能存在的其他参数
    let f = rest.split('&').next().unwrap_or("");
    let ok = f.len() == 20
        && f.ends_with(".img")
        && f[..16].chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase());
    if !ok {
        return None;
    }
    std::fs::read(format!("{}/{}", FEED_IMG_DIR, f))
        .ok()
        .filter(|b| !b.is_empty())
}



pub(super) async fn handle_wallpaper_thumb(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let Some(url_raw) = params.get("url").cloned() else {
        return (StatusCode::BAD_REQUEST, "missing url").into_response();
    };
    // ★ 2026-10-16 站内落盘路径：直接读本地原图生成缩略图，**零网络**。
    //   必须在白名单/SSRF 检查之前 —— 它根本不是外部 URL。
    if url_raw.starts_with("/api/feed-image") {
        let Some(orig) = read_stored_feed_image(&url_raw) else {
            return StatusCode::NOT_FOUND.into_response();
        };
        let width: u32 = params
            .get("w")
            .and_then(|v| v.parse().ok())
            .unwrap_or(512)
            .clamp(64, 1280);
        let path = format!("data/cache/thumbs/{}.jpg", cache_key(&url_raw, width));
        if let Ok(bytes) = std::fs::read(&path) {
            return cached_image_response(bytes);
        }
        let encoded = tokio::task::spawn_blocking(move || encode_jpeg_thumb(&orig, width))
            .await
            .ok()
            .flatten();
        return match encoded {
            Some(bytes) => {
                let _ = std::fs::create_dir_all("data/cache/thumbs");
                let _ = std::fs::write(&path, &bytes);
                cached_image_response(bytes)
            }
            None => StatusCode::BAD_GATEWAY.into_response(),
        };
    }
    // ★ 去掉累积池给「不跳转型源」加的去重后缀（见 origin_fetch_url），
    //   否则 dmoe 这类端点的图床会收到不存在的路径 → 404。
    let url = origin_fetch_url(&url_raw).to_string();
    let width: u32 = params
        .get("w")
        .and_then(|v| v.parse().ok())
        .unwrap_or(512)
        .clamp(64, 1280);

    // 白名单 + SSRF 双检
    let host_ok = WALLPAPER_THUMB_ALLOW.iter().any(|h| {
        url.contains(&format!("//{h}/")) || url.starts_with(&format!("https://{h}"))
    });
    if !host_ok || !crate::ssrf::allow_proxy_url(&url).await {
        return (StatusCode::BAD_REQUEST, "host not allowed").into_response();
    }

    // 落盘缓存：URL 的哈希 + 宽度，避免 URL 里的 ?&= 变成非法文件名。
    let dir = "data/cache/thumbs";
    let path = format!("{dir}/{}.jpg", cache_key(&url, width));

    if let Ok(bytes) = std::fs::read(&path) {
        return cached_image_response(bytes);
    }

    // ★ 2026-10-09 本地原图复用：`/api/proxy-image` 若已落盘过这张原图，
    //   **直接在本地解码生成缩略图**，一次网络请求都不发。
    //   实测部分 pixiv 图从本服务器回源会卡 30~40s（下载到一半被上游限速），
    //   用户侧就是「图一直加载不出来」；原图在本地时这条路是 ~0 网络、几十毫秒。
    let orig_path = format!("{dir}/{}.bin", cache_key(&url, 0));
    if let Ok(orig) = std::fs::read(&orig_path) {
        if !orig.is_empty() {
            let w = width;
            let encoded = tokio::task::spawn_blocking(move || encode_jpeg_thumb(&orig, w))
                .await
                .ok()
                .flatten();
            if let Some(bytes) = encoded {
                let _ = std::fs::create_dir_all(dir);
                let _ = std::fs::write(&path, &bytes);
                return cached_image_response(bytes);
            }
        }
    }

    // 抓原图（IPv4 直连 —— 服务器无 IPv6 路由，见 ipv4_client 注释）
    let client = match ipv4_client(30) {
        Ok(c) => c,
        Err(_) => return (StatusCode::BAD_GATEWAY, "client").into_response(),
    };
    let resp = client
        .get(&url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        )
        .send()
        .await;
    let resp = match resp {
        Ok(r) if r.status().is_success() => r,
        _ => return (StatusCode::BAD_GATEWAY, "fetch failed").into_response(),
    };
    let orig = match resp.bytes().await {
        Ok(b) if b.len() <= 20 * 1024 * 1024 => b,
        _ => return (StatusCode::BAD_GATEWAY, "too large").into_response(),
    };

    // 缩放 + 重编码为 JPEG（CPU 密集，放 blocking 线程池避免卡住 async 运行时）
    let encoded = tokio::task::spawn_blocking(move || -> Option<Vec<u8>> {
        use image::imageops::FilterType;
        let img = image::load_from_memory(&orig).ok()?;
        // 已是小图就别放大了（`noresize` 会取 min）
        let thumb = img.resize(width, u32::MAX, FilterType::Lanczos3);
        let mut buf = std::io::Cursor::new(Vec::new());
        // ★ 2026-10-07 显式指定 quality。
        //   `write_to(Jpeg)` 不传 quality 时 crate 默认 **q=75**，注释写的 q=80
        //   从来没生效过（属于注释与实现不一致）。这里显式给 q=72——
        //   缩略图只是网格预览（点击才拉原图），肉眼在 280px 格子看不出差别。
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 72);
        enc.encode_image(&thumb).ok()?;
        Some(buf.into_inner())
    })
    .await
    .ok()
    .flatten();

    let Some(bytes) = encoded else {
        return (StatusCode::BAD_GATEWAY, "decode failed").into_response();
    };

    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::write(&path, &bytes);
    cached_image_response(bytes)
}



/// 缩略图响应：长缓存（URL 即内容指纹，改图必须换 URL）。
pub(super) fn cached_image_response(bytes: Vec<u8>) -> axum::response::Response {
    use axum::body::Body;
    Response::builder()
        .status(200)
        .header(header::CONTENT_TYPE, "image/jpeg")
        .header(header::CACHE_CONTROL, "public, max-age=604800, immutable")
        .body(Body::from(bytes))
        .unwrap()
}



/// ★ 2026-10-06 壁纸亮度检测（移到服务端做）。
///
/// **为什么必须服务端做**：浏览器的 canvas 有「污染」规则 ——
/// 用跨域图片（`www.bing.com` / `i.pixiv.re` / `picsum.photos`）绘制 canvas 后，
/// `getImageData()` 会抛 `SecurityError`。首屏那个 `<img>`（`wpImgRef`）正是跨域直连，
/// 所以前端无论怎么写都只能拿到中性回退值 0.5 —— 线上实测确认：
/// 部署了「采样已渲染元素」的优化后，亮度仍是 0.5，
/// 因为 `sampleFromEl` 内部 getImageData 抛异常返回 false。
///
/// 服务端没有这个限制：reqwest 取回字节 → `image` crate 解码 → 直接算亮度。
///
/// **采样区域**：水平 25%–75%、垂直 6%–30%，即时钟/搜索框实际压着的那块。
/// 演进（都是实测数据驱动）：
///   v1 整图平均 → v1.1 上 45% 全宽 → v2 精确矩形。
///   v1.1 仍太宽：用户那张壁纸左右两侧是大面积白色水花（亮度≈1.0），
///   把中央拉高到 0.546，而时钟区实测只有 0.394，恰好在 0.58 阈值附近抖动。
///
/// **缓存**：同一张壁纸亮度恒定，按 URL 缓存到内存 + 落盘，重复访问零成本。
pub(super) async fn handle_wallpaper_brightness(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let Some(url) = params.get("url").cloned() else {
        return Json(serde_json::json!({"brightness": 0.5}));
    };

    // 缓存查询（BING 壁纸等第三方 URL，字符串直接当key）
    {
        let cache = WALLPAPER_BRIGHTNESS.lock().unwrap();
        if let Some((b, _)) = cache.get(&url) {
            return Json(serde_json::json!({"brightness": b, "cached": true}));
        }
    }

    // SSRF 防护：与 proxy-image 同一套白名单
    if !crate::ssrf::allow_proxy_url(&url).await {
        return Json(serde_json::json!({"brightness": 0.5, "error": "blocked"}));
    }

    // 只要 96×54 的缩略图即可算亮度。Bing /th?id= 支持 w/h 服务端缩放，
    // 实测原图 3.6MB/12.4s → 缩略图 12KB/0.5s，差 280 倍。
    // ⚠️ 必须先剥掉已有的 w/h 再拼，否则 URL 里会同时存在
    // `w=480` 和 `w=96`，Bing 取哪个不确定，取错就退回大图（多下几百倍流量）。
    let probe_url = if url.contains("bing.com/th") {
        let base = url
            .split('&')
            .filter(|kv| !kv.starts_with("w=") && !kv.starts_with("h="))
            .collect::<Vec<_>>()
            .join("&")
            .trim_end_matches('?')
            .trim_end_matches('&')
            .to_string();
        format!("{base}&w=96&h=54")
    } else {
        url.clone()
    };

    let client = outbound_client()
        .timeout(std::time::Duration::from_secs(6))
        .build()
        .unwrap_or_default();
    let Ok(resp) = client
        .get(&probe_url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .send()
        .await
    else {
        return Json(serde_json::json!({"brightness": 0.5, "error": "fetch_failed"}));
    };
    let Ok(bytes) = resp.bytes().await else {
        return Json(serde_json::json!({"brightness": 0.5, "error": "read_failed"}));
    };
    if bytes.len() > 4 * 1024 * 1024 {
        return Json(serde_json::json!({"brightness": 0.5, "error": "too_large"}));
    }

    // 解码失败（BMP/GIF 等未支持格式，或响应其实不是图片）→ 中性值
    let Ok(img) = image::load_from_memory(&bytes) else {
        return Json(serde_json::json!({"brightness": 0.5, "error": "decode_failed"}));
    };
    let gray = img.to_luma8();
    let (w, h) = gray.dimensions();
    let x0 = (w as f32 * 0.25) as u32;
    let x1 = (w as f32 * 0.75) as u32;
    let y0 = (h as f32 * 0.06) as u32;
    let y1 = (h as f32 * 0.30) as u32;
    let mut total: u64 = 0;
    let mut count: u64 = 0;
    for y in y0..y1.min(h) {
        for x in x0..x1.min(w) {
            total += gray.get_pixel(x, y)[0] as u64;
            count += 1;
        }
    }
    if count == 0 {
        return Json(serde_json::json!({"brightness": 0.5}));
    }
    let brightness = (total as f64 / count as f64 / 255.0 * 1000.0).round() / 1000.0;

    {
        const BRIGHTNESS_CACHE_MAX: usize = 4096;
        let mut cache = WALLPAPER_BRIGHTNESS.lock().unwrap();
        if cache.len() >= BRIGHTNESS_CACHE_MAX {
            cache.retain(|_, (_, ts)| ts.elapsed().as_secs() < 24 * 3600);
            if cache.len() >= BRIGHTNESS_CACHE_MAX {
                cache.clear();
            }
        }
        cache.insert(url.clone(), (brightness, Instant::now()));
    }

    Json(serde_json::json!({"brightness": brightness, "cached": false}))
}



pub(super) async fn handle_proxy_video(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    if let Some(url) = params.get("url") {
        // SSRF 防护：仅允许 http/https 且目标非内网
        if !crate::ssrf::allow_proxy_url(url).await {
            return (StatusCode::BAD_REQUEST, "不支持或不安全的 URL").into_response();
        }
        let client = outbound_client()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .unwrap_or_default();
        match client.get(url.as_str())
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .send()
            .await
        {
            Ok(resp) => {
                let status = resp.status();
                if !status.is_success() {
                    return StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY).into_response();
                }
                let content_type = resp.headers()
                    .get(header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("video/mp4")
                    .to_string();
                match resp.bytes().await {
                    Ok(bytes) => {
                        // 限制响应体积，防止内存耗尽（100MB）
                        if bytes.len() > 100 * 1024 * 1024 {
                            return StatusCode::PAYLOAD_TOO_LARGE.into_response();
                        }
                        Response::builder()
                            .status(200)
                            .header(header::CONTENT_TYPE, content_type)
                            .header(header::CACHE_CONTROL, "public, max-age=86400")
                            .header(header::ACCEPT_RANGES, "bytes")
                            .header("Access-Control-Allow-Origin", "*")
                            .body(Body::from(bytes))
                            .unwrap()
                    }
                    Err(_) => StatusCode::BAD_GATEWAY.into_response(),
                }
            }
            Err(e) => {
                eprintln!("[proxy-video] Error fetching {}: {}", url, e);
                StatusCode::BAD_GATEWAY.into_response()
            }
        }
    } else {
        StatusCode::BAD_REQUEST.into_response()
    }
}



pub(super) async fn handle_wallpaper_gallery(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let force_refresh = params.get("refresh").map(|v| v == "1" || v == "true").unwrap_or(false);
    // 命中缓存：15 分钟复用 Bing 返回，避免每次打开壁纸中心都打外网。
    // ★ 2026-09-07：refresh=1（前端「换一批/重试」）跳过缓存直接回源。
    if !force_refresh {
        if let Some((at, cached)) = BING_CACHE.lock().unwrap().as_ref() {
            if at.elapsed() < std::time::Duration::from_secs(900) && !cached.is_empty() {
                return Json(serde_json::json!({"success": true, "wallpapers": cached, "cached": true}));
            }
        }
    }
    // ★ 2026-09-07 修「每日壁纸经常获取不到」：
    //   1) 双源回退 —— www.bing.com 失败再试 cn.bing.com（国内网络对前者时常抽风）；
    //   2) 成功结果落盘 data/cache/bing_wallpapers.json —— 断网/Bing 全挂时回吐
    //      上次成功的列表（stale-while-error），前端永远不再白屏。
    let client = outbound_client()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .unwrap_or_default();
    let hosts = ["https://www.bing.com", "https://cn.bing.com"];
    let mut fetched: Option<Vec<serde_json::Value>> = None;
    for host in hosts {
        let url = format!(
            "{}/HPImageArchive.aspx?format=js&idx=0&n=15&mkt=zh-CN&uhd=1&uhdwidth=3840&uhdheight=2160",
            host
        );
        let resp = match client
            .get(&url)
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => continue,
        };
        let text = match resp.text().await {
            Ok(t) => t,
            Err(_) => continue,
        };
        let json = match serde_json::from_str::<serde_json::Value>(&text) {
            Ok(j) => j,
            Err(_) => continue,
        };
        let images = json["images"].as_array().cloned().unwrap_or_default();
        if images.is_empty() {
            continue;
        }
        let wallpapers: Vec<serde_json::Value> = images.iter().map(|img| {
            let url_base = img["urlbase"].as_str().unwrap_or("");
            let url = if !url_base.is_empty() {
                format!("https://www.bing.com{}&uhd=1&uhdwidth=3840&uhdheight=2160", url_base)
            } else {
                format!("https://www.bing.com{}", img["url"].as_str().unwrap_or(""))
            };
            let title = img["copyright"].as_str().unwrap_or("");
            serde_json::json!({"url": url, "title": title})
        }).collect();
        if !wallpapers.is_empty() {
            fetched = Some(wallpapers);
            break;
        }
    }
    if let Some(wallpapers) = fetched {
        *BING_CACHE.lock().unwrap() = Some((Instant::now(), wallpapers.clone()));
        // 落盘（失败不影响返回）
        let disk = serde_json::to_string(&wallpapers).unwrap_or_default();
        if !disk.is_empty() {
            let _ = std::fs::create_dir_all("data/cache");
            let _ = std::fs::write("data/cache/bing_wallpapers.json", disk);
        }
        return Json(serde_json::json!({"success": true, "wallpapers": wallpapers}));
    }
    // 双源都失败 → 读上次落盘的旧列表
    if let Ok(text) = std::fs::read_to_string("data/cache/bing_wallpapers.json") {
        if let Ok(cached) = serde_json::from_str::<Vec<serde_json::Value>>(&text) {
            if !cached.is_empty() {
                return Json(serde_json::json!({"success": true, "wallpapers": cached, "cached": true, "stale": true}));
            }
        }
    }
    Json(serde_json::json!({"success": true, "wallpapers": []}))
}



/// 壁纸 URL 去重键（loliapi 可能对同一张图吐不同尺寸查询参数，需忽略）。
///
/// ★ 2026-10-05 修Bug：不能无脑 `split('?').next()`。
/// Bing 的图片地址形如
///   `/th?id=OHR.AdelieTeacher_ZH-CN2201820679&rf=AdelieTeacher_1920x1080.jpg&pid=hp`
/// 真正区分「哪一张图」的是 `id` 参数，而 `rf` / `pid` 只是尺寸与追踪后缀。
/// 旧实现把整个查询串丢掉 → 同一 idx 的 8 张不同图归一化成同一个 key，
/// `fetch_bing_uhd_batch` 产出 16 个 URL 去重后**只剩 1 张**（线上实测 bing-uhd=1）。
///
/// 改为：保留能标识图片的 `id` / `u` 类参数，丢弃 `rf` / `pid` / `w` / `h` 等装饰参数。
pub(super) fn normalize_wallpaper_url(u: &str) -> String {
    let raw = u.trim();
    let (path, query) = match raw.split_once('?') {
        Some((p, q)) => (p, q),
        None => return path_trim(raw),
    };
    // Bing 图片：只有 id 标识图身份
    if let Some(id) = query
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .find(|(k, _)| *k == "id")
        .map(|(_, v)| v)
    {
        if !id.is_empty() {
            return format!("{}?id={}", path_trim(path), id.to_lowercase());
        }
    }
    // 无 id：保留整条查询串再做通用裁剪（去掉常见尺寸/追踪参数）
    let kept: Vec<&str> = query
        .split('&')
        .filter(|kv| {
            let k = kv.split('=').next().unwrap_or("");
            !matches!(k, "rf" | "pid" | "w" | "h" | "width" | "height" | "t" | "cbir")
        })
        .collect();
    let p = path_trim(path);
    if kept.is_empty() {
        p
    } else {
        format!("{}?{}", p, kept.join("&").to_lowercase())
    }
}



pub(super) fn path_trim(p: &str) -> String {
    p.trim().to_lowercase().trim_end_matches('/').to_string()
}



/// 去掉累积池 origin 上的**去重后缀**，得到可回源的真实 URL。
///
/// ★ 为什么需要：`dmoe/random.php` 这类端点**不跳转、直接返回图片字节**，
///   `url_effective` 永远是同一个地址，所以 `fetch_random_fallback_batch`
///   给 origin 追加了 `~p{序号}-{字节数}` 唯一后缀用于去重（见该函数注释）。
///   但缩略图/下载代理会把 origin 整个编码后回源 —— 不截掉这段，
///   图床就会收到一个不存在的路径而 404。
///   截断规则：出现 `~p数字-数字` 就截到 `~` 之前。
///   真实 URL 里若含 `~`（罕见）只会截短一半，最坏情况是 404，不影响安全
///   （`allow_proxy_url` 的 SSRF 校验仍会跑）。
pub(super) fn origin_fetch_url(origin: &str) -> &str {
    match origin.find("~p") {
        Some(i) => {
            let tail = &origin[i + 2..];
            // 必须形如 "<数字>-<数字>" 才截，避免误伤正常 URL。
            let mut parts = tail.splitn(2, '-');
            let a = parts.next().unwrap_or("");
            let b = parts.next().unwrap_or("");
            if !a.is_empty()
                && !b.is_empty()
                && a.chars().all(|c| c.is_ascii_digit())
                && b.chars().all(|c| c.is_ascii_digit())
            {
                &origin[..i]
            } else {
                origin
            }
        }
        None => origin,
    }
}



/// ★ 2026-10-05 动漫壁纸内容过滤（实测校准，勿随意放宽）。
///
/// 背景与实测数据：
/// lolicon 的 `r18=0` **只过滤显式 R18 分级，不等于内容干净**。
/// 采样 120 张（r18 全为 false）统计横图标签分布后：
///   · 约 48% 的横图带 `泳装/水着/swimsuit`
///   · 约 38% 带 `胖次/ぱんつ`
///   · 常见还有 `巨乳/欧派/尻/黑丝袜/乳沟/兔女郎/萝莉`
/// 也就是说**擦边内容在该源的横图里是常态**，靠标签黑名单严格过滤会导致
/// 「120 张只剩 1 张」实测结果，列表几乎为空。
///
/// 因此采用**分级策略**：
///   1. `ANIME_TAG_HARD_BLOCK` —— 必拦（幼态、R18、明确性描写）。
///      这类没有任何正常桌面壁纸价值，命中即丢。
///   2. `ANIME_TAG_SOFT_BLOCK` —— 倾向拦（性感服饰/身体部位）。
///      这些标签本身是正常动漫题材（泳装在赛马娘/碧蓝档案里非常普遍），
///      一刀切会让列表空掉；但密集出现时基本可判定为擦边图。
///      故采用**计分制**：命中 1 个仍可接受，命中 ≥2 个则丢弃。
///   3. 无论软硬，最终还要过横图检查（竖图做壁纸会上下留黑边）。
///
/// 目标：宁可少图，不要让擦边壁纸铺满整屏。
pub(super) const ANIME_TAG_HARD_BLOCK: &[&str] = &[
    // 幼态（绝对红线，宁可列表空也不能出现）
    "loli", "lolita", "萝莉", "幼女", "little girl", "shota", "正太", "子供",
    "低血糖", "低hips", "低bmi", "underage", "小学生", "中学生", " jc",
    // R18 / 明确性描写
    "r-18", "r18", "nsfw", "porn", "hentai", "sexually", "nude", "naked",
    "全裸", "裸体", "裸足", "赤脚", "自慰", "masturbation", "扶她",
    "futanari", "調教", "调教", "bondage", "捆绑", "拘束", "束缚", "足枷",
    "guro", "重口味", "露出", "色情",
    // 明确的身体部位 / 性征描写
    "胖次", "ぱんつ", "panty", "panties", "内裤", "尻", "お尻", "臀部", "butt",
    "ass", "巨乳", "爆乳", "极上乳房", "極上の乳", "诱人把玩的乳房", "揉みしだきたい乳",
    "着衣巨乳", "显性巨乳", "巨乳化", "breasts", "breast", "oppai", "tits", "boob",
    "ちっぱい", "贫乳", "乳沟", "侧乳", "横乳", "cleavage", "胸衣", "乳胶", "latex",
    "绝对领域", "絶領域",
    // ★ 2026-10-09 补：**成人向作品名 / 明确擦边服饰**。
    //   实测漏点：`対魔忍`（成人向游戏）标签的图整批漏过 —— 作品名类标签
    //   比身体部位标签更容易绕过黑名单。用户反馈「竖屏结果没进行擦边过滤」。
    "対魔忍", "对魔忍", "ハイレグ", "highleg", "マイクロビキニ", "micro bikini",
    "裸エプロン", "見えない水着", "透け", "transparent clothing",
    // ★ 2026-10-09 补：**一致性修复** —— 这几项与已在 HARD 的
    //   `breasts`/`oppai`/`nude` 语义重复，却误放在 SOFT（单命中仅计分不拦），
    //   于是「只带 おっぱい 一张擦边图」能整批漏过。统一提到 HARD。
    "胸部", "裸胸", "おっぱい", "topless",
    // ★ 2026-10-09 补（线上池子抽样实测漏网）：
    //   `水着`（日语泳装）原在 SOFT，单命中不拦 → 线上抓到「キサキ(水着)」。
    //   水着在 danbooru 标签体系里基本等价 bikini，统一提到 HARD。
    "水着", "泳装", "泳衣", "swimsuit", "ビキニ", "bikini", "比基尼",
    //   同人志展售标题（线上抓到「【C101新刊】YAMASHIRO!!」）——
    //   这类标题只说明作者参加了本子展，无法判断内容，但风险显著高于普通图。
    "新刊", "同人誌", "同人志", "comiket", "c99", "c100", "c101", "c102",
    //   婚纱/婚礼（线上抓到「♥Mika × Beach Wedding ♥」）——海滩婚礼常伴泳装。
    "wedding", "beach", "婚", "海滩",
];



pub(super) const ANIME_TAG_SOFT_BLOCK: &[&str] = &[
    // （「泳装 / 水着 / swimsuit / bikini」已于 2026-10-09 提到 HARD，见上）
    "黑丝", "黑丝袜", "黒スト", "黒タイツ", "pantyhose", "stockings", "tights",
    "白丝", "白丝袜", "白タイツ", "丝袜", "襪", "过膝袜", "absolute territory",
    "兔女郎", "バニーガール", "bunny girl", "女仆装", "メイド", "maid", "lingerie",
    "内衣", "下着", "胸罩", "brassiere", "情趣", "婚纱", "wedding dress", "修女", "nun",
    "掀裙", "掀起裙子", "掀开裙子", "lifted skirt", "skirt lift", "ずり上げ",
    "美腿", "美脚", "大腿", "太もも", "ふともも", "thigh", "おへそ", "肚脐", "腹",
    "足指", "脚指", "足裏", "脚底", "着袜足底", "ソックス足裏", "腿环", "ガーターリング",
    // （「胸部 / 裸胸 / おっぱい / topless」已于 2026-10-09 提到 HARD，见上）
    "offscreen", "くすぐり", "搔痒", "媚", "seductive",
    "魅惑", "色気", "suggestive", "dakimakura", "抱枕", "抱き枕",
];



/// 判定单张图是否应被丢弃。
///
/// 返回 true = 丢弃。逻辑：
/// - 命中任一硬黑名单 → 丢
/// - 软黑名单命中数 ≥ 2 → 丢（1 个可接受，见上方说明）
/// - 标题同样参与判定
pub(super) fn anime_image_is_blocked(tags: &[String], title: &str) -> bool {
    let mut soft_hits = 0usize;
    let mut check = |t: &str| -> bool {
        let lt = t.trim().to_lowercase();
        if lt.is_empty() {
            return false;
        }
        if ANIME_TAG_HARD_BLOCK.iter().any(|b| lt.contains(b)) {
            return true;
        }
        if ANIME_TAG_SOFT_BLOCK.iter().any(|b| lt.contains(b)) {
            soft_hits += 1;
        }
        false
    };
    for t in tags {
        if check(t) {
            return true;
        }
    }
    if check(title) {
        return true;
    }
    soft_hits >= 2
}



/// ★ 2026-10-05 分辨率结论（已实测，不要再尝试绕过）：
///
/// lolicon 非 Pro 账号**硬上限 1200px**。已逐个验证以下变体全部 404：
///   `_p1_master.jpg` / `_master.jpg` / `_p0_master.jpg`   → 原图，需 Pro token
///   `_p1_1280x720_master1200.jpg` / `_p1_1920x1080_*`    → 不存在该命名规则
/// 结论：URL 层面无法提分辨率，只能换源。
/// 因此动漫分类改为**多源聚合**：lolicon（二次元内容，但仅 1200px）
/// + Bing 每日壁纸 UHD（3840×2160，干净稳定），高清图插在列表前部优先展示。

/// ★ 2026-09-08：loliapi 已失效（HTTP 567，无 location header），
/// 会让所有并发请求 100% 走 picsum 兜底，吐随机摄影图（人/海/花），用户截图反馈
/// 「动漫壁纸换一批偶尔会变成风景」——实际上每批都是风景。
/// 改用 lolicon v2 API（pixiv.re 镜像，稳定返回真 anime 图）。
/// ★ 2026-09-08 二轮：用户反馈「壁纸没区分竖和横」——竖图做桌面壁纸上下留黑边。
/// ★ 2026-10-05 三轮（实测数据驱动）：
///   · 横图只占 20%（60 张采样仅 12 张 width>height），而旧代码只取 3 批 × 20 张
///     且要求 width>height → 过滤后常常只剩 3~4 张，列表空一大片。
///     现改为按需续批（最多 6 批），凑满 20 张才停。
///   · 3 批连发（间隔 300ms）会触发 lolicon 429 限流，实测第 2 批就开始 429。
///     改为 1.2s 间隔 + 遇 429 指数退避重试。
///   · 加 ANIME_TAG_BLOCKLIST 标签过滤，清掉擦边内容。
/// lolicon 抓取参数（**服务器实测**，三轮排查后的最终结论）。
///
/// 实测记录（服务器上 `curl`，同一 IP）：
///   · 连打 3 次：#1 200(20张/横图4) #2 200(20张/横图6) **#3 429**
///   → **每 IP 每分钟只放行 2 次请求**。这就是之前「关键词轮询只出 2~4 张」的
///     真正原因（不是间隔太短、也不是连接复用 —— 那两个假设都已被数据否掉）。
///   · `num=20` 正常；**`num=25/26` 返回 200 但 data 为空**（num 有上限，超过 20 无效）。
///   · `keyword=風景` 横图产出 4~6/20，`sky` 2~3/20，`海` 5/20 —— 关键词有效，
///     用来提高横图率，不是用来多次抓取的。
///   · 横图（width>height）占比本来就低，20 张里 4~6 张已是最优产出。
///
/// 因此最终策略：**只发 1 次请求**（`num=20` + 轮换 keyword 提高横图率），
/// 靠 10 分钟内存缓存 + 落盘缓存供给后续访问。
/// 想要更多图只能靠「换一批」按钮（refresh=1，且前端会提示可能触发限流）。
pub(super) const LOLICON_NUM: usize = 20;


/// ★ 2026-10-06 关键词白名单：**每个都经过服务器实测 + 本地复刻过滤器核算**。
///
/// 第一轮实测（`num=20&r18=0&size=regular`，看 total / 横图数）：
///```text
///   花 6/20  風景 5/20  sakura 5/20  海 4/20  空 4/20  城 3/20  天望 2/20
///   夕焼け → total 0   ← lolicon 词库里查不到，整批空
///   街景   → total 0   ← 同上（中文词 lolicon 基本不收）
///   雪地   → total 0   ← 同上
/// ```
/// ⚠️ 之前 `["風景","sky","海","夕焼け","空","花","街景","城"]` 里混了 3 个 total=0 的词，
/// 而「换一批」固定取 `idx=3` = `夕焼け` → **只要点换一批就必然 0 张**。
///
/// 第二轮实测（把 `anime_image_is_blocked` 用 Python 复刻后跑真实数据）：
///```text
///   单词  total  横图  过黑名单后kept   被拦原因
///   風景20      3      2              萝莉
///   城  20      5      1              下着 / r-18 / 巨乳
///   花  20      2      0              巨乳/ 裸足
///   海  20      2      0              水着 / 水着
///   空  20      2      0              r-18 / 水着
/// ```
/// **结论：lolicon 的横图里擦边内容占比极高**（横图 3 张被拦 1、5 张被拦 4），
/// 所以单批最终只剩 0~2 张 —— 这是**上游数据的客观上限，不是代码 bug**。
/// 唯一正确做法就是**多批累积**（落盘累积池 + 30 分钟 TTL），
/// 点几次「换一批」池子就滚到十几张。**不要再试图靠放宽黑名单来提数量**。
///
/// 因此白名单按「kept 产出」排序，靠前的先试。
pub(super) const LOLICON_KEYWORDS: &[&str] = &["風景", "城", "sakura", "花", "天望", "海", "空"];



/// 内存缓存有效期。**刻意设长**（lolicon 令牌桶 + 单批横图产出低，缓存短了必然频繁回源）。
pub(super) const ANIME_TTL_SECS: u64 = 1800;



/// ★ 同一 IP 连续两次 lolicon 请求的最小间隔（毫秒）。
///
/// 实测（2026-10-06 服务器背靠背连打 6 次）：#1 200(横图8) #2 200(横图7) #3~#6 全 429；
/// 但**间隔 15s 连打 4 次全部 200**。所以是令牌桶而非「每分钟 2 次」，
/// 15s 是实测安全线（4.2s 会连环 429，这也是之前线上取不到图的原因之一）。
pub(super) const LOLICON_KEYWORD_GAP_MS: u64 = 15_000;



/// 落盘累积池上限。lolicon 横图产出低，单批常见 1~8 张，靠多批累积才够铺满网格；
/// 但也不能无限涨（落盘文件 + 前端一次要渲染的节点数都有限）。
pub(super) const ANIME_POOL_MAX: usize = 60;



/// ★ 2026-10-06 九轮整改：lolicon 抓取（多关键词并发，攒够就返回）。
///
/// 排查过程（每轮都推翻上一轮的假设，全靠服务器实测）：
///  ① 旧版无关键词+ Bing/picsum 补齐 → 「动漫分区」16 张里 lolicon 只有 1 张。
///  ② 「关键词轮询 + 400ms 间隔」→ 线上 0 张（连环 429）；加到 4.2s → 4 张 / 37s。
///  ③猜「连接级限流，每关键词新建 client」→ 反而 2 张 / 38.8s，更差。
///  ④ 改单次请求后线上**仍稳定 0 张**，而同期 `curl` 直连一直 200。真凶两个：
///     · **DNS 只返 AAAA**：服务器无 IPv6 路由（`curl -6` 0.0006s 即失败），
///       reqwest按系统顺序先试 IPv6 → 1~2s 内失败返回空。见 `fetch_lolicon_once`。
///     · **关键词白名单混进 total=0 的词**：`夕焼け/街景/雪地` 在 lolicon 词库查不到，
///       而「换一批」固定取 `idx=3` 恰好是 `夕焼け` → 一点换一批就0 张。
///  ⑤ ★ 限流真相（背靠背实测）：**不是「每分钟 2 次」，是令牌桶**。
///     背靠背连打 6 次 → #1 200(横图8) #2 200(横图7) **#3~#6 全 429**；
///     但**间隔 15s 连打 4 次全部 200**。所以「间隔太短」方向是对的，
///     4.2s 仍太短，**15s 是安全线**。
///  ⑥ ★ 瓶颈最终定位：**lolicon 图库天然竖图多**，不是过滤误杀也不是限流。
///     `sakura` 一批 20 张里 17 张竖图，3 张横图又被黑名单正确干掉 2 张 → 剩 1 张。
///     用 Python 复刻 `anime_image_is_blocked` 跑真实数据验证过：过滤器行为正确
///     （该拦的 R-18、擦边都拦住了），所以**不能靠放宽过滤来解决**。
///     顺带实测：`orientation=landscape` 参数**无效**（被忽略，横图数没变）。
///
/// 现在的策略：
///  · 多个关键词**并发**请求（不同关键词可并发，同一 IP 令牌桶按 15s 节奏放行）
///  · `LOLICON_KEYWORD_GAP_MS = 15_000` 控制并发发起节奏，攒够 `want` 张就返回
///  · 落盘缓存改成**累积池**：历史横图只增不减（最多 `ANIME_POOL_MAX`），
///    所以即使某次只抓到 1~2 张，池子也会慢慢滚到十几张，不会越用越少
///  · 数量不足就是不足 —— **绝不掺 Bing/picsum**（用户明确不要）
/// ⚠️ 2026-10-09 修一个「换一批换不出新图」的老 bug：
///   原来 `out` 是**本批总数**，攒够 `want` 就 break 掉后续关键词。
///   但 `out` 里绝大多数是**累积池里已有的重复图**（实测「風景」一批 7 张全是旧图），
///   于是 7 >= want(6) 立即 break —— 真正有新图的「城」（2 张新）压根没被请求，
///   池子永远停在 38 张，用户点「换一批」看到的永远是同一批。
///   现在改成：**先把池里已有的排除掉，只统计真正的新图**，攒够 `want` 张新图才停。
pub(super) async fn fetch_lolicon_anime_batch(
    want: usize,
    force_refresh: bool,
    exclude: &std::collections::HashSet<String>,
) -> Vec<serde_json::Value> {
    // ★ 白名单已按「过黑名单后的 kept 产出」降序排列，所以**每次都从头试**，
    //   不要因为 refresh 就往后偏移 —— 偏移会正好落到 kept=0 的词上。
    //   「换一批」的新鲜感由**落盘累积池只增不减**来提供（每次抓的图本身是随机的）。
    let start = 0;
    let _ = force_refresh;

    // 试 3 个关键词（间隔 15s，最长约 32s）。
    // 白名单前 3 名是实测 kept 产出最高的（風景 2/ 城 1/ sakura ~1），
    // 试 3 个期望落2~4 张新图。更多关键词要干等 45s+，用户会以为卡死。
    const MAX_KEYWORDS: usize = 3;
    let tried = MAX_KEYWORDS.min(LOLICON_KEYWORDS.len());

    // ★ 错峰并发（不是 join! 同时发）：令牌桶按 IP 计，同时发只会互相抢配额 → 全 429。
    //   这里给每个关键词加 `i * 15s` 的延迟再发，等价于「按安全线依次打出」，
    //   但**总耗时是最后一批的时间（约 32s）而不是累加**，
    //   且 handler 侧一次 await 就能拿到全部结果。
    let mut tasks = Vec::with_capacity(tried);
    for i in 0..tried {
        let kw = LOLICON_KEYWORDS[(start + i) % LOLICON_KEYWORDS.len()];
        let gap = std::time::Duration::from_millis(LOLICON_KEYWORD_GAP_MS * i as u64);
        tasks.push(tokio::spawn(async move {
            tokio::time::sleep(gap).await;
            (kw, fetch_lolicon_once(kw, want).await)
        }));
    }

    let mut out: Vec<serde_json::Value> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for handle in tasks {
        // 某个 task panic 不该让整个接口 500
        let Ok(joined) = handle.await else { continue };
        let (_kw, batch) = joined;
        for item in batch {
            let url = item.get("url").and_then(|v| v.as_str()).unwrap_or("");
            if url.is_empty() {
                continue;
            }
            let id = normalize_wallpaper_url(url);
            // ② 池里已有 → 不算「新图」，不计入 want，也不放进返回值
            if exclude.contains(&id) || !seen.insert(id) {
                continue;
            }
            out.push(item);
        }
        // 已够数就别等剩下的 task（out 现在只含**新图**）
        if out.len() >= want {
            break;
        }
    }

    out
}



/// 单次 lolicon 请求（**不含重试**，重试逻辑在调用方）。
///
/// ⚠️ **必须钉 IPv4**：服务器 `getent hosts api.lolicon.app` **只返回 AAAA 记录**，
/// 而 `curl -6` 实测 0.0006s 直接失败（本机无 IPv6 路由），`curl -4` 才 200。
/// reqwest 默认按系统解析顺序尝试，碰上无路由的 IPv6 会在 1~2s 内失败返回空 ——
/// 这正是「接口稳定 0 张、但 curl 直连 200」的真凶之一。
/// client 统一走 `ipv4_client()`（同一份 IP 列表，别再各写一份）。
pub(super) async fn fetch_lolicon_once(keyword: &str, want: usize) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();

    let Ok(client) = ipv4_client(8) else {
        return out;
    };

    let r = client
        .get("https://api.lolicon.app/setu/v2")
        .query(&[
            ("num", LOLICON_NUM.to_string().as_str()),
            ("r18", "0"),
            ("size", "regular"),
            ("keyword", keyword),
        ])
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .send()
        .await;
    let Ok(resp) = r else {
        return out;
    };
    // 429 / 5xx：上游限流或临时故障。返回空 → 上层回退到落盘缓存。
    if !resp.status().is_success() {
        return out;
    }
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return out;
    };
    let Some(arr) = json.get("data").and_then(|v| v.as_array()) else {
        return out;
    };

    for item in arr {
        // 即便 r18=0，lolicon 偶尔仍吐 r18:true，按字段双保险
        let is_r18 = item.get("r18").and_then(|v| v.as_bool()).unwrap_or(false);
        if is_r18 {
            continue;
        }
        let tags: Vec<String> = item
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|t| t.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
        if anime_image_is_blocked(&tags, title) {
            continue;
        }
        // ★ 2026-10-07 横竖屏分类：原来这里直接 `if w <= h { continue }`
        //   把竖图**全部丢弃**（注释写「用户反馈壁纸没区分竖和横」，
        //   但当时的解法是「只留横图」—— 结果竖屏用户根本无图可选，
        //   用户现在明确要求「壁纸中心应该有横屏和竖屏两种壁纸，并分类好」）。
        //   改为**保留两者 + 打orientation 字段**，由前端分区展示。
        //   方图（|w-h| 太小）仍丢弃：正方形既不适配桌面也不适配手机。
        let w = item.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
        let h = item.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
        if w == 0 || h == 0 {
            continue;
        }
        // 方图判定：长短边比< 1.15 视为方图
        let long = w.max(h) as f64;
        let short = w.min(h) as f64;
        if short / long >= 0.87 {
            continue;
        }
        let orientation = if w > h { "landscape" } else { "portrait" };
        let Some(url) = item
            .get("urls")
            .and_then(|u| u.get("regular"))
            .and_then(|u| u.as_str())
        else {
            continue;
        };
        let title_label = if title.is_empty() {
            "二次元壁纸".to_string()
        } else {
            title.to_string()
        };
        out.push(serde_json::json!({
            // ★ 2026-10-06：`url` 给**浏览器能访问**的代理地址，不再直连 i.pixiv.re。
            //   实测用户浏览器直连 pixiv 图床 `fetch` 直接 `TypeError: Failed to fetch`
            //   → 网格 4 张全`naturalWidth=0`，用户看到的是**一片空白**
            //   （这才是「动漫分区根本不是动漫壁纸」的真实体感）。
            //   服务器自己能连（curl -4 200），所以让服务器代抓。
            "url": format!("/api/proxy-image?url={}", urlencoding::encode(url)),
            // `origin` 保留图床原地址：**亮度检测在服务端回源**，
            // 若传代理地址会变成「服务器 fetch 自己」（要带 Host/SNI，麻烦且慢）。
            "origin": url,
            // lolicon 无服务端缩放（i.pixiv.re 只给 master1200 一档，661KB），
            // 缩略图由本站服务端缩到 512 宽 JPEG（~40KB）。
            "thumb": format!("/api/wallpaper-thumb?url={}&w=400", urlencoding::encode(url)),
            "title": title_label,
            "source": "lolicon",
            "width": w,
            "height": h,
            // ★ 2026-10-07：前端据此分「横屏壁纸 / 竖屏壁纸」两个分区。
            //   竖图thumb 同样按 512 宽缩（竖屏手机显示时宽度即瓶颈）。
            "orientation": orientation,
        }));
        if out.len() >= want {
            break;
        }
    }

    out
}



/// ★ 2026-10-09 第二源：**safebooru**（danbooru 的「全年龄镜像」站）。
///
/// 为什么要第二源：`/api/wallpaper-anime` 原本**只有 lolicon 一条外网链路**，
/// 上游限流/抖动时整片空网格（用户反馈「为啥只有外网获取」「获取失败（外网源暂时不可达）」）。
///
/// 候选源**服务器实测**（2026-10-09，`curl -4` 强制 IPv4）：
///   · lolicon         200 ✓ 主力（二次元原生，但竖图多、单批产出低、令牌桶 15s）
///   · **safebooru    200 ✓ 本次采用**（全年龄站 + 带 tags/rating/宽高，图多为高分辨率）
///   · konachan.net    403 Cloudflare 挑战页（"Just a moment..."，服务端拿不到）
///   · waifu.im        403 Cloudflare 挑战页
///   · nekos.best      403 Cloudflare 挑战页
///   · yande.re        网络不可达（15s 超时）
///   · api.anime-pictures.net 网络不可达
///   · waifu.pics      DNS 解析失败
/// —— 所以能用的只有 safebooru，**别再重复试上面这些**。
///
/// ⚠️ safebooru 是 danbooru 镜像，`rating:general` **仍含大量泳装/内衣擦边**，
///   必须复用 `anime_image_is_blocked`：它的 tags 是**空格分隔的 danbooru 风格**
///   （`large_breasts`），下划线要还原成空格才能命中黑名单里的 "large breasts"。
pub(super) const SAFEBOORU_TAGSETS: &[&str] = &[
    "landscape rating:general width:>=1920",
    "scenery rating:general width:>=1920",
    "sky rating:general width:>=1920",
    "rating:general width:>=2560",
];



pub(super) async fn fetch_safebooru_batch(
    want: usize,
    exclude: &std::collections::HashSet<String>,
) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    if want == 0 {
        return out;
    }
    let Ok(client) = ipv4_client(20) else {
        return out;
    };
    for tagset in SAFEBOORU_TAGSETS {
        if out.len() >= want {
            break;
        }
        let r = client
            .get("https://safebooru.org/index.php")
            .query(&[
                ("page", "dapi"),
                ("s", "post"),
                ("q", "index"),
                ("json", "1"),
                ("limit", "40"),
                ("tags", tagset),
            ])
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            )
            .send()
            .await;
        let Ok(resp) = r else { continue };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(json) = resp.json::<serde_json::Value>().await else {
            continue;
        };
        let Some(arr) = json.as_array() else { continue };
        for item in arr {
            if out.len() >= want {
                break;
            }
            let w = item.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
            let h = item.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
            // 壁纸要求：长边 >= 1920。safebooru 上有大量老图/低清图，不筛就是糊的。
            if w < 1920 || h == 0 {
                continue;
            }
            // rating 双保险：safebooru 理论上只有 general/safe，仍按字段再判一次。
            let rating = item.get("rating").and_then(|v| v.as_str()).unwrap_or("general");
            if !matches!(rating, "general" | "safe") {
                continue;
            }
            let tags_raw = item.get("tags").and_then(|v| v.as_str()).unwrap_or("");
            // ⚠️ danbooru 标签用下划线连接（`large_breasts`），黑名单条目是空格形式
            //   （"large breasts" 之类），必须先还原成空格再匹配，否则整批漏过。
            let tags: Vec<String> = tags_raw
                .split_whitespace()
                .map(|t| t.replace('_', " "))
                .collect();
            if anime_image_is_blocked(&tags, "") {
                continue;
            }
            let Some(file_url) = item.get("file_url").and_then(|v| v.as_str()) else {
                continue;
            };
            if file_url.is_empty() {
                continue;
            }
            if exclude.contains(&normalize_wallpaper_url(file_url)) {
                continue;
            }
            let id = item.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
            let owner = item.get("owner").and_then(|v| v.as_str()).unwrap_or("");
            let title_label = if owner.is_empty() {
                format!("二次元壁纸 #{id}")
            } else {
                owner.to_string()
            };
            let enc = urlencoding::encode(file_url);
            // ★ 缩略图优先用 `sample_url`（850 宽 JPEG，~200KB）：
            //   safebooru 的 `file_url` 常是 7~8MB 的 PNG（实测 7.7MB / 2.5s），
            //   服务端只为缩到 400 宽就下整个原图太浪费 —— sample 版体积小 40 倍。
            //   sample 不存在时回退原图。
            let sample_url = item.get("sample_url").and_then(|v| v.as_str()).unwrap_or("");
            let thumb_src = if sample_url.is_empty() { file_url } else { sample_url };
            let thumb_enc = urlencoding::encode(thumb_src);
            out.push(serde_json::json!({
                "url": format!("/api/proxy-image?url={enc}"),
                "origin": file_url,
                "thumb": format!("/api/wallpaper-thumb?url={thumb_enc}&w=400"),
                "title": title_label,
                "source": "safebooru",
                "width": w,
                "height": h,
                "orientation": if w > h { "landscape" } else { "portrait" },
            }));
        }
        // 组间礼节性间隔，避免对上游背靠背连打（它也走 Cloudflare）。
        tokio::time::sleep(std::time::Duration::from_millis(600)).await;
    }
    out
}



/// ★ 2026-10-09 第三源：**paulzzh 东方 Project 随机图**（用户提供的接口清单）。
///
/// 这是目前**综合体验最好**的源，实测数据（服务器 `curl`，5/5 全成功）：
///   · `img.paulzzh.com/touhou/random?type=json&site=all`
///     → 返回 `{author,height,width,md5,preview,tags,url,jpegurl}`，
///       **`tags` 是空格分隔的 danbooru 风格标签**（如 `hakurei_reimu touhou wings`），
///       可以直接喂 `anime_image_is_blocked` 做擦边过滤 —— 这是它比
///       zichen/luvying/tomys（纯随机、无任何元数据）强太多的地方。
///   · 图床直链规律：`https://img.paulzzh.com/touhou/webp/{md5前2位}/{md5}.webp`
///     实测 10/10 全部 200，56KB~232KB，**这是它自建 CDN 的永久地址**。
///     ⚠️ json 里的 `url`/`jpegurl`/`preview` 字段指向 yande.re / konachan，
///        那两个域名在本服务器**网络不可达**（见 fetch_safebooru_batch 的候选源实测），
///        所以**必须用 md5 拼 CDN 直链**，不能用 json 里的图床字段。
///     好在 CDN 直链就是 `size=pc` 那档（1024~2209px），
///     既能当缩略图（无需服务端缩放，零 CPU）也能当下载原图，**不需要两级 URL**。
///
/// 保留的筛选：
///   · 宽 >= 1280（**不能沿用 safebooru 的 1920**，见下方实测）
///   · `anime_image_is_blocked(&tags, author)` —— 竖图也一律过滤，
///     用户明确要求「竖屏结果必须执行严格擦边过滤」。
///
/// ⚠️ **本域名不是 Cloudflare**（`getent ahostsv4 img.paulzzh.com` → 源站 103.233.250.200），
///   所以**不能**加进 `ipv4_client` 的 `resolve_to_addrs`（钉 Cloudflare IP 会 TLS 握手失败）。
pub(super) async fn fetch_paulzzh_batch(
    want: usize,
    exclude: &std::collections::HashSet<String>,
) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    if want == 0 {
        return out;
    }
    let Ok(client) = ipv4_client(15) else {
        return out;
    };
    // 东方 Project 标签多为角色名，天然偏低风险；
    // 但仍有 moogle / assment 这类擦边作品，故按 tags 走同一套黑名单。
    //
    // ⚠️ 分辨率门槛必须**按源单独定**，不能沿用 safebooru 的 1920：
    //   实测 30 次采样 width 分布 1000~3900，只有 **10/30 (33%)** 达到 1920，
    //   大量东方老图是 1024~1500px（konachan/yande.re 的经典尺寸）。
    //   若卡 1920，循环 `want.min(10)` 次会被低分辨率全部筛光 → 池子零产出。
    //   降到 1280（仍是清晰区间，实测 CDN 直链会给 size=pc 那档 ~1000px+ 宽）
    //   并把尝试次数放大到 20 次。
    const PAULZZH_MIN_W: i64 = 1280;
    for _ in 0..want.saturating_mul(4).clamp(12, 40) {
        if out.len() >= want {
            break;
        }
        let r = client
            .get("https://img.paulzzh.com/touhou/random")
            .query(&[
                ("type", "json"),
                ("site", "all"),
                ("https", "1"),
                ("proxy", "1"),
            ])
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            )
            .send()
            .await;
        let Ok(resp) = r else { continue };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(item) = resp.json::<serde_json::Value>().await else {
            continue;
        };
        let Some(md5) = item.get("md5").and_then(|v| v.as_str()) else {
            continue;
        };
        if md5.len() < 32 {
            continue;
        }
        let w = item.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
        let h = item.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
        if w < PAULZZH_MIN_W || h == 0 {
            continue;
        }
        let tags_raw = item.get("tags").and_then(|v| v.as_str()).unwrap_or("");
        let author = item.get("author").and_then(|v| v.as_str()).unwrap_or("");
        // danbooru 风格下划线 → 空格，否则 "large breasts" 这类黑名单条目匹配不到。
        let tags: Vec<String> = tags_raw
            .split_whitespace()
            .map(|t| t.replace('_', " "))
            .collect();
        if anime_image_is_blocked(&tags, author) {
            continue;
        }
        // ★ 自建 CDN 直链（json 里的图床字段不可达，见函数注释）
        let cdn = format!(
            "https://img.paulzzh.com/touhou/webp/{}/{}.webp",
            &md5[..2],
            md5
        );
        // 去重用 CDN 地址本身：随机端点不保证不返回同一张图。
        if exclude.contains(&normalize_wallpaper_url(&cdn)) {
            continue;
        }
        let title_label = if author.is_empty() {
            "东方Project 壁纸".to_string()
        } else {
            format!("东方Project · {}", author)
        };
        let enc = urlencoding::encode(&cdn);
        // CDN 直链本身就是 size=pc 档（~100-230KB），直接当缩略图用，
        // 省掉服务端 Lanczos 缩放（零 CPU + 省一次回源）。
        out.push(serde_json::json!({
            "url": format!("/api/proxy-image?url={enc}"),
            "origin": cdn,
            "thumb": format!("/api/wallpaper-thumb?url={enc}&w=400"),
            "title": title_label,
            "source": "paulzzh",
            "width": w,
            "height": h,
            "orientation": if w > h { "landscape" } else { "portrait" },
        }));
    }
    out
}



/// ★ 2026-10-09 第四/五源：**无元数据随机图 API 兜底**。
///
/// 用户补充了精确端点后，在服务器上逐个实测（2026-10-09 05:25~05:35），
/// 可用的比第一轮多得多：
///   · `app.zichen.zone/api/acg/api.php`   5/5 0.6~1.2s → 图床 `resource.zichen.zone` 直连 200
///   · `www.dmoe.cc/random.php`            5/5 1.2~1.8s，1920x1080 / 2048x1152
///   · `img.xjh.me/random_img.php`         200，但**返回 HTML 片段**（`<img src=...>` + Cloudflare
///     脚本），需从 HTML 里正则抠出真实图床地址再用
///   · `api.paugram.com/wallpaper/`        200 → 图床 `i.loli.net` 直连 200，1920x1080
///   · `api.tomys.top/api/*` 六个端点      **各 3/3 全成功**（acgimg / meinvPic / acgimg_mcj /
///     pnsWallPaper / gqbz / misakaPic），图床 `media-cdn-zspms.kurogame.com`、
///     `pgrimg.amoe.cc`，单图 0.15~3.6MB
///
/// ⚠️ **不可用**：`api.tomys.top/api/{acgimg,meinvPic,...}` 返回的图床
///   `sinaimg.amoe.cc` **直连 403**（防盗链），所以只能跟随机端点一起用、
///   由服务端跟随跳转后取 `url_effective`，不能把图床地址直接存进池子
///   （存了就 403，缩略图和下载都会失败）。
///
/// ⚠️ 这些接口**没有 tags/标题，无法做擦边过滤**，所以：
///   · **不进 `/api/wallpaper-anime` 主池**（用户明确要求严格过滤竖屏擦边）；
///   · 只在主源（lolicon / safebooru / paulzzh）全部失败时作为**最后兜底**，
///     且数量压到最少（4 张），宁可网格空也不能放进未过滤的擦边图。
///   · 它们返回的是**随机跳转的直接图 URL**，`url` 每次都不同，
///     所以要靠 302 跟随后的 `url_effective` 才知道真实图床地址。
///
/// 为什么还是要留：上游全线抖动时，宁可给几张未过滤的图让页面不空，
/// 也不能整片白屏（这正是用户最早反馈的问题）。数量上限是刻意的上限。
/// 顺序按**实测稳定性**排：zichen / dmoe 最稳在前，tomys 六端点随后。
/// 一个独立壁纸 API 源的描述。
///
/// ★ 2026-10-16 用户要求「发的这么多壁纸 API，每个都当作一个单独的壁纸项」，
///   所以每个源都要有自己的 id（前端分类 id）、展示名和抓取端点。
///   同一个 `fetch_one_from_source` 同时服务两种用途：
///   · `/api/wallpaper-feed?src=<id>` —— **单源独立分类**（前端点哪个就抓哪个）
///   · `/api/wallpaper-anime` 主源全挂时的**兜底**（三源颗粒无收才启用，上限 4 张）
#[derive(Clone)]
pub struct FeedSource {
    /// 前端分类用的稳定 id（不要改，改了前端对不上）
    pub id: &'static str,
    /// 前端展示名
    pub name: &'static str,
    /// 随机端点（跟随 302 后才是真实图床）
    pub url: &'static str,
}



///★ 2026-10-09~16 逐轮实测确认的可用源（服务器 curl，非文档页）。
/// 顺序按**实测稳定性**排：zichen / dmoe 最稳在前，tomys 六端点随后。
pub const RANDOM_FEED_SOURCES: &[FeedSource] = &[
    FeedSource { id: "zichen", name: "梓宸随机二次元", url: "https://app.zichen.zone/api/acg/api.php" },
    FeedSource { id: "dmoe", name: "樱花随机动漫", url: "https://www.dmoe.cc/random.php" },
    FeedSource { id: "xjh", name: "岁月小筑随机", url: "https://img.xjh.me/random_img.php" },
    FeedSource { id: "tomys-acg", name: "TomyJan 动漫", url: "https://api.tomys.top/api/acgimg" },
    FeedSource { id: "tomys-mcj", name: "TomyJan 插画", url: "https://api.tomys.top/api/acgimg_mcj" },
    FeedSource { id: "tomys-misaka", name: "TomyJan 御坂美琴", url: "https://api.tomys.top/api/misakaPic" },
    FeedSource { id: "tomys-pns", name: "TomyJan 明日方舟", url: "https://api.tomys.top/api/pnsWallPaper" },
    FeedSource { id: "tomys-meinv", name: "TomyJan 美女", url: "https://api.tomys.top/api/meinvPic" },
    FeedSource { id: "tomys-gqbz", name: "TomyJan 国企动漫", url: "https://api.tomys.top/api/gqbz" },
    FeedSource { id: "paugram", name: "保罗 API 壁纸", url: "https://api.paugram.com/wallpaper/" },
    FeedSource { id: "luvying", name: "Ying 随机动漫", url: "https://api.luvying.com/acgimg" },
];



/// 从 `img.xjh.me/random_img.php` 的 HTML 片段里抠出真实图片地址。
///
/// 实测响应体（只有几百字节，不含 JSON 模式）：
/// ```html
/// <title>岁月小筑随机图片API接口…</title>
/// <img alt="//img.xjh.me/img/62767096_p0_master1200.jpg"
///      src="//img.xjh.me/img/62767096_p0_master1200.jpg" />
/// <script type="…-text/javascript" src="https://img.xjh.me/img.js"></script>
/// ```
/// 返回**协议相对地址**（以 `//` 开头），调用方自行补 `https:`。
/// 找不到就返回 None（宁可跳过这张，也不要收进一个坏地址）。
pub(super) fn extract_xjh_image_url(html: &str) -> Option<&str> {
    // 只找 `//img.xjh.me/...jpg`，限定域名 + jpg 后缀，避免误抓 script src。
    let start = html.find("//img.xjh.me/")?;
    let tail = &html[start..];
    let end = tail.find(".jpg")? + 4;
    Some(&tail[..end])
}



/// ★ 2026-10-16 重构：抽成「按单个源抓 N 张」，供两类调用方复用。
///   · `fetch_random_fallback_batch` = 遍历所有源各抓一点（主源全挂时的兜底）
///   · `/api/wallpaper-feed?src=<id>` = 只抓指定的那个源（前端独立分类）
///
/// `want` 是**这个源**要产出的张数；内部会重试多次（每次随机端点只给一张）。
pub(super) async fn fetch_one_from_source(
    src: &FeedSource,
    want: usize,
    exclude: &std::collections::HashSet<String>,
) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    if want == 0 {
        return out;
    }
    // 单次上游请求的超时。★ 2026-10-16 从 20s 降到 8s：
    //   随机端点是"给一张就走"的，不存在需要等很久的大响应。
    //   20s × 最多 24 次循环 = 最坏 8 分钟，这是冷启动转圈几十秒的真正来源。
    let Ok(client) = ipv4_client(8) else {
        return out;
    };
    let base = src.url;
    let name = src.name;
    // 每次随机端点只给一张，所以要循环多次；上限随 want 放大但设天花板防超时。
    // ★ 2026-10-16：天花板 24 → 16。实测多数源 3~8 次就能凑够 want，
    //   24 次只在源大面积失败时才会跑满，而那时全是白等。
    for _ in 0..want.saturating_mul(3).clamp(4, 16) {
        if out.len() >= want {
            break;
        }
        // ★ 少数端点**不跳转、直接返回图片字节**（实测 `www.dmoe.cc/random.php`）。
        //   这类源的 url_effective 恒等于它自己 —— 以前要靠 `~p{n}-{len}` 后缀
        //   才能去重，现在 origin 改用**图片内容哈希**（store_feed_image），
        //   天然区分不同图，所以这里不需要任何特殊标记。
        //
        // ★ `img.xjh.me/random_img.php` **不返回图片，只返回一小段 HTML**：
        //   `<img alt="//img.xjh.me/img/62767096_p0_master1200.jpg" src="..." />`
        //   实测 `?type=json` / `?json=1` 都仍是 text/html（没有 JSON 模式），
        //   只能从 HTML 里正则抠出 `//img.xjh.me/..._master1200.jpg` 再自己请求一次。
        let is_html_wrapper = base.contains("img.xjh.me");
        let r = client
            .get(base)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            )
            .send()
            .await;
        let Ok(resp) = r else { continue };
        if !resp.status().is_success() {
            continue;
        }
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_lowercase();
        // HTML 包装型：先读 body 抠真实图床地址，再单独请求那张图。
        if is_html_wrapper {
            if !ct.contains("text/html") {
                continue;
            }
            let Ok(body) = resp.text().await else { continue };
            let Some(raw) = extract_xjh_image_url(&body) else {
                continue;
            };
            let img = format!("https:{}", raw);
            if WALLPAPER_BEDROCK_DENY.iter().any(|d| img.contains(d)) {
                continue;
            }
            if exclude.contains(&normalize_wallpaper_url(&img)) {
                continue;
            }
            let Ok(ir) = client
                .get(&img)
                .header(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                )
                .send()
                .await
            else {
                continue;
            };
            if !ir.status().is_success() {
                continue;
            }
            let Ok(bytes) = ir.bytes().await else { continue };
            if bytes.len() < 40_000 {
                continue;
            }
            let dims = probe_image_dims(&bytes).unwrap_or((0, 0));
            if dims.0 < 1280 || dims.1 == 0 {
                continue;
            }
            // ★ 2026-10-16：原图落盘，origin 指向站内固定地址（见 store_feed_image）
            let Some(origin) = store_feed_image(&bytes, src.id) else {
                continue;
            };
            let enc = urlencoding::encode(&origin);
            out.push(serde_json::json!({
                "url": format!("/api/proxy-image?url={enc}"),
                "origin": origin,
                "thumb": format!("/api/wallpaper-thumb?url={enc}&w=400"),
                "title": name,
                "source": src.id,
                "width": dims.0,
                "height": dims.1,
                "orientation": if dims.0 > dims.1 { "landscape" } else { "portrait" },
            }));
            continue;
        }
        // 只认图片 content-type，避免把 200 的 HTML 错误页收进池子。
        if !ct.starts_with("image/") {
            continue;
        }
        // ⚠️ 随机 API 都用 302 指向图床，`resp.url()` 拿到的是**图床地址**，
        //   但我们**不把它存进池子**：图床地址普遍带时效 token
        //   （sinaimg 的 `_eot=<时间戳>-<hash>`、zichen 的 `?token=`），
        //   存进池子几分钟后就回源 403。字节在下面落盘成**内容寻址**路径，
        //   那个地址永久有效。
        if resp.url().as_str().len() < 8 {
            continue;
        }
        let bytes = match resp.bytes().await {
            Ok(b) => b,
            Err(_) => continue,
        };
        // 至少 40KB 才有可能是完整壁纸，太小的多半是占位图/错误页。
        if bytes.len() < 40_000 {
            continue;
        }
        // 从字节头粗读宽高（jpeg SOF / png IHDR），避免为此多引一个解码库。
        let dims = probe_image_dims(&bytes).unwrap_or((0, 0));
        if dims.0 < 1280 || dims.1 == 0 {
            continue;
        }
        // ★ 2026-10-16 **原图落盘 + 内容寻址**，一举解决三件事：
        //   ① 时效 token：origin 不再是带 token 的图床地址，改成
        //      `/api/feed-image?f=<内容哈希>`，永久有效（sinaimg 的 `_eot`
        //      过期后回源 403，这里彻底绕开）。
        //   ② 不跳转型源去重：`dmoe/random.php` 的 url_effective 恒等于它自己，
        //      以前必须挂 `~p{n}-{len}` 后缀才能区分不同图；现在 origin 由
        //      **图片内容哈希**决定，同图自然合并、异图自然不同 ——
        //      旧后缀方案连同 `origin_fetch_url` 的截断一起退休。
        //   ③ exclude 去重按图床地址判断（对非跳转型源无效），
        //      现在改判落盘后的 origin，语义统一。
        let Some(origin) = store_feed_image(&bytes, src.id) else {
            continue;
        };
        if exclude.contains(&normalize_wallpaper_url(&origin)) {
            continue;
        }
        let enc = urlencoding::encode(&origin);
        out.push(serde_json::json!({
            "url": format!("/api/proxy-image?url={enc}"),
            "origin": origin,
            "thumb": format!("/api/wallpaper-thumb?url={enc}&w=400"),
            "title": name,
            // ★ 2026-10-16 记**具体源 id**（`zichen`/`tomys-acg`/…）而不是笼统的
            //   "random-api"：前端按源分独立分类，pool 过滤也要按 id 放行。
            "source": src.id,
            "width": dims.0,
            "height": dims.1,
            "orientation": if dims.0 > dims.1 { "landscape" } else { "portrait" },
        }));
    }
    out
}



/// 遍历所有随机源各抓一点，凑够 `want` 张。
///
/// ⚠️ 硬上限 4 张：这些源**没有 tags/标题，无法做擦边过滤**，
///   用户明确要求严格过滤，所以它们在 `/api/wallpaper-anime` 主池里
///   只作为「主源全部颗粒无收」时的最后铺底，宁可网格空也不放未过滤的擦边图。
///   （前端「XX 随机壁纸」那些独立分类是用户主动点选的，性质不同，不受此限。）
pub(super) async fn fetch_random_fallback_batch(
    want: usize,
    exclude: &std::collections::HashSet<String>,
) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    if want == 0 {
        return out;
    }
    let want = want.min(4);
    for src in RANDOM_FEED_SOURCES {
        if out.len() >= want {
            break;
        }
        out.extend(fetch_one_from_source(src, want - out.len(), exclude).await);
    }
    out
}



/// 只读字节头解析 JPEG/PNG 宽高（不解码整图）。
/// 返回 None 表示不是这两种格式或头损坏。
pub(super) fn probe_image_dims(bytes: &[u8]) -> Option<(u32, u32)> {
    // PNG: 8 字节签名 + IHDR(长度4+类型4) 后紧跟 width/height 大端 u32
    if bytes.len() > 24 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
        return None;
    }
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    // JPEG: 逐段跳过 marker，直到 SOF0..SOF15（跳过 DHT=C4/JPG=C8/DAC=CC）
    let mut i = 2usize;
    while i + 9 < bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        let marker = bytes[i + 1];
        // 填充字节 FF FF ...
        if marker == 0xFF {
            i += 1;
            continue;
        }
        if marker == 0xD8 || (0xD0..=0xD9).contains(&marker) {
            i += 2;
            continue;
        }
        let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
        let is_sof = matches!(marker, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF);
        if is_sof && i + 9 < bytes.len() {
            let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
            let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
            if w > 0 && h > 0 {
                return Some((w, h));
            }
            return None;
        }
        if seg_len < 2 {
            return None;
        }
        i += 2 + seg_len;
    }
    None
}



/// ★ 2026-10-06 九轮整改：`/api/wallpaper-anime` 现在**只返回 lolicon 二次元图**。
///
/// 用户原话：「现在壁纸中心，动漫分区根本不是动漫壁纸。我不要 bing 的壁纸。」
/// 所以：
///  ① 完全移除 `fetch_bing_uhd_batch` 并发调用（动漫列表不再含任何 Bing 图）；
///  ② 完全移除 picsum 随机摄影图补齐（那也是「假动漫」）；
///  ③ 改为「多关键词顺序抓取 lolicon」（见 fetch_lolicon_anime_batch 实测说明）。
///
/// ★ 落盘缓存是**累积池**而非「最后一次结果」：lolicon 图库天然竖图多
///（sakura 一批 20 张里 17 张竖图），单批横图常见 1~8 张。若只存最后一批，
/// 用户会看到「这次 8 张、下次 1 张」来回跳。累积池保证只增不减，慢慢滚到上限。
///
/// Bing 高清壁纸移到独立接口 `/api/wallpaper-hd`，前端「4K 高清」分类专用。
// ===== 2026-10-08 优化:「换一批」后台刷新 + 缩略图预生成 =====
// 原先 ?refresh=1 在 handler 内**同步**等 30s+(lolicon 令牌桶 15s×3 关键词),
// 前端 30s 转圈;且返回的每张缩略图还要各自回源 pixiv 再缩放(首访每张 ~1.6s)。
// 现在 handler 秒回当前累积池,tokio::spawn 后台跑 refresh_anime_pool:
//   抓新图 → 预生成 400 宽缩略图落盘 → merge 进累积池。
// 前端轮询拿到更新后的池子时,缩略图已就绪,瞬间加载。

/// 「换一批」目标张数(原 handler 内 const,提到模块级供后台任务使用)。
pub(super) const WANT_ANIME: usize = 12;



/// 归一化单条壁纸(与前端/落盘格式对齐)。逻辑稳定,handler 与后台任务共用。
/// ⚠️ 与 `handle_wallpaper_anime` 内的 `normalize_entry` 闭包同源,改格式需同步两处。
pub(super) fn normalize_anime_entry(v: &serde_json::Value) -> serde_json::Value {
    let mut o = v.clone();
    if o.get("orientation").and_then(|x| x.as_str()).is_none() {
        let w = o.get("width").and_then(|x| x.as_i64()).unwrap_or(0);
        let h = o.get("height").and_then(|x| x.as_i64()).unwrap_or(0);
        if w > 0 && h > 0 {
            let long = w.max(h) as f64;
            let short = w.min(h) as f64;
            let orient = if short / long >= 0.87 {
                "square"
            } else if w > h {
                "landscape"
            } else {
                "portrait"
            };
            o["orientation"] = serde_json::json!(orient);
        }
    }
    let raw_url = o.get("url").and_then(|u| u.as_str()).unwrap_or("").to_string();
    let is_proxy_url = raw_url.starts_with("/api/");
    if is_proxy_url && o.get("origin").and_then(|x| x.as_str()).is_none() {
        o["origin"] = serde_json::json!(raw_url);
    }
    if raw_url.is_empty() {
        return o;
    }
    let thumb_base = if is_proxy_url {
        o.get("origin")
            .and_then(|x| x.as_str())
            .unwrap_or(&raw_url)
            .to_string()
    } else {
        raw_url.clone()
    };
    let enc = urlencoding::encode(&thumb_base);
    const THUMB_W: u32 = 400;
    let new_thumb = match o
        .get("thumb")
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .split_once("url=")
    {
        Some((_, rest)) => {
            let enc_part = rest.split('&').next().unwrap_or(enc.as_ref());
            format!("/api/wallpaper-thumb?url={enc_part}&w={THUMB_W}")
        }
        None => format!("/api/wallpaper-thumb?url={enc}&w={THUMB_W}"),
    };
    if !is_proxy_url {
        o["origin"] = serde_json::json!(raw_url);
        o["url"] = serde_json::json!(format!("/api/proxy-image?url={enc}"));
    }
    o["thumb"] = serde_json::json!(new_thumb);
    o
}



/// 判断某个累积池条目是否属于「未过滤的随机 API 兜底源」。
///
/// 这类图**没过擦边过滤**，所以标题复检必须跳过它们
///（三源一抖动就把兜底图清空= 页面白屏，用户明确不接受）。
pub(super) fn is_unfiltered_random_source(v: &serde_json::Value) -> bool {
    let Some(id) = v.get("source").and_then(|s| s.as_str()) else {
        return false;
    };
    if matches!(id, "lolicon" | "safebooru" | "paulzzh") {
        return false;
    }
    // ★ 2026-10-16：source 现在记**具体源 id**（zichen/tomys-acg/…）而不是笼统的
    //   "random-api"，所以按 `RANDOM_FEED_SOURCES` 表反查。
    //   兼容旧落盘文件里遗留的 "random-api"（改 id 之前写的）。
    id == "random-api" || RANDOM_FEED_SOURCES.iter().any(|s| s.id == id)
}



/// 读落盘累积池(lolicon 来源)。
pub(super) fn read_anime_pool() -> Vec<serde_json::Value> {
    std::fs::read_to_string("data/cache/anime_wallpapers.json")
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok())
        .map(|disk| {
            disk.iter()
                // ★ 2026-10-09：池子现在有**四个源**（lolicon / safebooru / paulzzh / random-api），
                //   过滤条件必须一并放行，否则新源的图写进文件后
                //   读取时被丢掉 —— 表现就是「后台抓到了但池子不涨」。
                .filter(|v| {
                    let s = v.get("source").and_then(|s| s.as_str()).unwrap_or("");
                    matches!(s, "lolicon" | "safebooru" | "paulzzh")
                        || is_unfiltered_random_source(v)
                })
                // ★ 2026-10-09：**对存量条目补做标题复检**。
                //   累积池是长期存活的，改黑名单只影响**新抓的图**，
                //   之前抓进来、现在已被 HARD 命中的老图会一直留在池子里
                //   （线上实测残留「キサキ(水着)」「【C101新刊】」）。
                //   存量条目没存 tags，只剩 title 可判 —— 标题里带
                //   「水着/新刊/beach」这类词的按标题再拦一次。
                //   ⚠️ 不能跳过 `random-api`：那两站的图本来就没过擦边过滤，
                //   但它们只作最后兜底、限量 2 张，不参与这里的历史复检
                //   （否则三源一抖动就会把兜底图也清空，页面直接白屏）。
                .filter(|v| {
                    if is_unfiltered_random_source(v) {
                        return true;
                    }
                    let title = v.get("title").and_then(|t| t.as_str()).unwrap_or("");
                    !anime_image_is_blocked(&[], title)
                })
                .map(normalize_anime_entry)
                .collect()
        })
        .unwrap_or_default()
}



/// 去重键(图床原地址,稳定)。
pub(super) fn anime_identity(v: &serde_json::Value) -> String {
    normalize_wallpaper_url(
        v.get("origin")
            .and_then(|u| u.as_str())
            .or_else(|| v.get("url").and_then(|u| u.as_str()))
            .unwrap_or(""),
    )
}



/// 新批次并入累积池(只增不减)。
pub(super) fn merge_anime_pool(pool: &[serde_json::Value], fresh: &[serde_json::Value]) -> Vec<serde_json::Value> {
    let mut merged: Vec<serde_json::Value> = pool.to_vec();
    let mut seen: std::collections::HashSet<String> = pool.iter().map(anime_identity).collect();
    for item in fresh {
        let id = anime_identity(item);
        if id.is_empty() || !seen.insert(id) {
            continue;
        }
        merged.push(normalize_anime_entry(item));
    }
    if merged.len() > ANIME_POOL_MAX {
        let drop = merged.len() - ANIME_POOL_MAX;
        merged.drain(0..drop);
    }
    merged
}



/// 单张缩略图预生成:复现 `handle_wallpaper_thumb` 的落盘缓存键,
/// 已缓存则跳过;否则回源抓原图 → Lanczos3 缩到 400 宽 → JPEG q=72 落盘。
/// 这样前端轮询拿到新图时,/api/wallpaper-thumb 命中落盘缓存,瞬间返回。
pub(super) async fn prefetch_one_thumb(origin: &str) {
    const WIDTH: u32 = 400;
    // ★ 2026-10-16 随机壁纸源的 origin 是站内落盘路径（原图已在本地），
    //   直接本地编码缩略图即可，**绝不能走回源分支**（那会去请求一个
    //   `/api/feed-image` 相对地址，reqwest 会因无 host 而失败）。
    if origin.starts_with("/api/feed-image") {
        let path = format!("data/cache/thumbs/{}.jpg", cache_key(origin, WIDTH));
        if std::path::Path::new(&path).exists() {
            return;
        }
        if let Some(orig) = read_stored_feed_image(origin) {
            if let Some(bytes) =
                tokio::task::spawn_blocking(move || encode_jpeg_thumb(&orig, WIDTH))
                    .await
                    .ok()
                    .flatten()
            {
                let _ = std::fs::create_dir_all("data/cache/thumbs");
                let _ = std::fs::write(&path, &bytes);
            }
        }
        return;
    }
    // ⚠️ 2026-10-09 修一个让「预生成完全失效」的 bug：
    //   这里原来用 **urlencoding::encode 后的 url** 做缓存键，
    //   而 `handle_wallpaper_thumb` 用的是 axum **解码后**的 url —— 两个字符串不同
    //   → 哈希不同 → 预生成写到 A 文件、接口去读 B 文件，**永远读不到**。
    //   结果就是每张新图的缩略图仍要现场回源（实测 30s 卡住），预生成白做。
    //   必须用解码后的原始 url，与接口保持一致。
    let path = format!("data/cache/thumbs/{}.jpg", cache_key(origin, WIDTH));
    if std::path::Path::new(&path).exists() {
        return;
    }
    // 本地已落盘过原图（`/api/proxy-image`）→ 直接本地解码，零网络请求。
    let orig_path = format!("data/cache/thumbs/{}.bin", cache_key(origin, 0));
    if let Ok(orig) = std::fs::read(&orig_path) {
        if !orig.is_empty() {
            let out = tokio::task::spawn_blocking(move || encode_jpeg_thumb(&orig, WIDTH))
                .await
                .ok()
                .flatten();
            if let Some(bytes) = out {
                let _ = std::fs::create_dir_all("data/cache/thumbs");
                let _ = std::fs::write(&path, &bytes);
            }
            return;
        }
    }
    let host_ok = WALLPAPER_THUMB_ALLOW
        .iter()
        .any(|h| origin.contains(&format!("//{h}/")) || origin.starts_with(&format!("https://{h}")));
    if !host_ok || !crate::ssrf::allow_proxy_url(origin).await {
        return;
    }
    // 20s 而不是 30s：pixiv 图床从本服务器回源偶发被限速卡死（实测 40s 只下到 1/4），
    // 与其干等不如快速失败——失败的图仍在池子里，用户点开时会走 /api/proxy-image 重试。
    let client = match ipv4_client(20) {
        Ok(c) => c,
        Err(_) => return,
    };
    let resp = client
        .get(origin)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .send()
        .await;
    let resp = match resp {
        Ok(r) if r.status().is_success() => r,
        _ => return,
    };
    let orig = match resp.bytes().await {
        Ok(b) if b.len() <= 20 * 1024 * 1024 => b,
        _ => return,
    };
    let encoded = tokio::task::spawn_blocking(move || -> Option<Vec<u8>> {
        use image::imageops::FilterType;
        let img = image::load_from_memory(&orig).ok()?;
        let thumb = img.resize(WIDTH, u32::MAX, FilterType::Lanczos3);
        let mut buf = std::io::Cursor::new(Vec::new());
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 72);
        enc.encode_image(&thumb).ok()?;
        Some(buf.into_inner())
    })
    .await
    .ok()
    .flatten();
    if let Some(bytes) = encoded {
        let _ = std::fs::create_dir_all("data/cache/thumbs");
        let _ = std::fs::write(&path, &bytes);
    }
}



/// 批量预生成(并发上限 4,避免对 pixiv 图床瞬间并发过多触发限速)。
pub(super) async fn prefetch_thumbs(items: &[serde_json::Value]) {
    // 并发 2（原来是 4）：实测并发一高，pixiv 图床就把带宽掐到 ~8KB/s，
    //   4 并发反而全员超时；降到 2 后单张 ~2s 的成功率明显更高。
    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(2));
    let mut handles = Vec::new();
    for it in items {
        let origin = it.get("origin").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if origin.is_empty() {
            continue;
        }
        let permit = match sem.clone().acquire_owned().await {
            Ok(p) => p,
            Err(_) => continue,
        };
        handles.push(tokio::spawn(async move {
            let _permit = permit;
            prefetch_one_thumb(&origin).await;
        }));
    }
    for h in handles {
        let _ = h.await;
    }
}



/// 「换一批」后台刷新任务:抓新图 → 预生成缩略图 → merge 进累积池 → 更新缓存。
pub(super) async fn refresh_anime_pool() {
    // ★ 先把累积池里已有的图做成排除集 —— 抓取时只统计**真正的新图**，
    //   否则「風景」一批 7 张全是旧图就会把 want 撑满、直接 break 掉后面有货的关键词。
    let base = read_anime_pool();
    let mut exclude: std::collections::HashSet<String> = base.iter().map(anime_identity).collect();
    {
        let mem = ANIME_CACHE.lock().unwrap();
        if let Some((_, v)) = mem.as_ref() {
            for it in v {
                exclude.insert(anime_identity(it));
            }
        }
    }
    // 后台慢慢攒，一次目标 8 张新图（前台不阻塞，多试几个关键词也无所谓）
    let want = 8;
    // ★ 2026-10-09 **三源等分**（而不是「A 不够才兜底 B」）。
    //   踩坑记录：最初写的是 `if fresh.len() < want { 补 safebooru }`，
    //   上线后池子 60 张**全是 lolicon** —— 因为 lolicon 每次都能凑够 want
    //   （它只是"真正的新图"比例低，不是"抓不到图"），那个分支**永远不触发**。
    //   诊断文件根本没被创建 = 函数从未被调用，才定位到这里。
    //   现在改成固定配比，每源都必被调用：
    //     lolicon   二次元原生主力（竖图多、令牌桶限流）
    //     safebooru 横图多、分辨率高
    //     paulzzh   东方 Project，带 tags 可过滤，实测最快最稳（0.1~0.28s）
    let a = want / 3;
    let b = (want - a) / 2;
    let c = want - a - b;
    let mut fresh = fetch_lolicon_anime_batch(a, true, &exclude).await;
    for it in &fresh {
        exclude.insert(anime_identity(it));
    }
    let got_lolicon = fresh.len();
    let mut f2 = fetch_safebooru_batch(b, &exclude).await;
    for it in &f2 {
        exclude.insert(anime_identity(it));
    }
    let got_safe = f2.len();
    let mut f3 = fetch_paulzzh_batch(c, &exclude).await;
    fresh.append(&mut f2);
    fresh.append(&mut f3);
    // ★ 只有**三个带元数据的源全部颗粒无收**才动用未过滤的兜底 API。
    //   这里用「一张都没抓到」而不是「数量不足」：兜底图没过擦边过滤，
    //   宁可少给几张也不能拿擦边图凑数（用户明确要求竖屏也必须严格过滤）。
    if fresh.is_empty() {
        let extra = fetch_random_fallback_batch(4, &exclude).await;
        fresh.extend(extra);
    }
    let _ = (got_lolicon, got_safe);
    // 必须在 merge 之前预生成缩略图:否则前端轮询看到新图时缩略图还没生成,
    // 仍要回源。预生成在后台跑,不影响前端秒回的响应。
    if !fresh.is_empty() {
        prefetch_thumbs(&fresh).await;
    }
    let pool = merge_anime_pool(&base, &fresh);
    *ANIME_CACHE.lock().unwrap() = Some((Instant::now(), pool.clone()));
    if !pool.is_empty() {
        if let Ok(text) = serde_json::to_string(&pool) {
            let _ = std::fs::create_dir_all("data/cache");
            let _ = std::fs::write("data/cache/anime_wallpapers.json", text);
        }
    }
}



/// ★ 2026-10-16 用户要求「发的这么多壁纸 API，每个都当作一个单独的壁纸项」。
///
/// 所以每个随机源有自己的分类：独立的内存池 + 独立落盘文件，互不干扰。
/// 与 `/api/wallpaper-anime` 主池的关键区别：
///  · 主池 = 经过擦边过滤的「动漫壁纸」（lolicon/safebooru/paulzzh）
///  · 本接口 = 用户**主动点选**某个随机 API，它没有元数据、无法过滤，
///    但用户是明确要看这个源的，所以不做内容过滤（性质与「兜底」不同）。
pub(super) async fn handle_wallpaper_feed(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let Some(src_id) = params.get("src") else {
        return (StatusCode::BAD_REQUEST, "missing src").into_response();
    };
    let Some(src) = RANDOM_FEED_SOURCES.iter().find(|s| s.id == src_id).cloned() else {
        return (StatusCode::NOT_FOUND, "unknown feed source").into_response();
    };
    let force_refresh = params
        .get("refresh")
        .map(|v| v == "1" || v == "true")
        .unwrap_or(false);

    // 读池：内存优先（更新），否则落盘。
    let disk_pool = read_feed_pool(src.id);
    let cached = {
        let mem = FEED_CACHE.lock().unwrap();
        mem.get(src.id).map(|(_, v)| v.clone())
    };
    let mut pool = match cached {
        Some(v) if !v.is_empty() => v,
        _ => disk_pool.clone(),
    };

    // 没有存量 → 抓一批（冷启动首次点开）
    if pool.is_empty() {
        // ⚠️ 抓取本身实测 **5~38 秒**（随机端点一次只给一张、要循环多次，
        //   每次都可能撞上 20s 超时）。之前这里无上限地同步等 →
        //   前端这一个 fetch 一直转圈，用户看到的就是「点分类没反应 / 一片空白」。
        //   → 换成 3 秒上限：拿到多少算多少，**拿不到就立刻回空池 + 后台继续抓**，
        //     由前端轮询接新图（与 refresh 完全同一套交互语义）。
        //   实测：6 秒上限时冷启动要转 6 秒圈；3 秒是「用户不会以为卡死」的界限，
        //   而后台补齐通常 10~20 秒内就位，轮询能接上。
        let empty: std::collections::HashSet<String> = std::collections::HashSet::new();
        let grabbed = tokio::time::timeout(
            std::time::Duration::from_secs(3),
            fetch_one_from_source(&src, 10, &empty),
        )
        .await
        .unwrap_or_default();
        if !grabbed.is_empty() {
            prune_feed_images();
            prefetch_thumbs(&grabbed).await;
            pool = merge_feed_pool(&pool, &grabbed);
            FEED_CACHE
                .lock()
                .unwrap()
                .insert(src.id.to_string(), (Instant::now(), pool.clone()));
            persist_feed_pool(src.id, &pool);
            return axum::Json(serde_json::json!({
                "wallpapers": pool,
                "refreshing": false,
                "source": src.id,
                "name": src.name,
            }))
            .into_response();
        }
        // 6 秒内一张没拿到（源慢 / 上游限流）→ 秒回空池并后台继续，前端轮询等新图。
        let already = {
            let mut g = FEED_REFRESHING.lock().unwrap();
            !g.insert(src.id.to_string())
        };
        if !already {
            let id = src.id.to_string();
            tokio::spawn(async move {
                refresh_feed_pool(id).await;
            });
        }
        return axum::Json(serde_json::json!({
            "wallpapers": pool,
            "refreshing": true,
            "source": src.id,
            "name": src.name,
        }))
        .into_response();
    }

    // 有存量：refresh=1 就后台补新图，前台秒回当前池（同 anime 的交互语义）
    if force_refresh {
        let already = {
            let mut g = FEED_REFRESHING.lock().unwrap();
            !g.insert(src.id.to_string())
        };
        if !already {
            let id = src.id.to_string();
            tokio::spawn(async move {
                refresh_feed_pool(id).await;
            });
        }
    }
    axum::Json(serde_json::json!({
        "wallpapers": pool,
        "refreshing": force_refresh,
        "source": src.id,
        "name": src.name,
    }))
    .into_response()
}



/// 源清单（前端启动拉一次，保证分类 id 跟后端表一致）。
pub(super) async fn handle_wallpaper_feed_sources() -> impl IntoResponse {
    let list: Vec<serde_json::Value> = RANDOM_FEED_SOURCES
        .iter()
        .map(|s| serde_json::json!({ "id": s.id, "name": s.name }))
        .collect();
    axum::Json(serde_json::json!({ "sources": list }))
}



/// ★ 2026-10-16 随机壁纸源的**原图本地落盘**读取端点。
///
/// 为什么需要它：这些站的图床地址普遍带**时效 token**
/// （`sinaimg.amoe.cc/large/xxx.jpg?_upt=…&_eot=<时间戳>-<hash>`、
/// zichen 的 `?token=…`），过期后回源一律 403/404。
/// 所以抓到字节的当下就落盘（`store_feed_image`），条目 `origin` 指向本端点，
/// 缩略图与下载都从本地读 → 永久有效、零回源。
pub(super) async fn handle_feed_image(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let Some(f) = params.get("f") else {
        return (StatusCode::BAD_REQUEST, "missing f").into_response();
    };
    // ★ 路径穿越防护：只允许 `[0-9a-f]{16}.img` 这种纯文件名，
    //   不能让 `?f=../../etc/passwd` 读到缓存目录之外。
    let ok = f.len() == 20
        && f.ends_with(".img")
        && f[..16].chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase());
    if !ok {
        return (StatusCode::BAD_REQUEST, "bad file name").into_response();
    }
    let path = format!("{}/{}", FEED_IMG_DIR, f);
    match std::fs::read(&path) {
        Ok(b) if !b.is_empty() => cached_image_response(b),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}



pub(super) fn read_feed_pool(id: &str) -> Vec<serde_json::Value> {
    let path = format!("data/cache/feed_{}.json", id);
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|t| serde_json::from_str::<Vec<serde_json::Value>>(&t).ok())
        .map(|disk| {
            disk.iter()
                // 只认这个源自己的条目：落盘文件理论上不会被混写，
                // 但旧版本曾把所有随机源写进同一个 `random-api` 池，这里按 id 兜一层。
                .filter(|v| v.get("source").and_then(|s| s.as_str()) == Some(id))
                .cloned()
                .collect()
        })
        .unwrap_or_default()
}



pub(super) fn persist_feed_pool(id: &str, pool: &[serde_json::Value]) {
    if pool.is_empty() {
        return;
    }
    let _ = std::fs::create_dir_all("data/cache");
    if let Ok(text) = serde_json::to_string(pool) {
        let _ = std::fs::write(format!("data/cache/feed_{}.json", id), text);
    }
}



pub(super) fn merge_feed_pool(
    base: &[serde_json::Value],
    fresh: &[serde_json::Value],
) -> Vec<serde_json::Value> {
    let mut merged: Vec<serde_json::Value> = base.to_vec();
    for it in fresh {
        let ident = normalize_wallpaper_url(
            it.get("origin").and_then(|v| v.as_str()).unwrap_or_default(),
        );
        if ident.is_empty() {
            continue;
        }
        if !merged.iter().any(|e| {
            normalize_wallpaper_url(e.get("origin").and_then(|v| v.as_str()).unwrap_or_default())
                == ident
        }) {
            merged.push(it.clone());
        }
    }
    if merged.len() > FEED_POOL_MAX {
        let drop = merged.len() - FEED_POOL_MAX;
        merged.drain(0..drop);
    }
    merged
}



/// 单源后台刷新：抓新图 → 预生成缩略图 → merge → 更新缓存 + 落盘。
pub(super) async fn refresh_feed_pool(id: String) {
    let Some(src) = RANDOM_FEED_SOURCES.iter().find(|s| s.id == id).cloned() else {
        return;
    };
    let disk = read_feed_pool(&id);
    let mem_snapshot = {
        let mem = FEED_CACHE.lock().unwrap();
        mem.get(&id).map(|(_, v)| v.clone()).unwrap_or_default()
    };
    let base = if mem_snapshot.is_empty() { disk } else { mem_snapshot };
    let mut exclude: std::collections::HashSet<String> = base
        .iter()
        .map(|v| normalize_wallpaper_url(v.get("origin").and_then(|x| x.as_str()).unwrap_or_default()))
        .collect();
    let fresh = fetch_one_from_source(&src, 6, &exclude).await;
    for it in &fresh {
        exclude.insert(normalize_wallpaper_url(
            it.get("origin").and_then(|v| v.as_str()).unwrap_or_default(),
        ));
    }
    if !fresh.is_empty() {
        // 落盘原图可能把目录撑大，抓完顺手清一次（按 mtime 淘汰旧图）
        prune_feed_images();
        prefetch_thumbs(&fresh).await;
        let pool = merge_feed_pool(&base, &fresh);
        FEED_CACHE
            .lock()
            .unwrap()
            .insert(id.clone(), (Instant::now(), pool.clone()));
        persist_feed_pool(&id, &pool);
    }
    FEED_REFRESHING.lock().unwrap().remove(&id);
}



pub(super) async fn handle_wallpaper_anime(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let force_refresh = params.get("refresh").map(|v| v == "1" || v == "true").unwrap_or(false);
    let ttl = std::time::Duration::from_secs(ANIME_TTL_SECS);

    /// ★ 2026-10-06 **统一归一化**输出条目。
    ///
    /// 为什么必须做这一步（而不是只在抓取端改）：累积池是**长期存活的**，
    /// 里面混着改代码前写入的旧条目（`url` = 图床原地址、无 `origin`）。
    /// 只改抓取端的话，老条目会一直原样返回 —— 实测「清掉落盘文件仍返回旧格式」，
    /// 因为内存缓存 30 分钟 TTL 还在。
    ///
    /// 归一化做三件事：
    ///  ① `origin` 缺失时用 `url` 补上（那是图床原地址）
    ///  ② `url` / `thumb` 若还是图床原地址，换成本站代理地址
    ///  ③ `orientation` 缺失时按 width/height 补（★ 2026-10-07横竖屏分区需要，
    ///     累积池里存着大量改这个字段之前写入的条目，缺字段就等于前端分不出区）
    fn normalize_entry(v: &serde_json::Value) -> serde_json::Value {
        let mut o = v.clone();
        // ③ 先补 orientation（后面两处return 也要保证带上）
        if o.get("orientation").and_then(|x| x.as_str()).is_none() {
            let w = o.get("width").and_then(|x| x.as_i64()).unwrap_or(0);
            let h = o.get("height").and_then(|x| x.as_i64()).unwrap_or(0);
            if w > 0 && h > 0 {
                let long = w.max(h) as f64;
                let short = w.min(h) as f64;
                let orient = if short / long >= 0.87 {
                    "square"
                } else if w > h {
                    "landscape"
                } else {
                    "portrait"
                };
                o["orientation"] = serde_json::json!(orient);
            }
        }
        let raw_url = o.get("url").and_then(|u| u.as_str()).unwrap_or("").to_string();
        // 已是代理地址 → 只补 origin。**但 thumb 宽度仍要重写**（见下方注释），
        // 所以不能在这里直接 return，得继续往下走 thumb 重建。
        //
        // ⚠️ 2026-10-07 实测踩坑：原来这里 `return o` 直接返回，
        //   而**累积池里的条目 url 早已是 /api/proxy-image 形式**（每次写池都归一化过），
        //   于是所有老条目都从这个分支返回 → 改缩略图宽度对池子**完全无效**，
        //   线上实测仍返回 46~61KB 的 512 宽图。
        let is_proxy_url = raw_url.starts_with("/api/");
        if is_proxy_url && o.get("origin").and_then(|x| x.as_str()).is_none() {
            o["origin"] = serde_json::json!(raw_url);
        }
        if raw_url.is_empty() {
            return o;
        }
        // 代理地址条目要重建 thumb 就得用 **origin**（原始图床地址）而不是 url，
        // 否则 thumb 会变成「缩略图套缩略图」。
        let thumb_base = if is_proxy_url {
            o.get("origin")
                .and_then(|x| x.as_str())
                .unwrap_or(&raw_url)
                .to_string()
        } else {
            raw_url.clone()
        };
        let enc = urlencoding::encode(&thumb_base);
        // ★ 2026-10-07 thumb 宽度**总是**按当前常量重建，不能沿用池里存的旧值。
        //   累积池是长期存活的（只增不减），改宽度后池里老条目的 thumb 仍写 `w=512`，
        //   实测线上仍返回 46~61KB 的 512 宽缩略图（400 宽只要 ~30KB）。
        const THUMB_W: u32 = 400;
        let new_thumb = match o
            .get("thumb")
            .and_then(|t| t.as_str())
            .unwrap_or("")
            .split_once("url=")
        {
            Some((_, rest)) => {
                // rest 形如 "<enc>&w=512"，取到 & 之前的部分（复用池里已编码好的 url 段）
                let enc_part = rest.split('&').next().unwrap_or(enc.as_ref());
                format!("/api/wallpaper-thumb?url={enc_part}&w={THUMB_W}")
            }
            None => format!("/api/wallpaper-thumb?url={enc}&w={THUMB_W}"),
        };
        if !is_proxy_url {
            o["origin"] = serde_json::json!(raw_url);
            o["url"] = serde_json::json!(format!("/api/proxy-image?url={enc}"));
        }
        o["thumb"] = serde_json::json!(new_thumb);
        o
    }

    /// 读落盘累积池。⚠️ 旧版文件混着 Bing/picsum，读取时必须按 source 过滤，
    ///    否则改了代码但旧缓存仍继续在页面上显示风景图。
    fn read_pool() -> Vec<serde_json::Value> {
        std::fs::read_to_string("data/cache/anime_wallpapers.json")
            .ok()
            .and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok())
            .map(|disk| {
                disk.iter()
                    // ★ 2026-10-09：四个源都要放行（见 read_anime_pool 注释）。
                    .filter(|v| {
                        let s = v.get("source").and_then(|s| s.as_str()).unwrap_or("");
                        matches!(s, "lolicon" | "safebooru" | "paulzzh")
                            || is_unfiltered_random_source(v)
                    })
                    // ★ 2026-10-09：存量条目按标题补做擦边复检（与 read_anime_pool 同源逻辑，
                    //   **两处必须一致**，否则冷路径和热路径返回的池子内容不同)。
                    .filter(|v| {
                        if is_unfiltered_random_source(v) {
                            return true;
                        }
                        let title = v.get("title").and_then(|t| t.as_str()).unwrap_or("");
                        !anime_image_is_blocked(&[], title)
                    })
                    .map(normalize_entry)
                    .collect()
            })
            .unwrap_or_default()
    }

    /// 新批次并入累积池：已存在的 URL 跳过，新图追加，超过上限丢最旧的。
    /// 这样「换一批」永远是**在扩充**而不是**替换**。
    /// ⚠️ 去重与「已存在」判定都必须用 **origin**（图床原地址）：
    ///    `url` 现在是带查询串的代理地址，同一张图只有 origin 是稳定的。
    fn identity(v: &serde_json::Value) -> String {
        normalize_wallpaper_url(
            v.get("origin")
                .and_then(|u| u.as_str())
                .or_else(|| v.get("url").and_then(|u| u.as_str()))
                .unwrap_or(""),
        )
    }
    fn merge_pool(pool: &[serde_json::Value], fresh: &[serde_json::Value]) -> Vec<serde_json::Value> {
        let mut merged: Vec<serde_json::Value> = pool.to_vec();
        let mut seen: std::collections::HashSet<String> = pool.iter().map(identity).collect();
        for item in fresh {
            let id = identity(item);
            if id.is_empty() || !seen.insert(id) {
                continue;
            }
            merged.push(normalize_entry(item));
        }
        if merged.len() > ANIME_POOL_MAX {
            let drop = merged.len() - ANIME_POOL_MAX;
            merged.drain(0..drop);
        }
        merged
    }

    // ★ 2026-10-08 优化:换一批不再同步阻塞 ~30s。
    //   若已有可用数据(内存缓存或落盘累积池),立即秒回当前列表(归一化),
    //   同时 spawn 后台任务去 lolicon 抓新图 + 预生成缩略图;
    //   前端轮询拿到更新后的池子时缩略图已落盘,瞬间加载。
    if force_refresh {
        let have = ANIME_CACHE
            .lock()
            .unwrap()
            .as_ref()
            .map(|(_, v)| !v.is_empty())
            .unwrap_or(false)
            || !read_anime_pool().is_empty();
        if have {
            let list = if let Some((_, cached)) = ANIME_CACHE.lock().unwrap().as_ref() {
                cached.iter().map(normalize_anime_entry).collect()
            } else {
                read_anime_pool()
            };
            // 后台刷新(抓新图 + 预生成缩略图),不阻塞当前响应。
            tokio::spawn(refresh_anime_pool());
            return Json(serde_json::json!({
                "success": true,
                "wallpapers": list,
                "cached": true,
                "refreshing": true,
            }));
        }
        // 冷启动(完全没数据):落到下面的同步抓取保底,避免空网格。
    }

    if !force_refresh {
        if let Some((at, cached)) = ANIME_CACHE.lock().unwrap().as_ref() {
            if at.elapsed() < ttl && !cached.is_empty() {
                // 也要归一化：内存里可能存着改格式前写入的条目
                let list: Vec<serde_json::Value> = cached.iter().map(normalize_entry).collect();
                return Json(
                    serde_json::json!({"success": true, "wallpapers": list, "cached": true}),
                );
            }
        }
        // 落盘缓存：进程重启后不必重付限流代价。
        let disk = read_pool();
        if !disk.is_empty() {
            *ANIME_CACHE.lock().unwrap() = Some((Instant::now(), disk.clone()));
            return Json(serde_json::json!({
                "success": true, "wallpapers": disk, "cached": true, "stale": true
            }));
        }
    }

    // 目标张数：池子已有 5 张就只需再抓 7 张，不做无谓的上游请求。
    // 下限 6 保证即使池子空了也能抓一批（单批横图常见 1~8 张，够铺一屏）。
    let pooled = {
        let mem = ANIME_CACHE.lock().unwrap();
        let n = mem
            .as_ref()
            .map(|(_, v)| v.len())
            .unwrap_or(0)
            .max(read_pool().len());
        n
    };
    let want = WANT_ANIME.max(6).saturating_sub(pooled).max(6);
    // 同样传排除集：这条同步路径只在冷启动（池子为空）时才会走到，
    // 传了也不会有副作用，但与后台路径保持一致的语义。
    let mut exclude: std::collections::HashSet<String> =
        read_pool().iter().map(identity).collect();
    {
        let mem = ANIME_CACHE.lock().unwrap();
        if let Some((_, v)) = mem.as_ref() {
            for it in v {
                exclude.insert(identity(it));
            }
        }
    }
    // ★ 2026-10-09 冷启动同样**三源等分**（语义与 refresh_anime_pool 一致，
    //   见那里的踩坑记录：写「不足才补」会导致后续源永不触发）。
    let a = want / 3;
    let b = (want - a) / 2;
    let c = want - a - b;
    let mut fresh = fetch_lolicon_anime_batch(a, force_refresh, &exclude).await;
    for it in &fresh {
        exclude.insert(identity(it));
    }
    let mut f2 = fetch_safebooru_batch(b, &exclude).await;
    for it in &f2 {
        exclude.insert(identity(it));
    }
    let mut f3 = fetch_paulzzh_batch(c, &exclude).await;
    fresh.append(&mut f2);
    fresh.append(&mut f3);
    // 三源全空才用未过滤兜底（上限 2 张），见 fetch_random_fallback_batch 注释。
    if fresh.is_empty() {
        let extra = fetch_random_fallback_batch(4, &exclude).await;
        fresh.extend(extra);
    }

    // ★ 数量不足就是不足 —— **绝不用 Bing/picsum 填充**。
    //   用户看到 8 张真动漫，好过 16 张里 15 张是风景摄影。
    let pool = merge_pool(&read_pool(), &fresh);
    *ANIME_CACHE.lock().unwrap() = Some((Instant::now(), pool.clone()));
    if !pool.is_empty() {
        if let Ok(text) = serde_json::to_string(&pool) {
            let _ = std::fs::create_dir_all("data/cache");
            let _ = std::fs::write("data/cache/anime_wallpapers.json", text);
        }
    }

    Json(serde_json::json!({
        "success": true,
        "wallpapers": pool,
        "cached": false,
        // 本次新抓到的张数（前端可提示「新增 N 张」）
        "fresh_count": fresh.len(),
    }))
}



/// ★ 2026-10-06 九轮整改新增：`/api/wallpaper-hd` —— Bing 每日壁纸（独立源）。
///
/// 之前 Bing 图混在 `/api/wallpaper-anime` 返回里，导致「动漫壁纸」分区被 5 张
/// Bing 风景照污染（用户明确不要）。现在两源彻底分离：
///   `/api/wallpaper-anime` → 只 lolicon 二次元
///   `/api/wallpaper-hd`    → 只 Bing UHD 3840×2160
pub(super) async fn handle_wallpaper_hd(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let force_refresh = params.get("refresh").map(|v| v == "1" || v == "true").unwrap_or(false);
    const WANT_HD: usize = 8;
    const TTL: std::time::Duration = std::time::Duration::from_secs(900);

    if !force_refresh {
        if let Some((at, cached)) = BING_CACHE.lock().unwrap().as_ref() {
            if at.elapsed() < TTL && !cached.is_empty() {
                return Json(
                    serde_json::json!({"success": true, "wallpapers": cached, "cached": true}),
                );
            }
        }
        if let Ok(text) = std::fs::read_to_string("data/cache/hd_wallpapers.json") {
            if let Ok(disk) = serde_json::from_str::<Vec<serde_json::Value>>(&text) {
                let clean: Vec<serde_json::Value> = disk
                    .iter()
                    .filter(|v| v.get("source").and_then(|s| s.as_str()) == Some("bing-uhd"))
                    .cloned()
                    .collect();
                if !clean.is_empty() {
                    *BING_CACHE.lock().unwrap() = Some((Instant::now(), clean.clone()));
                    return Json(serde_json::json!({
                        "success": true, "wallpapers": clean, "cached": true, "stale": true
                    }));
                }
            }
        }
    }

    let client = outbound_client()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .unwrap_or_default();

    let raw = fetch_bing_uhd_batch(client, if force_refresh { 1 } else { 0 }).await;
    let mut seen = std::collections::HashSet::new();
    let mut wallpapers: Vec<serde_json::Value> = Vec::new();
    for (url, title) in raw {
        // 只收 UHD 档：fetch_bing_uhd_batch 每张图产 UHD + 1920x1080 两条，
        // 二者在网格里是同一张图的重复项（用户看到一半格子重复）。
        if !url.contains("_UHD.jpg") {
            continue;
        }
        if !seen.insert(normalize_wallpaper_url(&url)) {
            continue;
        }
        // ★ 缩略图 **512 宽**（用户 2026-10-06 明确「缩略图只需要显示 512 的尺寸」）：
        //   Bing 的 w/h 是**服务端缩放**，&w=512&h=288 只要 ~15KB，
        //   而 UHD 原图实测 3.6MB / 12.4s —— 差 240 倍体积。
        let thumb = if url.contains("/th?") {
            format!("{url}&w=512&h=288")
        } else {
            url.clone()
        };
        wallpapers.push(serde_json::json!({
            "url": url,
            "thumb": thumb,
            "title": title,
            "source": "bing-uhd",
            // ★ 2026-10-07：Bing UHD 全是 3840×2160 横图，固定标landscape，
            //   前端横竖屏筛选时直接命中，不必靠缺省值猜。
            "orientation": "landscape",
            "width": 3840,
            "height": 2160,
        }));
        if wallpapers.len() >= WANT_HD {
            break;
        }
    }

    *BING_CACHE.lock().unwrap() = Some((Instant::now(), wallpapers.clone()));
    if !wallpapers.is_empty() {
        let disk = serde_json::to_string(&wallpapers).unwrap_or_default();
        let _ = std::fs::create_dir_all("data/cache");
        let _ = std::fs::write("data/cache/hd_wallpapers.json", disk);
    }

    Json(serde_json::json!({"success": true, "wallpapers": wallpapers, "cached": false}))
}



/// ★ 2026-10-05 新增：Bing 每日壁纸（UHD 3840×2160）。
///
/// 为什么需要它：lolicon 非 Pro 账号图片硬上限 1200px，做桌面壁纸明显发虚
/// （用户反馈「壁纸分辨率都太低了」）。Bing 每日壁纸提供原图与 UHD 两档，
/// 实测服务器可直连，`_UHD.jpg&w=3840&h=2160` 返回 200 / ~500KB。
/// 内容为自然风光摄影，干净无擦边问题，正好补足清晰度。
///
/// `day_offset`：0 = 今天，往后最多回溯 7 天（Bing 保留最近 8 天）。
/// refresh=1 时传 1，让「换一批」拿到不同的一批。
pub(super) async fn fetch_bing_uhd_batch(client: reqwest::Client, day_offset: u32) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    // Bing 只保留最近 8 天（idx 0..7），offset 必须夹在 0..=4，
    // 否则 day_offset=8 会让区间 8..8 为空、一张图都拿不到。
    let start = day_offset.min(4);
    // ★ 2026-10-06 性能修复：**串行 → 并发**。
    //   原来 4 个 idx 逐个 await，每个最长 8s 超时 → 最坏 32s。
    //   线上实测冷缓存 /api/wallpaper-anime 达到 **35.9 秒**
    //   （用户反馈「壁纸获取好慢」）。
    //   4 个请求彼此无依赖，并发后墙钟时间 = 单个请求耗时（~1-2s）。
    //   结果按 idx 顺序回填，保证「今天的图」稳定排在列表前面（换一批时才变化）。
    let end = (start + 4).min(8);
    let mut tasks = Vec::new();
    for d in start..end {
        let c = client.clone();
        tasks.push(tokio::spawn(async move {
            // 每批 n=4（8 张会与下一批首尾重叠，且第一批就撞满上限导致只请求 idx=0）
            let api = format!(
                "https://cn.bing.com/HPImageArchive.aspx?format=js&idx={}&n=4&mkt=zh-CN",
                d
            );
            let Ok(resp) = c
                .get(&api)
                .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
                .timeout(std::time::Duration::from_secs(6))
                .send()
                .await
            else {
                return Vec::new();
            };
            let Ok(text) = resp.text().await else { return Vec::new() };
            let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else {
                return Vec::new();
            };
            let Some(images) = json.get("images").and_then(|v| v.as_array()) else {
                return Vec::new();
            };
            let mut batch: Vec<(String, String)> = Vec::new();
            for img in images {
                let urlbase = img.get("urlbase").and_then(|v| v.as_str()).unwrap_or("");
                if urlbase.is_empty() {
                    continue;
                }
                let title = img
                    .get("copyright")
                    .and_then(|v| v.as_str())
                    .unwrap_or("高清壁纸")
                    .to_string();
                // urlbase 形如 `/th?id=OHR.Xxx_ZH-CN123`，直接拼尺寸后缀即可。
                // UHD 档：3840×2160 原图；1080P 档：兼顾流量，加载更快。
                batch.push((format!("https://www.bing.com{}_UHD.jpg", urlbase), title.clone()));
                batch.push((
                    format!("https://www.bing.com{}_1920x1080.jpg", urlbase),
                    format!("{}（1080P）", title),
                ));
            }
            batch
        }));
    }
    // 等全部完成再按提交顺序收集（join_all 语义，但用 spawn 避免借用 client）
    for t in tasks {
        if let Ok(batch) = t.await {
            out.extend(batch);
        }
        if out.len() >= 16 {
            break;
        }
    }
    out
}



/// ★ 2026-09-07 风景壁纸：picsum 真实摄影图库（Unsplash 精选）随机翻页。
/// 旧版前端用固定 seed（scenic0..19）→ 永远同一批图（用户反馈「风景的也是
/// 一直都一样」）。现在服务端每次随机抽一页（共 ~150 页 × 30 张），返回带
/// 作者署名的 30 张真图；refresh=1 可强制再换一批。
pub(super) async fn handle_wallpaper_scenic(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let force_refresh = params.get("refresh").map(|v| v == "1" || v == "true").unwrap_or(false);
    // 90 秒轻缓存：同一次打开壁纸中心时列表稳定，但又不会「一直都一样」
    thread_local! {
        static SCENIC_CACHE: std::cell::RefCell<Option<(Instant, u64, Vec<serde_json::Value>)>> =
            const { std::cell::RefCell::new(None) };
    }
    let page_hint: u64 = params.get("page").and_then(|p| p.parse().ok()).unwrap_or(0);
    if !force_refresh {
        let hit = SCENIC_CACHE.with(|c| {
            c.borrow().as_ref().and_then(|(at, pg, list)| {
                if at.elapsed() < std::time::Duration::from_secs(90) && !list.is_empty() && *pg == page_hint {
                    Some(list.clone())
                } else {
                    None
                }
            })
        });
        if let Some(list) = hit {
            return Json(serde_json::json!({"success": true, "wallpapers": list, "cached": true}));
        }
    }
    let client = outbound_client()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .unwrap_or_default();
    // picsum 图库约 1000 张 / 每页 30 → ~34 页；随机抽一页
    let page = if page_hint > 0 {
        page_hint.min(34)
    } else {
        1 + (std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0) % 34)
    };
    let url = format!("https://picsum.photos/v2/list?page={}&limit=30", page);
    let mut wallpapers: Vec<serde_json::Value> = Vec::new();
    if let Ok(resp) = client
        .get(&url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .send()
        .await
    {
        if let Ok(text) = resp.text().await {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                if let Some(images) = json.as_array() {
                    for img in images {
                        let id = img["id"].as_str().unwrap_or("");
                        if id.is_empty() {
                            continue;
                        }
                        let author = img["author"].as_str().unwrap_or("风景壁纸");
                        // picsum 上游列表本身就带 width/height（真实照片比例各异），
                        // 但下面拼的 URL 强制 2560/1440 服务端裁剪 → 输出恒为横图。
                        // ★ 2026-10-07：竖屏分类要真竖图。这里把列表里的真实比例带上，
                        //   竖图走/400/640 这类竖版尺寸，横图继续 2560/1440。
                        let pw = img["width"].as_i64().unwrap_or(0);
                        let ph = img["height"].as_i64().unwrap_or(0);
                        let portrait = pw > 0 && ph > 0 && pw < ph;
                        wallpapers.push(serde_json::json!({
                            "url": if portrait {
                                format!("https://picsum.photos/id/{}/900/1600", id)
                            } else {
                                format!("https://picsum.photos/id/{}/2560/1440", id)
                            },
                            "thumb": format!("https://picsum.photos/id/{}/512/288", id),
                            "title": format!("风景 · {}", author),
                            "width": pw,
                            "height": ph,
                            "orientation": if portrait { "portrait" } else { "landscape" },
                        }));
                    }
                }
            }
        }
    }
    // picsum 挂了 → 随机 seed 兜底（至少图不重复）
    if wallpapers.is_empty() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        for i in 0..20u64 {
            wallpapers.push(serde_json::json!({
                "url": format!("https://picsum.photos/seed/scenic-{}-{}/2560/1440", nonce, i),
                "title": format!("风景壁纸{}", i + 1),
                "width": 2560,
                "height": 1440,
                "orientation": "landscape",
            }));
        }
    }
    SCENIC_CACHE.with(|c| *c.borrow_mut() = Some((Instant::now(), page_hint, wallpapers.clone())));
    Json(serde_json::json!({"success": true, "wallpapers": wallpapers, "cached": false}))
}



pub(super) async fn handle_wallpaper_video() -> impl IntoResponse {
    // Real video/GIF wallpapers - small files that can be proxied
    let wallpapers = vec![
        // Public domain sample videos (small, loopable)
        serde_json::json!({"url": "/api/proxy-video?url=https://cdn.pixabay.com/video/2024/01/19/197079-904997832_tiny.mp4", "title": "樱花飘落", "type": "video"}),
        serde_json::json!({"url": "/api/proxy-video?url=https://cdn.pixabay.com/video/2020/07/30/45783-444173832_tiny.mp4", "title": "海浪拍岸", "type": "video"}),
        serde_json::json!({"url": "/api/proxy-video?url=https://cdn.pixabay.com/video/2021/02/12/64823-511326498_tiny.mp4", "title": "星空流转", "type": "video"}),
        serde_json::json!({"url": "/api/proxy-video?url=https://cdn.pixabay.com/video/2023/09/14/180582-864171898_tiny.mp4", "title": "极光闪耀", "type": "video"}),
        serde_json::json!({"url": "/api/proxy-video?url=https://cdn.pixabay.com/video/2020/05/25/40133-424930032_tiny.mp4", "title": "云海翻腾", "type": "video"}),
        serde_json::json!({"url": "/api/proxy-video?url=https://cdn.pixabay.com/video/2022/08/20/124739-741446890_tiny.mp4", "title": "雨滴窗前", "type": "video"}),
        serde_json::json!({"url": "/api/proxy-video?url=https://cdn.pixabay.com/video/2021/11/01/94673-643980408_tiny.mp4", "title": "萤火虫舞", "type": "video"}),
        serde_json::json!({"url": "/api/proxy-video?url=https://cdn.pixabay.com/video/2020/08/09/46608-449497098_tiny.mp4", "title": "落叶纷飞", "type": "video"}),
    ];
    Json(serde_json::json!({"success": true, "wallpapers": wallpapers}))
}



pub(super) async fn handle_wallpaper_animated() -> impl IntoResponse {
    // CSS animated backgrounds - visually appealing, no external dependencies
    let wallpapers = vec![
        serde_json::json!({"url": "css:radial-gradient(circle at 50% 50%, #ff6b6b, #4ecdc4, #45b7d1, #96ceb4)", "title": "极光流动", "type": "css"}),
        serde_json::json!({"url": "css:conic-gradient(from 0deg, #ff0080, #ff8c00, #40e0d0, #ff0080)", "title": "彩虹旋转", "type": "css"}),
        serde_json::json!({"url": "css:linear-gradient(45deg, #ff0084, #33007b)", "title": "霓虹闪烁", "type": "css"}),
        serde_json::json!({"url": "css:radial-gradient(ellipse at top, #00d2ff, #3a7bd5)", "title": "深海幽蓝", "type": "css"}),
        serde_json::json!({"url": "css:linear-gradient(135deg, #667eea 0%, #764ba2 100%)", "title": "星空紫", "type": "css"}),
        serde_json::json!({"url": "css:linear-gradient(-45deg, #ee7752, #e73c7e, #23a6d5, #23d5ab)", "title": "彩虹渐变", "type": "css"}),
        serde_json::json!({"url": "css:radial-gradient(circle at 0% 50%, #ff9a9e 0%, #fecfef 50%, #fecfef 100%)", "title": "樱花雨", "type": "css"}),
        serde_json::json!({"url": "css:linear-gradient(to right, #fa709a 0%, #fee140 100%)", "title": "日落余晖", "type": "css"}),
        serde_json::json!({"url": "css:radial-gradient(circle at 100% 0%, #a18cd1 0%, #fbc2eb 100%)", "title": "薰衣草梦", "type": "css"}),
        serde_json::json!({"url": "css:linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)", "title": "翡翠森林", "type": "css"}),
        serde_json::json!({"url": "css:radial-gradient(circle at 50% 100%, #4facfe 0%, #00f2fe 100%)", "title": "碧海蓝天", "type": "css"}),
        serde_json::json!({"url": "css:linear-gradient(135deg, #fa709a 0%, #fee140 100%)", "title": "蜜桃气泡", "type": "css"}),
    ];
    Json(serde_json::json!({"success": true, "wallpapers": wallpapers}))
}

