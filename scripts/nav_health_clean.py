#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""导航站健康审计 + 清理（free.中国 解包 + 只删「彻底无法访问」）

判定原则（2026-11-08 用户要求）：
  保留「可能是被墙/慢」的站，只删「彻底死了」的站。

  删除：
    - DNS NXDOMAIN（域名不存在 / 已过期）
    - CNAME 指向域名停放服务（bodis / sedo / dan / hugedomains / cdnyundun ...）
    - 直连 + 复测都超时，且域名有有效解析 → **保留**（只可能是被墙）
    - SSL 证书错误（浏览器直接拦，翻墙也打不开）
    - TCP 端口无人监听（WinError 10061）
    - HTTP 404/410 且域名根也 404
    - 落地页是 free.中国 安全警告页
  保留：
    - 200/2xx/3xx/401/403/429/468/850（站活着，只是反爬）
    - 5xx（服务端临时故障）
    - 超时 / 连接重置但域名解析正常（大概率被墙）
    - 404 但域名根正常（只是该路径变了）

用法：
  python scripts/nav_health_clean.py            # 只审计，输出 _tmp_nav_audit.json
  python scripts/nav_health_clean.py --apply    # 解包 + 写回三个数据文件（自动备份）
"""
import argparse
import base64
import json
import os
import re
import shutil
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_FILES = [
    os.path.join(ROOT, "public", "navcathi", "index", "all.json"),
    os.path.join(ROOT, "public", "navcathi", "index", "all.with-icons.json"),
    os.path.join(ROOT, "public", "navcathi", "index", "all.backup-20260804.json"),
]
OUT = os.path.join(ROOT, "_tmp_nav_audit.json")
REMOVED = os.path.join(ROOT, "data", "nav_removed_20261108.json")

# 匹配任意位置的 free.xn--fiqs8s / free.中国（含 pansou.free.xn--fiqs8s 这类子域），
# 不能要求前面是 `//` —— 子域形态会漏掉（实测漏了 Dock 里的「盘搜」）。
FREE_RE = re.compile(r"free\.(xn--fiqs8s|中国)", re.I)
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
KEEP_HTTP = {401, 403, 429, 451, 468, 850}
PARKING_HINTS = (
    "bodis", "sedo", "sedoparking", "dan.com", "hugedomains", "afternic",
    "parkingcrew", "domainsponsor", "cdnyundun", "namebright", "undeveloped",
    "parklogic", "above.com", "yun-dns", "dnspod-free", "4.cn",
)
# 无论探测结果如何都不删（自家站点；证书/端口异常不代表站没了）
WHITELIST_HOSTS = ("cathi.cn", "175.178.103.58")
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_INSECURE_CTX = ssl.create_default_context()
_INSECURE_CTX.check_hostname = False
_INSECURE_CTX.verify_mode = ssl.CERT_NONE
INSECURE = urllib.request.build_opener(
    urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=_INSECURE_CTX)
)


# ---------------------------------------------------------------- free.中国
def unwrap(url: str) -> str:
    if not FREE_RE.search(url):
        return url
    m = re.search(r"[?&]url=([^&]+)", url)
    if not m:
        return url
    raw = urllib.parse.unquote(m.group(1))
    raw += "=" * (-len(raw) % 4)
    for dec in (base64.b64decode, base64.urlsafe_b64decode):
        try:
            out = dec(raw).decode("utf-8", "ignore").strip()
            if out.startswith("http"):
                return out
        except Exception:
            continue
    return url


# ---------------------------------------------------------------- DNS 存活
def doh(name: str):
    """返回 (alive: bool|None, records: list[str])，None = 查不到（网络问题）"""
    for host in ("https://dns.alidns.com/resolve", "https://doh.pub/dns-query"):
        for rtype in ("A", "AAAA"):
            try:
                req = urllib.request.Request(
                    f"{host}?name={urllib.parse.quote(name)}&type={rtype}",
                    headers={"Accept": "application/dns-json", "User-Agent": UA},
                )
                with OPENER.open(req, timeout=8) as r:
                    doc = json.loads(r.read().decode("utf-8", "ignore"))
                status = doc.get("Status", 0)
                answers = doc.get("Answer") or []
                ips = [
                    a.get("data", "")
                    for a in answers
                    if a.get("type") in (1, 28) and a.get("data")
                ]
                cnames = [a.get("data", "") for a in answers if a.get("type") == 5]
                if ips:
                    return True, ips[:3]
                if cnames:
                    parked = any(h in " ".join(cnames).lower() for h in PARKING_HINTS)
                    return (False if parked else True), cnames[:3]
                if status == 3:  # NXDOMAIN
                    return False, []
            except Exception:
                continue
    return None, []


# ---------------------------------------------------------------- HTTP 探测
def probe(url: str, timeout: int):
    """返回 (state, detail)；state ∈ ok/warn/dead"""
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8"},
        )
        with OPENER.open(req, timeout=timeout) as r:
            final = r.geturl()
            r.read(2048)
        if FREE_RE.search(final):
            return "dead", "landing-free"
        return "ok", str(getattr(r, "status", 200) or 200)
    except urllib.error.HTTPError as e:
        if e.code in KEEP_HTTP:
            return "warn", f"http-{e.code}"
        if 500 <= e.code < 600:
            return "warn", f"http-{e.code}"
        return "dead", f"http-{e.code}"
    except urllib.error.URLError as e:
        reason = e.reason
        txt = str(reason)
        # 只有「证书验证失败」才算浏览器真的打不开；TLS 被掐断（EOF/alert）多是被墙，
        # 交给 DNS 判存活（域名活着就保留）。
        if "CERTIFICATE" in txt:
            return "dead", "ssl"
        if isinstance(reason, socket.gaierror):
            return "dead", "dns-local"
        if "10061" in txt:
            return "dead", "refused"
        return "dead", "net-unreachable"  # 超时 / 连接重置 / TLS 中断 → 交给 DNS 判
    except Exception as e:  # noqa: BLE001
        txt = f"{type(e).__name__}:{e}"
        if "CERTIFICATE" in txt:
            return "dead", "ssl"
        if "10061" in txt:
            return "dead", "refused"
        return "dead", "net-unreachable"


# ---------------------------------------------------------------- 二次复核
def _is_ip(host: str) -> bool:
    import ipaddress

    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


def _tcp(host: str, port: int) -> str:
    try:
        s = socket.create_connection((host, port), timeout=8)
        s.close()
        return "open"
    except ConnectionRefusedError:
        return "refused"
    except Exception as e:  # noqa: BLE001
        return f"fail:{type(e).__name__}"


def _doh_tencent(name: str):
    for rtype in ("A", "AAAA"):
        try:
            req = urllib.request.Request(
                f"https://doh.pub/dns-query?name={urllib.parse.quote(name)}&type={rtype}",
                headers={"Accept": "application/dns-json", "User-Agent": UA},
            )
            with OPENER.open(req, timeout=8) as r:
                doc = json.loads(r.read().decode("utf-8", "ignore"))
            ans = doc.get("Answer") or []
            if any(a.get("type") in (1, 28, 5) for a in ans):
                return True
            if doc.get("Status") == 3:
                return False
        except Exception:
            pass
    return None


def _http_insecure(url: str) -> str:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with INSECURE.open(req, timeout=15) as r:
            r.read(512)
            return f"ok-{getattr(r, 'status', 200)}"
    except urllib.error.HTTPError as e:
        return f"http-{e.code}"
    except Exception as e:  # noqa: BLE001
        return f"fail:{type(e).__name__}"


def review(dead_rows):
    """对首轮判死的条目二次复核，剔除误判。

    误判来源（实测）：① IP 型 URL 被当域名做 DoH → NXDOMAIN；② 阿里 DoH 偶发失败；
    ③ 自家站点证书/端口异常；④ 证书过期但站还活着（翻墙也一样，属于能修）。
    """
    final_dead, rescued = [], []
    for row in dead_rows:
        url = row["url"]
        sp = urllib.parse.urlsplit(url)
        host = (sp.netloc.split("@")[-1].split(":")[0] or "").lower()
        port = sp.port or (443 if sp.scheme == "https" else 80)
        reason = row["reason"]
        why = ""
        if any(w in host for w in WHITELIST_HOSTS):
            why = "白名单（自家站点）"
        elif _is_ip(host):
            st = _tcp(host, port)
            why = f"IP 直连 {st}" if st != "refused" else ""
        elif "域名不存在" in reason:
            why = "腾讯 DoH 复查存活" if _doh_tencent(host) is not False else ""
        elif "SSL" in reason:
            st = _http_insecure(url)
            why = f"忽略证书后仍可达（{st}）" if st.startswith(("ok", "http")) else ""
        elif "404" in reason:
            st = _http_insecure(f"{sp.scheme}://{sp.netloc}/")
            why = f"域名根可达（{st}）" if st.startswith(("ok", "http")) else ""
        elif "端口无服务" in reason:
            st = _tcp(host, port)
            why = f"TCP 复查 {st}" if st != "refused" else ""
        (rescued if why else final_dead).append({**row, "rescue": why})
    return final_dead, rescued


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--reuse", action="store_true", help="复用已有 _tmp_nav_audit.json，跳过探测")
    args = ap.parse_args()

    if args.reuse:
        with open(OUT, encoding="utf-8") as f:
            cached = json.load(f)
        dead_raw = cached["dead"]
        targets = cached.get("targets") or []
        if not targets:  # 兼容旧版报告：从数据文件重建
            with open(DATA_FILES[0], encoding="utf-8") as f:
                doc = json.load(f)
            for l in doc["data"]["link"]:
                u = str(l.get("url") or "").strip()
                if l.get("type") == "icon" and u.startswith("http"):
                    targets.append({"id": l.get("id"), "name": l.get("name"), "raw": u, "url": unwrap(u)})
        print(f"[reuse] 读取审计报告：判死 {len(dead_raw)} 条")
    else:
        with open(DATA_FILES[0], encoding="utf-8") as f:
            base = json.load(f)
        links = base["data"]["link"]

        targets = []
        for l in links:
            if l.get("type") != "icon":
                continue
            u = str(l.get("url") or "").strip()
            if not u.startswith("http"):
                continue
            targets.append({"id": l.get("id"), "name": l.get("name"), "raw": u, "url": unwrap(u)})

        # 按 origin 去重探测
        by_origin = {}
        for t in targets:
            sp = urllib.parse.urlsplit(t["url"])
            by_origin.setdefault(f"{sp.scheme}://{sp.netloc}", []).append(t)

        print(f"站点 {len(targets)} / 域名 {len(by_origin)}", flush=True)
        t0 = time.time()
        first = {}

        def work_first(item):
            origin, rows = item
            return origin, probe(rows[0]["url"], 12)

        with ThreadPoolExecutor(max_workers=40) as ex:
            for i, (origin, res) in enumerate(ex.map(work_first, by_origin.items()), 1):
                first[origin] = res
                if i % 150 == 0:
                    print(f"  首轮 {i}/{len(by_origin)} {time.time()-t0:.0f}s", flush=True)

        # 失败项复测（25s）
        retry = [o for o, (st, _) in first.items() if st == "dead"]
        print(f"复测 {len(retry)} 个域名（25s 超时）", flush=True)

        def work_retry(origin):
            return origin, probe(by_origin[origin][0]["url"], 25)

        with ThreadPoolExecutor(max_workers=24) as ex:
            for origin, res in ex.map(work_retry, retry):
                first[origin] = res

        # DNS 判定 + 404 复核
        print("DNS 存活判定…", flush=True)
        rows_out, dead_raw = [], []
        dns_cache = {}

        def host_of(url):
            return urllib.parse.urlsplit(url).netloc.split(":")[0].lower()

        for t in targets:
            sp = urllib.parse.urlsplit(t["url"])
            origin = f"{sp.scheme}://{sp.netloc}"
            st, detail = first.get(origin, ("dead", "no-probe"))[:2]
            verdict, reason = "keep", detail
            if st == "dead":
                code = int(detail[5:]) if detail.startswith("http-") and detail[5:].isdigit() else 0
                if detail == "landing-free":
                    verdict, reason = "drop", "落地页是 free.中国 警告页"
                elif detail == "ssl":
                    verdict, reason = "drop", "SSL 证书错误（浏览器拦截）"
                elif detail == "refused":
                    verdict, reason = "drop", "端口无服务（连接被拒）"
                elif 300 <= code < 400:
                    verdict, reason = "keep", f"重定向 {code}（站活着）"
                elif code in (404, 410):
                    rst, _ = probe(f"{sp.scheme}://{sp.netloc}/", 15)
                    verdict = "drop" if rst == "dead" else "keep"
                    reason = f"{code} 且域名根也挂" if verdict == "drop" else f"{code} 但域名根正常"
                else:
                    host = host_of(t["url"])
                    if host not in dns_cache:
                        dns_cache[host] = doh(host)
                    alive, recs = dns_cache[host]
                    if alive is False:
                        verdict, reason = "drop", "域名不存在/已停放"
                    elif alive is None:
                        verdict, reason = "keep", "DNS 查询失败，保守保留"
                    else:
                        verdict, reason = "keep", f"域名存活（{'/'.join(recs)[:28]}），疑似被墙/慢"

            rec = {**t, "state": st, "detail": detail, "verdict": verdict, "reason": reason}
            rows_out.append(rec)
            if verdict == "drop":
                dead_raw.append(rec)

        print(
            f"\n首轮审计 {time.time()-t0:.0f}s：站点 {len(targets)}，判死 {len(dead_raw)}"
            f"（包裹链接 {sum(1 for t in targets if t['raw'] != t['url'])}）",
            flush=True,
        )
        with open(OUT, "w", encoding="utf-8") as f:
            json.dump({"rows": rows_out, "dead": dead_raw, "targets": targets,
                       "checked_at": time.strftime("%Y-%m-%d %H:%M:%S")}, f, ensure_ascii=False, indent=2)

    dead, rescued = review(dead_raw)
    print(f"二次复核：终删 {len(dead)} / 救回 {len(rescued)}")
    from collections import Counter

    print("删除原因:", Counter(r["reason"] for r in dead).most_common())
    for r in rescued:
        print(f"  + 救回 {r['name'][:24]:26s} {r['rescue']}")

    if not args.apply:
        print(f"\n[audit] 报告 → {OUT}；加 --apply 写回数据")
        return


    stamp = time.strftime("%Y%m%d_%H%M%S")
    for p in DATA_FILES:
        shutil.copy2(p, p + f".bak-{stamp}")

    dead_ids = {r["id"] for r in dead}
    removed_log = []
    # 历史删除清单必须累积（早期版本每次 apply 直接覆盖，导致 removed_ids 丢历史）
    if os.path.isfile(REMOVED):
        try:
            with open(REMOVED, encoding="utf-8") as f:
                removed_log = [x for x in json.load(f) if isinstance(x, dict)]
        except (json.JSONDecodeError, OSError):
            removed_log = []
    seen_ids = {x.get("id") for x in removed_log}

    for p in DATA_FILES:
        with open(p, encoding="utf-8") as f:
            doc = json.load(f)
        kept = []
        for l in doc["data"]["link"]:
            u = str(l.get("url") or "")
            if FREE_RE.search(u):
                real = unwrap(u)
                # 解不出真实地址（子域直链 / 无 url 参数）→ 直接丢弃
                if FREE_RE.search(real):
                    removed_log.append({"id": l.get("id"), "name": l.get("name"), "url": u,
                                        "reason": "free.中国 无法解包"})
                    seen_ids.add(l.get("id"))
                    continue
                l["url"] = real
            if l.get("id") in dead_ids:
                if l.get("id") not in seen_ids:
                    removed_log.append({"id": l.get("id"), "name": l.get("name"), "url": l.get("url"),
                                        "pageGroup": l.get("pageGroup"),
                                        "reason": next((r["reason"] for r in dead if r["id"] == l.get("id")), "")})
                    seen_ids.add(l.get("id"))
                continue
            kept.append(l)
        doc["data"]["link"] = kept
        # ★ 下线名单：删掉的 id 必须随数据下发，否则前端 localStorage 里的
        #   「覆盖残留」会把这些站当成自定义站点重新追加回来（后台删了、页面还在）。
        alive = {str(l.get("id")) for l in kept}
        listed = [str(x) for x in (doc["data"].get("removed_ids") or [])]
        listed += [str(x.get("id")) for x in removed_log if x.get("id")]
        doc["data"]["removed_ids"] = sorted({i for i in listed if i and i not in alive})
        # Dock 同步清理：free.中国（含子域）+ 本次删掉的死链
        tb = doc["data"].get("tabbar") or []
        dead_urls = {r["url"] for r in dead}
        doc["data"]["tabbar"] = [
            t for t in tb
            if not FREE_RE.search(str(t.get("url", ""))) and t.get("url") not in dead_urls
        ]
        with open(p, "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))

    os.makedirs(os.path.dirname(REMOVED), exist_ok=True)
    with open(REMOVED, "w", encoding="utf-8") as f:
        json.dump(removed_log, f, ensure_ascii=False, indent=2)

    # .gz 同步
    import gzip

    for p in DATA_FILES:
        with gzip.open(p + ".gz", "wb", compresslevel=9) as f:
            f.write(open(p, "rb").read())

    print(f"\n[apply] 写回 {len(DATA_FILES)} 个数据文件（备份 .bak-{stamp}），删除清单 {len(removed_log)} 条 → {REMOVED}")


if __name__ == "__main__":
    main()
