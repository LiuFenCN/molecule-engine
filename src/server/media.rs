// 由 src/server/mod.rs 拆分而来：media 模块。
// 通过 use super::* 复用父模块的类型、常量和导入。
use super::*;


/// favicon 代理：浏览器直连第三方 favicon 常因 CORP/CORB 跨域或路径不标准而失败，
/// 这里服务端统一拉一次再回吐（绕开跨域限制）。
///
/// 入参：`?domain=qq.com` 或 `?domain=https://qq.com`（取 origin）
/// 出参：原始图标字节（image/x-icon / image/png / image/svg+xml 等）
/// 缓存：`favicon_cache: HashMap<domain, (bytes, ts)>`，TTL 24h
/// 候选来源（按顺序尝试，任一成功即返回）：
///   1. 根 HTML `<link rel="icon/apple-touch-icon/shortcut icon">` 声明的真实图标
///   2. 标准兜底 `/favicon.ico` `/favicon.png` `/apple-touch-icon.png` `/favicon.svg`
/// 失败返回 404，前端 onError 兜底字母头像。
pub(super) async fn handle_favicon_proxy(
    State(state): State<AppState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    const TTL_SECS: u64 = 24 * 60 * 60; // 24 小时

    let domain_raw = match params.get("domain") {
        Some(d) => d.trim().to_string(),
        None => return StatusCode::BAD_REQUEST.into_response(),
    };
    if domain_raw.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }

    // 把 https://qq.com/path 归一成 https://qq.com（手动解析避免新增 url 依赖）
    let origin = if let Some(stripped) = domain_raw.strip_prefix("https://").or_else(|| domain_raw.strip_prefix("http://")) {
        let end = stripped.find(['/', '?', '#']).unwrap_or(stripped.len());
        let scheme = if domain_raw.starts_with("https://") { "https" } else { "http" };
        format!("{}://{}", scheme, &stripped[..end])
    } else {
        // 没 scheme 默认 https
        format!("https://{}", domain_raw)
    };
    // ★ 2026-10-07 缓存键加**处理逻辑版本**前缀。
    //   实测踩到：服务重启后内存缓存是空的，但某些域名仍返回「未放大的小ICO」——
    //   那是**浏览器侧**缓存（Cache-Control 86400）在生效，服务端压根没被问到。
    //   加版本前缀只能作废**服务端**条目；浏览器侧那部分靠返回处的
    //   `no-cache` 过渡期（见下方注释）解决。
    //   ⚠️ `origin` 本身必须保持纯净 —— 它还要喂给 SSRF 检查和上游 URL拼接，
    //   带上前缀会让 SSRF 解析出错。版本只进cache key。
    //   v3：加第三方图标库兜底（icon.horse → favicon.im → unavatar.io），
    //   源站全失败时不再直接 404。升版本是为了让旧的无兜底条目立即失效。
    //   v4（2026-11-11）：修掉「HTML 错误页被当图标返回」。旧缓存里存着那批
    //   垃圾字节（25 个站），不换键会一直吐裂图 → 升版本作废。
    //   v5（2026-11-11）：源站探测与第三方库改**并行竞速**（被墙站 12.9s → 0.6s），
    //   兜底链重排（剔除连不上的 favicon.im，加入国内 favicon.cccyun.cc）。
    //   v4 的负缓存里躺着一批「其实能拿到图」的被墙站（7 天有效），必须换键清掉。
    //   v6（2026-11-11）：负缓存分「硬/软」两档（超时不再锁 7 天）、第三方候选改并行。
    //   v5 里已经存了一批「一次超时就被判死」的域名，必须换键让它们重新探测。
    //   v7（2026-12-12）：favicon 位图统一转 WebP；缓存命中分支改用统一 MIME 探测。
    //   换键让旧的 PNG/ICO 缓存条目立即失效（浏览器侧由 FAVICON_BUILD=v7 同步失效）。
    let cache_key = format!("v7:{}", origin);

    // 缓存命中（且未过期）→ 直接回吐
        {
            let cache = state.favicon_cache.read().unwrap();
            if let Some((bytes, ts)) = cache.get(&cache_key) {
                if ts.elapsed().as_secs() < TTL_SECS {
                    // ★ 2026-12-12：缓存命中分支原来手写魔数判断，漏了 WebP（RIFF/WEBP）
                    //   和带 BOM / 前导空白的 SVG，会把它们误标成 image/x-icon。
                    //   统一改用与首次请求完全相同的 detect_favicon_content_type，
                    //   避免「首请求对、缓存命中错」的不一致。认不出时回退 x-icon（缓存里
                    //   只可能是已验证过的字节，不会再是 HTML 垃圾）。
                    let content_type = detect_favicon_content_type(bytes).unwrap_or("image/x-icon");
                    return Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, content_type)
                        .header(header::CACHE_CONTROL, "public, max-age=86400")
                        .body(Body::from(bytes.clone()))
                        .unwrap();
                }
            }
        }

    // ★ 2026-09-08：失败负缓存 —— 浏览器不缓存 404，失败域名每次刷新都会
    // 重新走 SSRF 检查+上游候选探测（慢），前端再走兜底链闪烁（用户反馈
    // 「普通刷新会重新加载图标」）。这里把失败也缓存：命中直接秒回 404
    // 且带 Cache-Control 让浏览器缓存失败结果，刷新时不再打服务器。
    //
    // ★ 2026-10-07 1h → 7d，且浏览器 max-age 同步延长。
    //   实测被墙站点（github.com）首次要 8s（熔断后）+ nginx 60s，
    //   这种「必然失败」的域名每 1h 就要让用户重等一次。
    //   favicon 失败不是会自愈的临时故障（DNS/墙是长期状态），
    //   7 天足够安全，且对用户是纯收益（图标秒出，不卡连接池）。
    // ★ 2026-11-11 负缓存分两档（修「一次超时锁 7 天」）：
    //   实测 openstreetmap.org 首次 404（icon.horse 现场生成超过超时），
    //   紧接着第二次就有图 —— 说明「失败」未必是永久的。
    //   · 硬失败（所有来源都明确答复没有，如 404 / 只有占位图）→ 7 天
    //   · 软失败（出现过超时 / 连不上）           → 10 分钟
    const FAIL_TTL_HARD: u64 = 7 * 24 * 3600;
    const FAIL_TTL_SOFT: u64 = 3 * 60;
    {
        let cache = state.favicon_fail_cache.read().unwrap();
        if let Some(ts) = cache.get(&cache_key) {
            if ts.elapsed().as_secs() < FAIL_TTL_HARD {
                return Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .header(header::CACHE_CONTROL, "public, max-age=604800")
                    .body(Body::empty())
                    .unwrap();
            }
        }
        let soft_key = format!("soft:{}", cache_key);
        if let Some(ts) = cache.get(&soft_key) {
            if ts.elapsed().as_secs() < FAIL_TTL_SOFT {
                return Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .header(header::CACHE_CONTROL, "public, max-age=60")
                    .body(Body::empty())
                    .unwrap();
            }
        }
    }

    // SSRF 防护：必须 http/https 且目标不是内网
    if !crate::ssrf::allow_proxy_url(&origin).await {
        return StatusCode::BAD_REQUEST.into_response();
    }

    // system-proxy feature 已启用：reqwest 自动读取 HTTP_PROXY/HTTPS_PROXY 出网，
    // 本地沙箱出网受限（如 127.0.0.1:12846）时必走代理，否则 502；
    // 生产环境无代理 env 时自动退化为直连，不影响部署。
    //
    // ★ 2026-10-07 性能修复：**per-request 超时从 12s 降到 4s**，并加**整体熔断**。
    //   实测线上 `/api/favicon?domain=github.com` 耗时 **60 秒**（nginx 60s 才504）。
    //   原因：github.com 被墙 → 每个候选都要等满超时；而候选是**串行**探测，
    //   MAX_PROBE=6 → 最坏 6 × 12s = 72s。
    //   favicon 是「锦上添花」的图标，取不到该走前端兜底（字母头像），
    //   绝不能为了它把首屏请求拖成1 分钟 —— 首屏有 948 个图标引用这个接口。
    //   现在：单候选 4s + **累计 8s 熔断**，最坏 8s 返回，前端秒进兜底链。
    let client: &reqwest::Client = &FAVICON_CLIENT;
    let fb_client: &reqwest::Client = &FAVICON_FALLBACK_CLIENT;

    // ★ 2026-11-11 并行竞速（性能关键）。
    //   旧实现是「源站探测（最坏 8s 熔断）→ 失败后才走第三方库」的**串行**链。
    //   实测线上被墙站（chatgpt.com / pixiv.net / youtube）每个要 **12.9s** 才出图：
    //     抓 HTML 4s + 候选探测 8s 熔断 = 12s，而 icon.horse 只要 0.6s 却排在最后。
    //   前端表现就是「图标一直转圈 / 空着」，用户判定为「获取失败」。
    //
    //   现在两条腿**并行 + 先到先用**：
    //     · 国内站：源站 200~600ms 返回大图 → 立刻用，第三方请求被取消
    //     · 墙外站：icon.horse 0.6s 出图 → 立刻用，8s 的源站空等直接丢弃
    // 兜底专用客户端：5s 超时。
    // ★ 2026-11-11 从 2.5s 一路提到 5s，两轮全量实测逼出来的：
    //   icon.horse 对**自己库里还没有**的站要现场去抓（openstreetmap 首次 >2.5s，
    //   二次就 0.76s）；更关键的是**并发下会明显变慢** —— 首屏 6 路并发时，
    //   3.5s 就开始有站（koyso / aigei / wikihow）被误判超时。
    //   候选是并行的，放宽这个超时不会叠加耗时；整体还有 7s 的 race 上限兜着。
    // 竞速整体上限 7s。源站自己还有 8s 熔断（那是最后保险），但实测 p90 只有 3s；
    // 拖过 7s 的都是「几条腿全在超时」的站，再等只会占着连接不放（旧版最坏 12.2s）。
    let race = async {
        let src_fut = probe_source_favicon(client, &origin);
        let third_fut = third_party_favicon(fb_client, &origin);
        tokio::pin!(src_fut);
        tokio::pin!(third_fut);

        let mut src_hit: Option<SourceHit> = None;
        let mut third_hit: Option<(Vec<u8>, &'static str)> = None;
        let mut src_transient = false;
        let mut third_transient = false;
        let mut src_done = false;
        let mut third_done = false;

        // 第一轮：谁先给出可用结果就用谁，另一条腿直接丢弃（future drop = 请求取消）
        loop {
            if src_done && third_done {
                break;
            }
            tokio::select! {
                r = &mut src_fut, if !src_done => {
                    src_done = true;
                    let (hit, tr) = r;
                    src_hit = hit;
                    src_transient = tr;
                    if src_hit.is_some() {
                        break;
                    }
                }
                t = &mut third_fut, if !third_done => {
                    third_done = true;
                    let (hit, tr) = t;
                    third_hit = hit;
                    third_transient = tr;
                    if third_hit.is_some() {
                        break;
                    }
                }
            }
        }

        // 第二轮：源站只拿到「放大过的小图」（HTML 里声明 16x16 那种）→
        // 再给第三方 700ms 抢一张更大的，避免 16px 放大 5 倍显示成糊图。
        if src_hit.as_ref().map(|h| h.upscaled).unwrap_or(false) && !third_done {
            if let Ok((hit, tr)) =
                tokio::time::timeout(std::time::Duration::from_millis(700), &mut third_fut).await
            {
                if hit.is_some() {
                    third_hit = hit;
                }
                third_transient |= tr;
            }
            third_done = true;
        }
        let _ = third_done;
        (src_hit, third_hit, src_transient, third_transient)
    };

    let (src_hit, third_hit, src_transient, third_transient) =
        match tokio::time::timeout(std::time::Duration::from_secs(7), race).await {
            Ok(v) => v,
            Err(_) => (None, None, true, true),
        };

    // 选图：源站（站点自己的真图标）优先；只有当源站只有小图、
    // 而第三方给的分辨率更高时，才换第三方。
    let mut payload: Option<(Vec<u8>, &'static str, u32)> = None;
    match (src_hit, third_hit) {
        (Some(s), Some((tb, tct))) => {
            let td = favicon_max_dimension(&tb).unwrap_or(0);
            payload = Some(if s.upscaled && td > s.orig_dim {
                normalize_third_favicon(tb, tct, td)
            } else {
                (s.bytes, s.ct, s.orig_dim)
            });
        }
        (Some(s), None) => payload = Some((s.bytes, s.ct, s.orig_dim)),
        (None, Some((tb, tct))) => {
            let td = favicon_max_dimension(&tb).unwrap_or(0);
            payload = Some(normalize_third_favicon(tb, tct, td));
        }
        (None, None) => {}
    }

    if let Some((bytes, ct, dim)) = payload {
        // ★ 2026-12-12：favicon 位图统一自动转 WebP（SVG 保留矢量原样）。
        //   流程：大图先降采样 → 再转 WebP（静态/动画都支持）。任一步失败则保留原字节，
        //   绝不因为转换失败而丢图标。
        let (body, out_ct) = if ct == "image/svg+xml" {
            (bytes, ct)
        } else {
            let shrunk = if dim >= 64 {
                shrink_oversized_favicon(&bytes, dim)
            } else {
                None
            };
            let src = shrunk.unwrap_or(bytes);
            // WebP 质量 82：44~80px 的图标肉眼无损，体积比 PNG/ICO 更小。
            match crate::image_webp::to_webp(&src, 0, 82.0) {
                Some(conv) => (conv.bytes, "image/webp"),
                None => (src, ct),
            }
        };
        {
            const FAVICON_CACHE_MAX: usize = 2048;
            let mut cache = state.favicon_cache.write().unwrap();
            if cache.len() >= FAVICON_CACHE_MAX {
                cache.retain(|_, (_, ts)| ts.elapsed().as_secs() < TTL_SECS);
                if cache.len() >= FAVICON_CACHE_MAX {
                    // 仍超限：淘汰最旧的一半，保证热点仍能命中。
                    let mut ages: Vec<(String, std::time::Instant)> =
                        cache.iter().map(|(k, (_, ts))| (k.clone(), *ts)).collect();
                    ages.sort_by_key(|(_, ts)| *ts);
                    for (k, _) in ages.into_iter().take(FAVICON_CACHE_MAX / 2) {
                        cache.remove(&k);
                    }
                }
            }
            cache.insert(cache_key.clone(), (body.clone(), std::time::Instant::now()));
        }
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, out_ct)
            .header(header::CACHE_CONTROL, "public, max-age=604800")
            .body(Body::from(body))
            .unwrap();
    }

    // 源站 + 第三方都失败 → 记入负缓存（分档，见 handler 开头说明）。
    //   hard：所有来源都明确说「没有这个站」→ 7 天
    //   soft：出现过超时/连不上 → 10 分钟（给第三方现场生成、临时抖动留恢复余地）
    let hard_fail = !src_transient && !third_transient;
    {
        let mut cache = state.favicon_fail_cache.write().unwrap();
        if cache.len() >= 4096 {
            cache.retain(|k, ts| {
                let ttl = if k.starts_with("soft:") { 3 * 60 } else { 7 * 24 * 3600 };
                ts.elapsed().as_secs() < ttl
            });
            if cache.len() >= 4096 {
                cache.clear();
            }
        }
        let key = if hard_fail {
            cache_key.clone()
        } else {
            format!("soft:{}", cache_key)
        };
        cache.insert(key, std::time::Instant::now());
    }
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(
            header::CACHE_CONTROL,
            if hard_fail {
                "public, max-age=604800"
            } else {
                "public, max-age=60"
            },
        )
        .body(Body::empty())
        .unwrap()
}



/// 源站 favicon 探测结果（纯数据，不含缓存/响应构造，便于与第三方库**并行竞速**）。
pub(super) struct SourceHit {
    bytes: Vec<u8>,
    /// 小图已被放大到 128 时这里是 `image/png`
    ct: &'static str,
    /// 原始边长（放大前）。用于与第三方图比分辨率、决定是否再降采样。
    orig_dim: u32,
    /// 是否经过「小图放大」——放大过的图不该再走 shrink
    upscaled: bool,
}



/// 只探测源站，拿到 ≥64px 的大图就**立刻返回**（不再等剩余候选）。
///
/// ★ 2026-11-11：从 `handle_favicon_proxy` 里抽出来，专门服务于
///   「与第三方图标库并行竞速」。旧版把探测和响应构造揉在一起，
///   第三方兜底只能排在 8s 熔断之后 —— 被墙站要 12.9s 才出图。
pub(super) async fn probe_source_favicon(client: &reqwest::Client, origin: &str) -> (Option<SourceHit>, bool) {
    const MAX_BYTES: usize = 512 * 1024; // 512KB 上限（favicon 一般 <50KB，留余量）
    // 探测上限：排序后大图候选已在前，通常第 1 个就命中。
    // 设上限是为了兜住「HTML 里声明了 20 个 32x32 link」这种 pathological 情况。
    const MAX_PROBE: usize = 6;
    // 累计熔断：宁可返回已探到的小图（或没图让前端走字母头像），
    // 也不能让这个接口把首屏拖住。
    const TOTAL_BUDGET: std::time::Duration = std::time::Duration::from_secs(8);

    let candidates = collect_favicon_candidates(client, origin).await;
    let started = std::time::Instant::now();
    // 兜底：已探测到的候选中分辨率最高的小图
    let mut best_small: Option<SourceHit> = None;
    // 是否出现过「超时 / 连不上」——决定失败能不能进 7 天长负缓存
    let mut transient = false;

    for url in candidates.into_iter().take(MAX_PROBE) {
        if started.elapsed() > TOTAL_BUDGET {
            transient = true;
            break;
        }
        let resp = match client.get(&url).send().await {
            Ok(r) => r,
            Err(e) => {
                if e.is_timeout() || e.is_connect() {
                    transient = true;
                }
                continue;
            }
        };
        if !resp.status().is_success() {
            continue;
        }
        let bytes = match resp.bytes().await {
            Ok(b) => b,
            Err(e) => {
                if e.is_timeout() || e.is_connect() {
                    transient = true;
                }
                continue;
            }
        };
        if bytes.len() > MAX_BYTES {
            continue;
        }
        // 认不出图片就换下一个候选 —— 绝不能默认按 image/x-icon 转发 HTML 错误页
        let Some(ct) = detect_favicon_content_type(&bytes) else { continue };
        let dim = favicon_max_dimension(&bytes).unwrap_or(0);
        // SVG 读不出像素尺寸（image crate 不解 SVG），但它是矢量大图，缩放无损
        if ct == "image/svg+xml" || dim >= 64 {
            return (
                Some(SourceHit {
                    bytes: bytes.to_vec(),
                    ct,
                    orig_dim: dim,
                    upscaled: false,
                }),
                transient,
            );
        }
        // 太小：先就地放大存进 best_small，继续找更大的。
        // dim == 0 的一律不收 —— 读不出尺寸说明不是能用的位图（畸形 ICO / 空帧），
        // 旧版原样返回会让浏览器解码失败 → 裂图。
        if dim > 0 && best_small.as_ref().map(|b| dim > b.orig_dim).unwrap_or(true) {
            best_small = Some(match upscale_small_favicon(&bytes, dim) {
                Some(u) => SourceHit {
                    bytes: u,
                    ct: "image/png",
                    orig_dim: dim,
                    upscaled: true,
                },
                None => SourceHit {
                    bytes: bytes.to_vec(),
                    ct,
                    orig_dim: dim,
                    upscaled: false,
                },
            });
        }
    }
    (best_small, transient)
}



/// 第三方库给的图统一规整：小于 64px 的位图放大到 128（图标实际显示 44~80px），
/// SVG 原样返回（矢量缩放无损）。返回 `(bytes, content_type, 原始边长)`。
pub(super) fn normalize_third_favicon(
    bytes: Vec<u8>,
    ct: &'static str,
    dim: u32,
) -> (Vec<u8>, &'static str, u32) {
    if ct == "image/svg+xml" {
        return (bytes, ct, dim);
    }
    if dim > 0 && dim < 64 {
        if let Some(up) = upscale_small_favicon(&bytes, dim) {
            return (up, "image/png", dim);
        }
    }
    (bytes, ct, dim)
}



/// 第三方免费 favicon 库兜底 —— **被墙站的唯一出路**。
///
/// 源站在国内连不通时（chatgpt / pixiv / youtube 这类），只能靠境外聚合服务。
/// ★ 2026-11-11 候选链按实测重排（本机直连、无代理 = 国内网络视角）：
///   1. icon.horse        —— 0.5~0.6s；被墙站也能拿到（chatgpt/pixiv/youtube/artstation
///                           逐个实测命中），且返回**原始大图**，质量最好
///   2. favicon.cccyun.cc —— 0.15s，国内服务；但覆盖不全（部分站 403）、多为 32×32
///   3. unavatar.io       —— 0.5~0.7s，**有速率限制**（并发高时直接 429），放最后
///
/// ❌ 已剔除：
///   · favicon.im        —— 本机直连**根本连不上**（0.01s 断在 TLS），之前排在第二位纯属浪费
///   · DuckDuckGo icons / Google s2 —— 国内被墙（实测 12s 超时）
pub(super) async fn third_party_favicon(
    client: &reqwest::Client,
    origin: &str,
) -> (Option<(Vec<u8>, &'static str)>, bool) {
    // 取 host（去掉 www.）—— 第三方库按裸域名索引，www.xxx.com 常常查不到
    let host = match origin
        .split("://")
        .nth(1)
        .and_then(|s| s.split('/').next())
    {
        Some(h) => h.trim_start_matches("www.").to_string(),
        None => return (None, false),
    };
    if host.is_empty() || !host.contains('.') {
        return (None, false);
    }
    // 第三方服务只收域名，**不允许带端口 / 路径 / 协议**
    let urls = [
        format!("https://icon.horse/icon/{host}"),
        format!("https://favicon.cccyun.cc/{host}"),
    ];
    // ★ 2026-11-11：两个候选**并行**取，再按优先级挑第一个可用的。
    //   串行最坏 2 × 5s = 10s（实测 fontsup 这类站真的要 12s 才 404），并行只要 max = 5s。
    //
    //   ⚠️ unavatar.io 已**移除**：它对本批 626 个域名几乎全是 `429 Too Many Requests`
    //   （并行改造后请求量翻倍，它第一个被打爆），保留它只会白占一个并发位。
    let (r0, r1) = tokio::join!(
        fetch_third_favicon(client, &urls[0]),
        fetch_third_favicon(client, &urls[1]),
    );
    let mut transient = false;
    for r in [r0, r1] {
        match r {
            Ok(Some(v)) => return (Some(v), transient),
            Ok(None) => {}      // 明确没有（4xx / 占位图）→ 试下一个
            Err(()) => transient = true, // 超时/连不上 → 可能是暂时性的
        }
    }
    (None, transient)
}



/// 从单个第三方库取一张图。
///
/// 返回 `Ok(Some(_))` = 拿到可用图；`Ok(None)` = 这个库明确没有（4xx、
/// 非图片响应、或现场画的灰底字母占位图）；`Err(())` = 网络层失败（超时/连不上），
/// 上层据此判断「失败是否可能是暂时性的」，避免一次超时就锁死 7 天。
pub(super) async fn fetch_third_favicon(
    client: &reqwest::Client,
    url: &str,
) -> Result<Option<(Vec<u8>, &'static str)>, ()> {
    let resp = client.get(url).send().await.map_err(|_| ())?;
    if !resp.status().is_success() {
        return Ok(None);
    }
    // 第三方给的 Content-Type 不可信（常报 image/x-icon 却是 PNG），按魔数重判。
    let bytes = resp.bytes().await.map_err(|_| ())?;
    if bytes.len() < 100 || bytes.len() > 512 * 1024 {
        return Ok(None);
    }
    let Some(ct) = detect_favicon_content_type(&bytes) else {
        return Ok(None);
    };
    // 聚合服务在「自己也没有这个站的 logo」时，会**现场画一张**浅灰底 + 深灰首字母的
    // 占位图发回来。它看着跟「图标没加载出来」一模一样（用户原话：「有些图标没有
    // 正确获取」），比前端自带的彩色字母头像还丑 → 不要。
    if looks_like_letter_placeholder(&bytes) {
        return Ok(None);
    }
    Ok(Some((bytes.to_vec(), ct)))
}



/// 读取图片的最大边长（px）。无法识别的格式返回 None。
///
/// ★ 2026-10-06：favicon 代理按「分辨率最高的候选」返回，需要先知道尺寸。
///   只解 header 不解码像素，比 `load_from_memory` 快一个量级。
///
/// ★ 2026-10-07：解析 favicon 的**最大**边长。
///
/// ⚠️ 这里必须**特殊处理 ICO**。`favicon.ico` 是「多尺寸容器」：
/// 目录项里通常同时存 16×16 / 32×32 / 48×48（甚至 256×256）。
/// `image` crate 的 `into_dimensions()` 对 ICO **只返回第一个帧的尺寸** ——
/// 实测腾讯云 favicon（949 字节 ICO）就只认到 32×32，而它目录里其实有更大的帧。
/// 于是「32 < 64 → 判定太小」走 best_small 兜底，浏览器再从 ICO 里
/// 挑最小的 16×16 渲染 → 44px 显示时笔画虚化（用户截图里 Gmail/YouTube
/// 一片糊）。
///
/// 这里改为手动读 ICO 目录（结构固定、只有 6+16n 字节），
/// 取**所有帧里的最大边长**，这样排序和阈值判断才是真的。
///
/// （crate 的 IcoDecoder 也能给出最大帧尺寸，但走的是完整解码路径；
/// 这里只读 6+16n 字节的目录，零解码成本 —— favicon 首屏要探 948 次。）
pub(super) fn favicon_max_dimension(bytes: &[u8]) -> Option<u32> {
    // ICO：Reserved(2)=0 + Type(2)=1 + Count(2)，随后每帧 16 字节目录项，
    // 其中首字节是宽、次字节是高，**0 表示 256**。
    if bytes.len() >= 6 && bytes[0] == 0 && bytes[1] == 0 && bytes[2] == 1 && bytes[3] == 0 {
let count = u16::from_le_bytes([bytes[4], bytes[5]]) as usize;
    let mut best: u32 = 0;
    for i in 0..count {
        let off = 6 + i * 16;
        if off + 2 > bytes.len() {
            break;
        }
        // ICO 规范：目录项宽/高字节为 0 表示 **256**。
        // ⚠️ 但实测存在**违规**文件：腾讯云 favicon.ico 的目录项是 `32×0`，
        //   而实际图像只有 32×32（927 字节 PNG 帧）——
        //   若老实把 0 当 256，就会误判「这张图有 256px，够大，直接返回」，
        //   于是放大逻辑被跳过，图标继续以 32px 渲染 → 用户看到的糊。
        //   防御：只有一个维度为 0 时，要求另一维度 ≥64 才认作 256；
        //   否则视为异常 0 字节，取那个非 0 的真实值。
        let wb = bytes[off];
        let hb = bytes[off + 1];
        let w = if wb == 0 && hb >= 64 { 256u32 } else { wb as u32 };
        let h = if hb == 0 && wb >= 64 { 256u32 } else { hb as u32 };
        best = best.max(w.max(h));
    }
        if best > 0 {
            return Some(best);
        }
        return None;
    }
    // 其他格式（PNG/JPEG/GIF/SVG）走 crate 读 header，成本极低不解码像素
    image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .into_dimensions()
        .ok()
        .map(|(w, h)| w.max(h))
}



/// ★ 2026-10-07：把**过大 / 过大体积**的位图 favicon 压到 128px + 低体积。
///
/// 为什么要压：favicon 在页面上只显示 44~80px，实测 bilibili 给的是
/// 512×512 / **40KB** PNG —— 20 倍于显示所需。920 个图标全量走这条路径时
/// 光图标就是几十 MB 首屏流量（实测 `/index/all` 才 265KB）。
/// 缩到 128 保留 1.6 倍高分屏余量，肉眼无差别。
///
/// ⚠️ **不能只看尺寸**（2026-10-07 实测踩坑）：freeconvert.com 的 favicon.ico
/// 目录项写的是 128×128（dim=128），按「dim>128 才降采样」的旧逻辑直接放行，
/// 结果 67KB 原样返回 —— 因为 128×128 的 32bpp 未压缩位图本身就是
/// `128×128×4 = 65536` 字节，**尺寸达标 ≠ 体积达标**。
/// 所以触发条件改成「尺寸超标 **或** 体积超标」两个维度任一满足。
///
/// 返回 None 表示「不需要处理」（SVG / 已在 128 以内且够小 / 解码失败）。
pub(super) fn shrink_oversized_favicon(bytes: &[u8], dim: u32) -> Option<Vec<u8>> {
    const TARGET: u32 = 128;
    // 体积阈值：128×128 真彩 PNG 正常在 5~20KB；超过 24KB 说明
    // 要么位图未压缩（ICO 的 32bpp 天然无压缩），要么是超大尺寸。
    const HEAVY_BYTES: usize = 24 * 1024;
    let too_big_dim = dim > TARGET;
    let too_heavy = bytes.len() > HEAVY_BYTES;
    if !too_big_dim && !too_heavy {
        return None;
    }
    // SVG 是矢量：浏览器自己缩放无损，转成位图反而丢质量
    if bytes.len() >= 5 && (&bytes[..5] == b"<?xml" || &bytes[..5] == b"<svg ") {
        return None;
    }
    let src = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .decode()
        .ok()?;
    let src_max = src.width().max(src.height());
    let resized = if src_max > TARGET {
        let scale = TARGET as f32 / src_max as f32;
        let nw = ((src.width() as f32 * scale).round() as u32).max(1);
        let nh = ((src.height() as f32 * scale).round() as u32).max(1);
        src.resize_exact(nw, nh, image::imageops::FilterType::Lanczos3)
    } else {
        src
    };
    let mut out = std::io::Cursor::new(Vec::new());
    resized
        .write_to(&mut out, image::ImageFormat::Png)
        .ok()?;
    let v = out.into_inner();
    // 压完反而更大（如原本是高压缩率的小PNG）就放弃，别做负优化
    if v.len() >= bytes.len() {
        return None;
    }
    Some(v)
}



/// ★ 2026-10-07：把过小的位图 favicon **服务端放大**后重新编码为 PNG。
///
/// 为什么需要：很多站点只提供 16×16 的小 favicon（不是 ICO 多尺寸容器，
/// 就是单张 png）。前端图标显示 44~80px，任何缩放插值都会让细笔画发虚——
/// 这正是用户截图里「白底黑字看着糊，黑底白字还好」的原因：
/// 白底图的主体是**细黑线条**，放大后边缘发灰糊成一团；
/// 黑底图主体是**大面积色块**，放大后轮廓依旧干净。
///
/// 注意这只是**缓解**，不是根治（16px 的细节本来就不存在）。
/// 根治方向是上游给大图（已优先 apple-touch-icon ≥180），这里兜住没有大图的站点。
///
/// 尺寸上限 128：显示最大 80px，128 留 2 倍余量给高分屏，再大只是浪费带宽。
pub(super) fn upscale_small_favicon(bytes: &[u8], dim: u32) -> Option<Vec<u8>> {
    const TARGET: u32 = 128;
    if dim >= 64 || dim == 0 {
        return None;
    }
    // SVG 不放大：它本身就是矢量，浏览器缩放无损（且 image crate 也不解 SVG）
    if bytes.len() >= 5 && (&bytes[..5] == b"<?xml" || &bytes[..5] == b"<svg ") {
        return None;
    }
    // ⚠️ 必须把**整个 ICO 文件**交给 image crate，不能自己抽帧。
    //   ico_largest_frame() 抽出来的是「裸 DIB」（以 BITMAPINFOHEADER 的
    //   40,0,0,0 开头，没有 `BM` 文件头、也不是 PNG），而
    //   `with_guessed_format()` 是**魔数嗅探**——认 `BM` 认 PNG 认 [0,0,1,0]，
    //   唯独认不了裸 DIB，于是 `.decode()` 静默返回 Err，
    //   结果就是「放大逻辑白写，小图原样返回」（实测 worldvectorlogo.com
    //   的 48×48 单帧 ICO 走这条路径，9662B 原样吐出，图标在 44px 格里发糊）。
    //
    //   crate 自带的 IcoDecoder 已经做得比手写抽帧更好：
    //     · best_entry() 按 (bpp, 面积) 选**最大帧**（不是第一帧）
    //     · is_png() 嗅探每帧是 PNG 还是 BMP
    //     · BmpDecoder::new_with_ico_format() 会置 no_file_header +
    //       add_alpha_channel，正确处理「高度翻倍含 AND mask」并**保留 alpha**
    let src = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .decode()
        .ok()?;
    let scale = TARGET as f32 / src.width().max(src.height()) as f32;
    if !(scale > 1.0) {
        return None;
    }
    let nw = ((src.width() as f32 * scale).round() as u32).max(1);
    let nh = ((src.height() as f32 * scale).round() as u32).max(1);
    let resized = src.resize_exact(nw, nh, image::imageops::FilterType::Lanczos3);
    let mut out = std::io::Cursor::new(Vec::new());
    resized
        .write_to(&mut out, image::ImageFormat::Png)
        .ok()?;
    Some(out.into_inner())
}



// ---- favicon 辅助 ----

pub(super) static LINK_TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<link\b[^>]*>").unwrap());


pub(super) static LINK_REL_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"rel\s*=\s*["']([^"']*)["']"#).unwrap());


pub(super) static LINK_HREF_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"href\s*=\s*["']([^"']*)["']"#).unwrap());


pub(super) static LINK_SIZES_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"sizes\s*=\s*["']([^"']*)["']"#).unwrap());



/// 判断一张位图是不是「聚合服务现场画出来的灰底首字母占位图」。
///
/// ★ 2026-11-11：背景见 `third_party_favicon` 里的调用点。
///   实测抓了 icon.horse 对**不存在域名**的返回，样本高度一致：
///     · 256×256，满铺不透明
///     · 背景 **RGB(224,224,224)** 浅灰
///     · 中间一个大写灰字母，全图零彩色
///   而真正的 logo（Unsplash 相机、MoMA 黑字、CodePen 立方体）即使黑白，
///   底色通常是**纯白 (248,248,248)** 或透明 —— 两者色值差得很开，
///   所以靠「背景色是否落在 208~236 的浅灰带」就能干净地切开。
///
/// 为什么要拒：这种图和「图标没加载出来」长得一模一样（用户原话
/// 「有些图标没有正确获取」），而前端自带的彩色字母头像反而更好看。
pub(super) fn looks_like_letter_placeholder(bytes: &[u8]) -> bool {
    // SVG 是矢量，聚合服务不会用它做占位，直接放行
    if detect_favicon_content_type(bytes) == Some("image/svg+xml") {
        return false;
    }
    let Ok(img) = image::load_from_memory(bytes) else {
        return false;
    };
    // 占位图必定是正方的 256 级大图；横幅 / 小图直接放行
    if img.width() < 100 || img.height() < 100 || img.width().abs_diff(img.height()) > 4 {
        return false;
    }
    let small = img
        .resize_exact(32, 32, image::imageops::FilterType::Triangle)
        .to_rgba8();
    let mut px: Vec<(u8, u8, u8)> = Vec::with_capacity(1024);
    for p in small.pixels() {
        let [r, g, b, a] = p.0;
        if a >= 40 {
            px.push((r, g, b));
        }
    }
    // 全透明 = 没有任何信息，等同占位
    if px.is_empty() {
        return true;
    }
    // 满铺不透明才算（占位图没有透明边）
    if px.len() < 900 {
        return false;
    }
    // 出现最多的量化色 = 背景
    let mut hist: std::collections::HashMap<(u8, u8, u8), u32> = std::collections::HashMap::new();
    for (r, g, b) in &px {
        *hist.entry((r / 8, g / 8, b / 8)).or_insert(0) += 1;
    }
    let best = match hist.iter().max_by_key(|kv| *kv.1) {
        Some(kv) => kv,
        None => return false,
    };
    let (qr, qg, qb) = *best.0;
    let cnt = *best.1;
    let (br, bg, bb) = (qr * 8, qg * 8, qb * 8);
    let near_gray = br.max(bg).max(bb) - br.min(bg).min(bb) < 14;
    let in_placeholder_band = (208..=236).contains(&br)
        && (208..=236).contains(&bg)
        && (208..=236).contains(&bb);
    let bg_ratio = cnt as f32 / px.len() as f32;
    let colorful = px
        .iter()
        .filter(|t: &&(u8, u8, u8)| {
            let v = **t;
            v.0.max(v.1).max(v.2) - v.0.min(v.1).min(v.2) > 18
        })
        .count() as f32
        / px.len() as f32;
    near_gray && in_placeholder_band && bg_ratio > 0.45 && colorful < 0.04
}



/// 根据图标字节魔数判断 MIME，并**严格拒绝非图片内容**。
///
/// ★ 2026-11-11（用户反馈「有些图标没有正确获取」的根因之一）：
///   旧版 `else` 分支**默认返回 "image/x-icon"** —— 任何字节流都会被当成图标。
///   实测踩到：不少站点把 404 页 / SPA 首页 / 反爬提示页用 **HTTP 200**
///   返回在 `/favicon.ico` 上（抓回来是 `<!DOCTYPE html>`、`<html>`、甚至
///   `PNG_PLACEHOLDER` 这种文本），旧逻辑原样转发给浏览器 →
///   · 浏览器解码失败 → `onError`
///   · 前端兜底镜像 DuckDuckGo 国内被墙（挂 10s）/ iowen 已下线（404）
///   · 最后才退化成字母头像
///   用户看到的就是「这个站图标一直不出来 / 出来是个灰块」。
///   现在认不出来就返回 `None`，让它换下一个候选，而不是把垃圾当图发出去。
pub(super) fn detect_favicon_content_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        return Some("image/png");
    }
    if bytes.len() >= 3 && &bytes[..3] == b"\xFF\xD8\xFF" {
        return Some("image/jpeg");
    }
    if bytes.len() >= 4 && &bytes[..4] == b"GIF8" {
        return Some("image/gif");
    }
    // WEBP：RIFF....WEBP（旧版漏了，导致 webp 图标被判成 x-icon）
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    // ICO / CUR
    if bytes.len() >= 4 && &bytes[..4] == b"\x00\x00\x01\x00" {
        return Some("image/x-icon");
    }
    // 文本型（SVG）：先剥 BOM / 前导空白再判，并确认确实含 `<svg`
    //   实测有站点返回 `\n<!DOCTYPE svg …`、带 BOM 的 `<?xml …`，旧版都漏判。
    let head_len = bytes.len().min(2048);
    let head = String::from_utf8_lossy(&bytes[..head_len]);
    let trimmed = head.trim_start_matches('\u{feff}').trim_start();
    if trimmed.starts_with("<?xml") || trimmed.starts_with("<svg") {
        // `<?xml` 也可能是 RSS / XHTML，必须确认存在 <svg 根元素
        if head.to_ascii_lowercase().contains("<svg") {
            return Some("image/svg+xml");
        }
        return None;
    }
    // 其余位图（BMP / AVIF / TIFF…）交给 image crate 嗅探：
    // 能读出尺寸才算数 —— 这同时是 HTML / JSON / 纯文本的最后一道拦截。
    if image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok())
        .is_some()
    {
        return Some("image/x-icon");
    }
    None
}



/// 把 <link> 里的相对/绝对/协议相对 href 归一成绝对 URL
pub(super) fn resolve_favicon_href(origin: &str, href: &str) -> Option<String> {
    let h = href.trim();
    if h.is_empty() || h.starts_with("data:") {
        return None;
    }
    if h.starts_with("http://") || h.starts_with("https://") {
        return Some(h.to_string());
    }
    if h.starts_with("//") {
        return Some(format!("https:{}", h));
    }
    let base = origin.trim_end_matches('/');
    if h.starts_with('/') {
        Some(format!("{}{}", base, h))
    } else {
        Some(format!("{}/{}", base, h))
    }
}



/// 收集候选 favicon URL：先抓根 HTML 解析 <link rel=icon> 声明，再补标准兜底路径
///
/// ★ 2026-10-06 九轮整改：**按分辨率排序**，且把 `apple-touch-icon` 提到最前。
/// 用户反馈「一些获取的图标不清晰」。HTML 里通常这样写：
///   `<link rel="icon" sizes="16x16" href="/favicon-16.png">`
///   `<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">`
/// 旧版按文档顺序取第一个成功的 → 永远拿到 16×16 那张，放大到 80px 显示必然糊。
/// 现在按 sizes 数值**降序**排列，180×180 / 512×512 优先，16×16 垫底。
pub(super) async fn collect_favicon_candidates(client: &reqwest::Client, origin: &str) -> Vec<String> {
    // (url, 解析出的 sizes 最大边, 优先级权重)
    // 权重：apple-touch-icon 3 / icon sizes 已知 2 / 未知 1 / 标准兜底 0
    let mut scored: Vec<(String, u32, u8)> = Vec::new();

    // 1) 抓根 HTML（只取前 64KB，favicon <link> 都在 head），解析 icon 声明
    if let Ok(resp) = client.get(format!("{}/", origin)).send().await {
        if let Ok(bytes) = resp.bytes().await {
            let head = String::from_utf8_lossy(&bytes[..bytes.len().min(65536)]);
            for cap in LINK_TAG_RE.captures_iter(&head) {
                let tag = &cap[0];
                let rel = LINK_REL_RE
                    .captures(tag)
                    .and_then(|c| c.get(1))
                    .map(|m| m.as_str().to_ascii_lowercase())
                    .unwrap_or_default();
                if !rel.contains("icon") {
                    continue;
                }
                let href_cap = LINK_HREF_RE.captures(tag);
                let Some(href) = href_cap.and_then(|c| c.get(1)).map(|m| m.as_str()) else {
                    continue;
                };
                let Some(abs) = resolve_favicon_href(origin, href) else { continue };
                // 解析 sizes="180x180" 里的数字；apple-touch-icon 默认按 180 处理
                let mut size = 0u32;
                if let Some(sizes) = LINK_SIZES_RE.captures(tag).and_then(|c| c.get(1)).map(|m| m.as_str()) {
                    // 取所有 NxN 里最大的一个（多 size 声明时）
                    for part in sizes.split_whitespace() {
                        let n: u32 = part
                            .split(['x', 'X'])
                            .next()
                            .and_then(|v| v.trim().parse().ok())
                            .unwrap_or(0);
                        if n > size {
                            size = n;
                        }
                    }
                }
                let weight = if rel.contains("apple-touch") {
                    if size == 0 {
                        180
                    } else {
                        size
                    }
                } else {
                    size
                };
                let prio = if rel.contains("apple-touch") {
                    3
                } else if size > 0 {
                    2
                } else {
                    1
                };
                scored.push((abs, weight, prio));
            }
        }
    }
    // 2) 标准兜底（权重 0，永远排在 HTML 声明之后）
    for f in ["/apple-touch-icon.png", "/favicon.ico", "/favicon.png", "/favicon.svg"] {
        scored.push((format!("{}{}", origin.trim_end_matches('/'), f), 0, 0));
    }

    // 权重降序 + 优先级降序；同权重保持文档顺序（稳定排序）
    let mut order: Vec<usize> = (0..scored.len()).collect();
    order.sort_by(|a, b| scored[*b].1.cmp(&scored[*a].1).then(scored[*b].2.cmp(&scored[*a].2)));

    // 去重保序
    let mut seen = std::collections::HashSet::new();
    order
        .into_iter()
        .map(|i| scored[i].0.clone())
        .filter(|u| seen.insert(u.clone()))
        .collect()
}



/// 图片 → WebP 统一转换端点（2026-12-12）。
///
/// 请求体：原始图片字节（PNG/JPEG/GIF/WebP/BMP…），POST。
/// 查询参数：`max_side`（最长边上限，默认 1920）、`q`（质量 0-100，默认 82）。
/// 响应：`image/webp`；动图输入产出**动画 WebP**，静态输入产出静态 WebP。
/// 附加头 `X-Webp-Animated: 1` 标明是否为动图，便于前端记录。
///
/// 浏览器 canvas 编不了动画 WebP，故壁纸上传的 GIF/动画 WebP 走这里。
pub(super) async fn handle_to_webp(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
    body: Body,
) -> impl IntoResponse {
    const MAX_INPUT: usize = 24 * 1024 * 1024; // 24MB 上限，防滥用
    let bytes = match axum::body::to_bytes(body, MAX_INPUT).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::PAYLOAD_TOO_LARGE, "图片过大").into_response(),
    };
    if bytes.is_empty() {
        return (StatusCode::BAD_REQUEST, "空请求体").into_response();
    }
    let max_side = params.get("max_side").and_then(|v| v.parse::<u32>().ok()).unwrap_or(1920);
    let quality = params.get("q")
        .and_then(|v| v.parse::<f32>().ok())
        .unwrap_or(82.0)
        .clamp(10.0, 100.0);

    match crate::image_webp::to_webp(&bytes, max_side, quality) {
        Some(conv) => {
            let animated = if conv.animated { "1" } else { "0" };
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "image/webp")
                .header("X-Webp-Animated", animated)
                .body(Body::from(conv.bytes))
                .unwrap()
        }
        None => (StatusCode::UNPROCESSABLE_ENTITY, "无法识别的图片").into_response(),
    }
}



pub(super) async fn handle_proxy_image(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    if let Some(url_raw) = params.get("url") {
        // ★ 2026-10-16 站内落盘路径（随机壁纸源的原图，见 store_feed_image）：
        //   本地已有字节，直接出图，**零网络**。必须在 SSRF 检查之前 ——
        //   它不是外部 URL，只是本站缓存里的一个文件。
        if url_raw.starts_with("/api/feed-image") {
            return match read_stored_feed_image(url_raw) {
                Some(b) => cached_image_response(b),
                None => StatusCode::NOT_FOUND.into_response(),
            };
        }
        // ★ 去掉累积池给「不跳转型源」加的去重后缀（见 origin_fetch_url）。
        let url: &str = origin_fetch_url(url_raw);
        // SSRF 防护：仅允许 http/https 且目标非内网
        if !crate::ssrf::allow_proxy_url(url).await {
            return (StatusCode::BAD_REQUEST, "不支持或不安全的 URL").into_response();
        }

        // ★ 2026-10-06 落盘缓存。
        //   「设为壁纸」时前端会请求原图（1.3MB+）。若无缓存，每次换壁纸都要
        //   回源 pixiv 实测 2~4s —— 用户反馈过「壁纸获取好慢」。
        //   缓存后首次仍需回源，之后 0.05s 内出图。
        let key = cache_key(url, 0);
        let path = format!("data/cache/thumbs/{key}.bin");
        if let Ok(bytes) = std::fs::read(&path) {
            if !bytes.is_empty() {
                return cached_image_response(bytes);
            }
        }

        // 改用 ipv4_client：动画漫壁纸时这个接口回源 i.pixiv.re，
        // 同样是「DNS 只返 AAAA + 服务器无 IPv6 路由」→ 超时被耗尽。
        let client = ipv4_client(25).unwrap_or_default();
        match client.get(url).send().await {
            Ok(resp) => {
                let status = resp.status();
                let content_type = resp.headers()
                    .get(header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("image/jpeg")
                    .to_string();
                match resp.bytes().await {
                    Ok(bytes) => {
                        // 限制响应体积，防止内存耗尽（10MB）
                        if bytes.len() > 10 * 1024 * 1024 {
                            return StatusCode::PAYLOAD_TOO_LARGE.into_response();
                        }
                        // 只缓存图片（有些站点 favicon 链路会返回 HTML 错误页）
                        if content_type.starts_with("image/") && !bytes.is_empty() {
                            let _ = std::fs::create_dir_all("data/cache/thumbs");
                            let _ = std::fs::write(&path, &bytes);
                        }
                        Response::builder()
                            .status(status.as_u16())
                            .header(header::CONTENT_TYPE, content_type)
                            .header(header::CACHE_CONTROL, "public, max-age=86400")
                            .body(Body::from(bytes))
                            .unwrap()
                    }
                    Err(_) => StatusCode::BAD_GATEWAY.into_response(),
                }
            }
            Err(_) => StatusCode::BAD_GATEWAY.into_response(),
        }
    } else {
        StatusCode::BAD_REQUEST.into_response()
    }
}



/// 图片落盘缓存的文件名：`URL 哈希_宽度`。
/// 宽度 0 = 原图。URL 里的 `?&=` 会被哈希掉，不会变成非法文件名。
pub(super) fn cache_key(url: &str, width: u32) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    url.hash(&mut h);
    format!("{:016x}_{}", h.finish(), width)
}



/// 原始图片字节 → 缩放 + JPEG 重编码（CPU 密集，调用方需放 `spawn_blocking`）。
/// ★ 抽成公共函数：`/api/wallpaper-thumb` 与后台预生成必须**完全一致**，
///   否则两处缓存内容不同（宽度/质量不一致会在页面上看出色差）。
pub(super) fn encode_jpeg_thumb(orig: &[u8], width: u32) -> Option<Vec<u8>> {
    use image::imageops::FilterType;
    let img = image::load_from_memory(orig).ok()?;
    // 已是小图就别放大（`resize` 取 min）
    let thumb = img.resize(width, u32::MAX, FilterType::Lanczos3);
    let mut buf = std::io::Cursor::new(Vec::new());
    // 显式 quality=72（`write_to(Jpeg)` 默认 75，与早期注释的 80 都不一致）
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 72);
    enc.encode_image(&thumb).ok()?;
    Some(buf.into_inner())
}



/// 统一的出站 HTTP client 构建器：预置**逐跳复检**的重定向策略。
///
/// 所有会访问外部 URL 的 client 都应经此构建（而非直接 `reqwest::Client::builder()`），
/// 否则 reqwest 默认会跟随后端返回的任意 `Location`（含内网/云元数据地址），
/// 绕过 `allow_proxy_url` 只校验首跳的防护。
pub(super) fn outbound_client() -> reqwest::ClientBuilder {
    reqwest::Client::builder().redirect(crate::ssrf::redirect_policy(5))
}



/// favicon 探测专用 client（进程级复用）。
/// 原实现每次未命中请求都新建 2 个 reqwest::Client（TLS 配置 + 空连接池），
/// 首屏几百个图标请求时既浪费 CPU 又无法复用连接。参数与原逐次构建完全一致。
pub(super) static FAVICON_CLIENT: Lazy<reqwest::Client> = Lazy::new(|| {
    outbound_client()
        .timeout(std::time::Duration::from_secs(4))
        .connect_timeout(std::time::Duration::from_secs(3))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0 Safari/537.36")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
});



pub(super) static FAVICON_FALLBACK_CLIENT: Lazy<reqwest::Client> = Lazy::new(|| {
    outbound_client()
        .timeout(std::time::Duration::from_millis(5000))
        .connect_timeout(std::time::Duration::from_millis(2500))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0 Safari/537.36")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
});



/// ★ 2026-10-06构造**钉IPv4** 的 reqwest client。
///
/// 服务器没有 IPv6 路由，但 DNS 对 Cloudflare 域名（`api.lolicon.app` / `i.pixiv.re`）
/// 只返回 AAAA —— `getent hosts i.pixiv.re` 只给 `2606:4700:...`。
/// reqwest 按系统顺序先试 IPv6，会在**整个 timeout 期间**耗尽（不是快速失败），
/// 表现为「curl 直连 1.9s 成功，但我们的代理 20s 后返回 too large」。
/// curl 有 happy-eyeballs 回退，reqwest 没有，所以必须显式钉。
///
/// `resolve_to_addrs` = 「连这个 IP，但按这个域名做 TLS SNI + Host」，
/// Cloudflare 的证书校验不受影响。⚠️ 不要手动 `.header("Host", ...)`（会冲突）。
pub(super) fn ipv4_client(timeout_secs: u64) -> reqwest::Result<reqwest::Client> {
    // Cloudflare 段的 IPv4（实测 `getent ahostsv4` 命中这两段）。
    // 写死是为了绕开 AAAA 优先；DNS 变更时需同步更新。
    // ⚠️ 不能写成 `const [&SocketAddr; N]` —— `SocketAddr::from` 还不是 const fn（E0658）。
    let cf: Vec<std::net::SocketAddr> = [
        [172u8, 67, 212, 54],
        [104, 21, 53, 108],
        [172, 67, 135, 150],
        [104, 21, 26, 66],
    ]
    .iter()
    .map(|ip| std::net::SocketAddr::from((*ip, 443)))
    .collect();
    // ★ 2026-10-09 第二源 safebooru 同样是 Cloudflare 域名：
    //   `getent ahostsv4 safebooru.org` → 172.67.159.164 / 104.21.34.109，
    //   而 AAAA 同样存在（`getent ahostsv6` 有），服务器无 IPv6 路由
    //   （`curl -6` 0.002s 即 000 失败）。不钉的话 reqwest 先试 IPv6，
    //   会把整个 timeout 耗尽 → safebooru 抓取永远返回空。
    let cf_safe: Vec<std::net::SocketAddr> = [[172u8, 67, 159, 164], [104, 21, 34, 109]]
        .iter()
        .map(|ip| std::net::SocketAddr::from((*ip, 443)))
        .collect();
    // ★ img.xjh.me 也是 Cloudflare（`getent ahostsv4` → 104.21.8.172 / 172.67.157.186，
    //   AAAA 2606:4700:3030:: 存在但服务器无 IPv6 路由）→ 必须钉，否则耗时尽 timeout。
    let cf_xjh: Vec<std::net::SocketAddr> = [[104u8, 21, 8, 172], [172, 67, 157, 186]]
        .iter()
        .map(|ip| std::net::SocketAddr::from((*ip, 443)))
        .collect();
    outbound_client()
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .resolve_to_addrs("api.lolicon.app", &cf)
        .resolve_to_addrs("i.pixiv.re", &cf)
        .resolve_to_addrs("safebooru.org", &cf_safe)
        .resolve_to_addrs("img.xjh.me", &cf_xjh)
        // ⚠️ `img.paulzzh.com` **故意不在这里 resolve**：
        //   它不是 Cloudflare 域名，DNS 直接给源站 `103.233.250.200`（实测 getent ahostsv4）。
        //   曾按 Cloudflare 惯例钉到 `cf` 那几个 IP → TLS 握手失败 → 抓取函数永远返回空
        //   （池子零产出，诊断文件显示 send 全部失败）。
        //   教训：**新增源前先 `getent ahostsv4 <域名>` 看真实 IP，
        //   只有解析结果是 Cloudflare 段（172.67.x / 104.21.x）才需要钉。**
        .build()
}

