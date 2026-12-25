use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// IPv4 层面是否为不可信地址（回环、私网、链路本地、未指定、文档、组播、广播）。
fn is_reserved_v4(ip: Ipv4Addr) -> bool {
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_documentation()
        || ip.is_multicast()
        || ip.is_broadcast()
}

/// 6to4 地址（2002::/16）内嵌的 IPv4（第 16~48 位）。
fn six_to_four_v4(ip: &Ipv6Addr) -> Option<Ipv4Addr> {
    let seg = ip.segments();
    if seg[0] != 0x2002 {
        return None;
    }
    Some(Ipv4Addr::new(
        (seg[1] >> 8) as u8,
        (seg[1] & 0xff) as u8,
        (seg[2] >> 8) as u8,
        (seg[2] & 0xff) as u8,
    ))
}

/// 判断一个 IP 是否为不可信的内网/保留地址（SSRF 防护）。
/// 命中回环、私网、链路本地、未指定、文档、组播、广播地址均视为不可信。
fn is_private_or_reserved(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => is_reserved_v4(ip),
        IpAddr::V6(ip) => {
            // `::ffff:a.b.c.d`（IPv4-mapped）必须按内嵌的 IPv4 判定：
            // `Ipv6Addr::is_loopback()` 只认 `::1`，所以 `http://[::ffff:127.0.0.1]/`
            // 在只做 IPv6 规则检查时会被判为「公网」而放行 —— 是完整的 SSRF 绕过。
            if let Some(v4) = ip.to_ipv4_mapped() {
                return is_reserved_v4(v4);
            }
            // 6to4 同样把 IPv4 编进地址，按内嵌地址判定。
            if let Some(v4) = six_to_four_v4(&ip) {
                return is_reserved_v4(v4);
            }
            let seg = ip.segments();
            ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_multicast()
                || ip.is_unique_local() // fc00::/7
                || ip.is_unicast_link_local() // fe80::/10；is_link_local 不存在于 v6
                || (seg[0] == 0x2001 && seg[1] == 0x0db8) // 2001:db8::/32 文档地址
        }
    }
}

/// 从绝对 URL 中解析出 (scheme, host)。仅接受 http/https。
fn parse_scheme_host(url: &str) -> Option<(String, String)> {
    let scheme = if url.starts_with("https://") {
        "https"
    } else if url.starts_with("http://") {
        "http"
    } else {
        return None;
    };
    let after = &url[scheme.len() + 3..];
    let host_end = after.find(['/', '?', '#']).unwrap_or(after.len());
    let host = after[..host_end].trim();
    if host.is_empty() {
        return None;
    }
    Some((scheme.to_string(), host.to_string()))
}

/// 校验用户传入的代理 URL 是否安全：
/// 仅允许 http/https，且解析后的目标 IP 不得为内网/回环/链路本地/保留地址
/// （防止 SSRF 打内网或云元数据 169.254.169.254）。返回 true 表示允许。
pub async fn allow_proxy_url(url: &str) -> bool {
    let (_, host) = match parse_scheme_host(url) {
        Some(v) => v,
        None => return false,
    };

    // IP 字面量直接判定（去掉 IPv6 的方括号）
    let bare = host.trim_matches(|c| c == '[' || c == ']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        return !is_private_or_reserved(ip);
    }

    // 域名：解析所有记录，任一命中内网即拒绝
    match tokio::net::lookup_host((host.as_str(), 0)).await {
        Ok(addrs) => {
            for addr in addrs {
                if is_private_or_reserved(addr.ip()) {
                    return false;
                }
            }
            true
        }
        Err(_) => false,
    }
}

/// 明显指向本机/内网的主机名（不含点或常见保留后缀）。
fn is_internal_hostname(host: &str) -> bool {
    let h = host.trim_end_matches('.').to_ascii_lowercase();
    h.is_empty()
        || h == "localhost"
        || h.ends_with(".localhost")
        || h.ends_with(".local")
        || h.ends_with(".internal")
}

/// 同步判定一个重定向目标是否危险：非 http(s)、IP 字面量落在保留网段、
/// 或主机名是本机/内网名。
fn is_unsafe_redirect_target(url: &reqwest::Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return true;
    }
    let Some(host) = url.host_str() else {
        return true;
    };
    let bare = host.trim_matches(|c| c == '[' || c == ']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        return is_private_or_reserved(ip);
    }
    is_internal_hostname(host)
}

/// 供 reqwest 使用的安全重定向策略：限制跳数，且**每一跳都拒绝内网目标**。
///
/// reqwest 内置的 `Policy::limited(n)` 只数跳数、不看目标地址：攻击者只要拿一个
/// 公网 URL 返回 `302 Location: http://169.254.169.254/...`，服务端就会替他去读云
/// 元数据/内网接口，绕过 `allow_proxy_url` 只校验首跳的缺陷。
///
/// ⚠️ 回调是同步的，只能处理 IP 字面量与已知内网主机名；「重定向到一个 DNS 解析
/// 结果为内网的域名」需要异步解析，本策略覆盖不到，首跳仍由 `allow_proxy_url`
/// 异步全量校验兜住。
pub fn redirect_policy(max_hops: usize) -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= max_hops {
            return attempt.error("too many redirects");
        }
        if is_unsafe_redirect_target(attempt.url()) {
            // 不跟随：把 3xx 原样交回调用方，由其按「非成功」处理。
            return attempt.stop();
        }
        attempt.follow()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    fn blocked(s: &str) -> bool {
        is_private_or_reserved(IpAddr::from_str(s).unwrap())
    }

    #[test]
    fn blocks_ipv4_private_and_metadata() {
        for ip in [
            "127.0.0.1",
            "10.0.0.5",
            "192.168.1.1",
            "172.16.0.1",
            "169.254.169.254",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "192.0.2.1",
        ] {
            assert!(blocked(ip), "{ip} 应被判为不可信");
        }
    }

    #[test]
    fn allows_public_ipv4() {
        for ip in ["8.8.8.8", "1.1.1.1", "104.21.8.172"] {
            assert!(!blocked(ip), "{ip} 应被放行");
        }
    }

    #[test]
    fn blocks_ipv6_loopback_unique_local_and_link_local() {
        for ip in ["::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "2001:db8::1"] {
            assert!(blocked(ip), "{ip} 应被判为不可信");
        }
    }

    #[test]
    fn blocks_ipv4_mapped_private() {
        // 修复前这些会因「只查 IPv6 规则」被误判为公网而放行
        for ip in [
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "::ffff:10.0.0.1",
            "::ffff:192.168.0.1",
        ] {
            assert!(blocked(ip), "{ip} 应被判为不可信");
        }
        assert!(!blocked("::ffff:8.8.8.8"), "映射的公网地址应放行");
    }

    #[test]
    fn blocks_6to4_embedding_private_v4() {
        assert!(blocked("2002:7f00:0001::"), "6to4 内嵌 127.0.0.1 应被拦");
        assert!(blocked("2002:a9fe:a9fe::"), "6to4 内嵌 169.254.169.254 应被拦");
    }

    #[test]
    fn redirect_target_check() {
        let unsafe_targets = [
            "http://169.254.169.254/latest/meta-data/",
            "http://[::ffff:127.0.0.1]/",
            "http://127.0.0.1:8080/admin",
            "http://localhost/",
            "http://foo.local/",
            "http://svc.internal/",
            "ftp://example.com/x",
            "file:///etc/passwd",
        ];
        for t in unsafe_targets {
            let url = reqwest::Url::parse(t).unwrap_or_else(|_| reqwest::Url::parse("http://x/").unwrap());
            assert!(is_unsafe_redirect_target(&url), "{t} 不应被跟随");
        }
        for t in ["https://cdn.example.com/a.png", "http://1.1.1.1/x"] {
            let url = reqwest::Url::parse(t).unwrap();
            assert!(!is_unsafe_redirect_target(&url), "{t} 应允许跟随");
        }
    }
}
