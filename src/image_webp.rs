//! 统一的「图片 → WebP」转换（2026-12-12）
//!
//! 背景：浏览器 canvas 只能编码**静态** WebP（`toDataURL('image/webp')` 只取第一帧），
//! 动画 WebP / GIF 一旦走 canvas 就会丢动画。后端已有 `zenwebp`（含 mux 动画编码）
//! 与 `image`/`gif` 解码，所以统一在后端转换：
//!   - 静态位图（PNG/JPEG/BMP/静态 WebP…）→ 静态 WebP
//!   - 动图（GIF / 动画 WebP / APNG）→ **动画 WebP**（逐帧保留 + 时间戳）
//!
//! 前端壁纸上传、favicon 代理都复用这里的函数，保证「自动转 WebP + 动图不丢」。

/// 转换结果：WebP 字节 + 是否动画（供调用方决定缓存/返回策略）。
#[derive(Debug, Clone)]
pub struct WebpConverted {
    pub bytes: Vec<u8>,
    pub animated: bool,
}

/// 探测字节是否为「动图」（GIF / 动画 WebP / APNG）。
/// 只解容器头，不解压像素，足够廉价。
pub fn is_animated_image(bytes: &[u8]) -> bool {
    // GIF：87a/89a，GIF 本身就是动画容器（即使只有一帧，也按动图走以保留语义）。
    //   只需 4 字节，放在最短长度检查之前。
    if bytes.len() >= 4 && &bytes[..4] == b"GIF8" {
        return true;
    }
    if bytes.len() < 12 {
        return false;
    }
    // WebP：RIFF....WEBP，扩展块 VP8X 的第 10 字节 bit1(0x02) = ANIMATION
    if &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        if bytes.len() >= 20 && &bytes[12..16] == b"VP8X" {
            // VP8X chunk: fourcc(4) + size(4, LE) + flags(1) ...
            // flags 在偏移 20
            return bytes[20] & 0x02 != 0;
        }
        return false;
    }
    // APNG：PNG 签名 + 存在 acTL chunk
    if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        // PNG chunk: length(4) + type(4)。逐个扫到 IDAT 之前的 acTL。
        let mut off = 8usize;
        while off + 8 <= bytes.len() {
            let len = u32::from_be_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]]) as usize;
            let ty = &bytes[off + 4..off + 8];
            if ty == b"acTL" {
                return true;
            }
            if ty == b"IDAT" || ty == b"IEND" {
                break;
            }
            off = off.saturating_add(12 + len);
        }
    }
    false
}

/// 判断能否被 image crate 解码（用于决定「是否值得转」）。
fn decodable(bytes: &[u8]) -> bool {
    image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok())
        .is_some()
}

/// 把任意图片字节转成 WebP。
///
/// - `max_side`：最长边上限（0 = 不缩放）。favicon 传 0，壁纸传 1920。
/// - `quality`：lossy 质量（0-100）。
///
/// 失败返回 `None`（调用方据此保留原字节，不破坏用户数据）。
pub fn to_webp(bytes: &[u8], max_side: u32, quality: f32) -> Option<WebpConverted> {
    if bytes.is_empty() || !decodable(bytes) {
        return None;
    }

    if is_animated_image(bytes) {
        return encode_animated(bytes, max_side, quality);
    }
    encode_static(bytes, max_side, quality)
}

/// 静态图：解码 → 可选缩放 → zenwebp lossy 编码。
fn encode_static(bytes: &[u8], max_side: u32, quality: f32) -> Option<WebpConverted> {
    let img = image::load_from_memory(bytes).ok()?;
    let (mut w, mut h) = (img.width(), img.height());
    let img = if max_side > 0 && w.max(h) > max_side {
        let scale = max_side as f32 / w.max(h) as f32;
        w = (w as f32 * scale).round().max(1.0) as u32;
        h = (h as f32 * scale).round().max(1.0) as u32;
        img.resize(w, h, image::imageops::FilterType::Lanczos3)
    } else {
        img
    };
    let rgba = img.to_rgba8();
    let config = zenwebp::LossyConfig::new()
        .with_quality(quality)
        .with_method(4);
    let out = zenwebp::EncodeRequest::lossy(&config, rgba.as_raw(), zenwebp::PixelLayout::Rgba8, w, h)
        .encode()
        .ok()?;
    Some(WebpConverted { bytes: out, animated: false })
}

/// 动图：逐帧解码为 RGBA（image crate 已处理 dispose/blend/透明），按时间戳编码。
///
/// `DynamicImage` 没有 `into_frames()`，必须按魔数分派到具体 decoder
/// （GifDecoder / WebPDecoder / PngDecoder::apng），它们实现了 `AnimationDecoder`。
fn encode_animated(bytes: &[u8], max_side: u32, quality: f32) -> Option<WebpConverted> {
    use image::AnimationDecoder;

    // 先把各格式的帧迭代器统一成 Vec（提前解码，方便拿画布尺寸）。
    let frames: Vec<image::Frame> = if bytes.len() >= 4 && &bytes[..4] == b"GIF8" {
        let dec = image::codecs::gif::GifDecoder::new(std::io::Cursor::new(bytes)).ok()?;
        dec.into_frames().collect::<Result<Vec<_>, _>>().ok()?
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let dec = image::codecs::webp::WebPDecoder::new(std::io::Cursor::new(bytes)).ok()?;
        if !dec.has_animation() {
            // 静态 WebP 走了 is_animated_image=false 分支，这里理论到不了；保底静态转换
            return encode_static(bytes, max_side, quality);
        }
        dec.into_frames().collect::<Result<Vec<_>, _>>().ok()?
    } else if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        let dec = image::codecs::png::PngDecoder::new(std::io::Cursor::new(bytes)).ok()?;
        if !dec.is_apng().ok()? {
            return encode_static(bytes, max_side, quality);
        }
        dec.apng().ok()?.into_frames().collect::<Result<Vec<_>, _>>().ok()?
    } else {
        return encode_static(bytes, max_side, quality);
    };

    if frames.is_empty() {
        return None;
    }
    // 画布尺寸取第一帧（image 的 Frames 输出的是合成后整幅画布）
    let (cw, ch) = (frames[0].buffer().width(), frames[0].buffer().height());
    if cw == 0 || ch == 0 || cw > 16384 || ch > 16384 {
        return None;
    }
    let (tw, th) = if max_side > 0 && cw.max(ch) > max_side {
        let scale = max_side as f32 / cw.max(ch) as f32;
        ((cw as f32 * scale).round().max(1.0) as u32,
         (ch as f32 * scale).round().max(1.0) as u32)
    } else {
        (cw, ch)
    };

    let cfg = zenwebp::mux::AnimationConfig::default();
    let mut enc = zenwebp::mux::AnimationEncoder::new(tw, th, cfg).ok()?;
    let ecfg = zenwebp::EncoderConfig::new_lossy().with_quality(quality).with_method(4);

    let mut ts: u32 = 0;
    let mut last_dur: u32 = 100;
    for frame in frames.into_iter().take(600) {
        // 极端保护：最多 600 帧，避免超大动图拖垮服务
        let (num, den) = frame.delay().numer_denom_ms();
        let dur_ms = if den == 0 { 100 } else { (num / den).clamp(10, 10000) };
        last_dur = dur_ms;
        let buf = frame.into_buffer();
        let resized = if (buf.width(), buf.height()) != (tw, th) {
            image::imageops::resize(&buf, tw, th, image::imageops::FilterType::Lanczos3)
        } else {
            buf
        };
        enc.add_frame(resized.as_raw(), zenwebp::PixelLayout::Rgba8, ts, &ecfg).ok()?;
        ts = ts.saturating_add(dur_ms);
    }
    let out = enc.finalize(last_dur).ok()?;
    Some(WebpConverted { bytes: out, animated: true })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detect_gif_animated() {
        let gif = b"GIF89a\x01\x00\x01\x00";
        assert!(is_animated_image(gif));
    }

    #[test]
    fn detect_static_png_not_animated() {
        let png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
        assert!(!is_animated_image(png));
    }

    /// 真实样本验证（用项目根的 _tmp_test_*.{gif,png,webp}，由 Python/Pillow 生成）。
    /// 只在这些文件存在时跑，避免污染正常测试。
    #[test]
    fn convert_real_samples() {
        for (path, expect_animated) in [
            ("_tmp_test_anim.gif", true),
            ("_tmp_test_static.png", false),
            ("_tmp_test_anim.webp", true),
        ] {
            let p = std::path::Path::new(path);
            if !p.exists() {
                eprintln!("skip {path}: not found");
                continue;
            }
            let bytes = std::fs::read(p).unwrap();
            let conv = to_webp(&bytes, 0, 82.0).unwrap_or_else(|| panic!("convert failed: {path}"));
            assert_eq!(conv.animated, expect_animated, "animated flag mismatch: {path}");
            assert!(conv.bytes.len() >= 12, "too small: {path}");
            assert_eq!(&conv.bytes[..4], b"RIFF", "not RIFF: {path}");
            assert_eq!(&conv.bytes[8..12], b"WEBP", "not WEBP: {path}");
            // 落盘供外部 Pillow 验证帧数
            let out = format!("{path}.out.webp");
            std::fs::write(&out, &conv.bytes).unwrap();
            eprintln!("{path}: {} -> {} bytes, animated={}", bytes.len(), conv.bytes.len(), conv.animated);
        }
    }
}
