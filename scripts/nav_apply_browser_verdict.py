#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""按「真实浏览器验证结果」清理导航站（最严判据）。

为什么需要它：curl/urllib 只看 HTTP 状态码，会把两类极端情况判错——
  · 403 = 反爬（turbosquid 这种大站也会 403，实际浏览器能开）
  · 404 的 station 可能只是路径失效，域名还活着（改根即可）
反过来，200 也可能是空壳。只有真浏览器渲染出来的 title/体积才可信。

判据（输入为 nav_probe_browser*.cjs 的产物）：
  删：
    · 浏览器 title 明确是 404 / 页面不存在 / 找不到文件（且 status>=400）
    · status 5xx（500/501/502/503/521/522/523）
    · 403 且页面体积 < 3000 字节且 title 为空或含 Forbidden（真拒绝，不是 CF 挑战）
    · 域名被抢注（title 与站点完全无关，见 REPLACED）
  改根：title 404 但域名根可访问（2xx/3xx）
  保留：Cloudflare/WAF 挑战页（Just a moment / 请稍候 / 安全验证）、超时（墙外）

用法：python scripts/nav_apply_browser_verdict.py            # 报告
      python scripts/nav_apply_browser_verdict.py --apply    # 写回
"""
import argparse
import glob
import gzip
import json
import os
import re
import shutil
import sys
import time
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
from nav_health_clean import DATA_FILES, probe  # noqa: E402

REMOVED = os.path.join(ROOT, "data", "nav_removed_20261108.json")

CHAL = re.compile(
    r"just a moment|attention required|请稍候|安全验证|安全检查|滑动验证|verify you are human|"
    r"checking your browser|cloudflare|访问验证|人机验证|security check|正在检查您的浏览器|ddos",
    re.I,
)
NOTFOUND = re.compile(r"404|找不到文件|页面不存在|not found|页面走丢|does not exist", re.I)
# 域名已过期被抢注，现在挂的是完全不相干的内容（人工确认过）
REPLACED = {
    "typecho.me": "域名被抢注，现为「番茄影视」",
    "footagecrate.com": "域名被抢注，现为成人站点",
}
# 打开只剩默认页 / 占位页（200 但没有任何内容）
HOLLOW = {
    "www.cgmodel.cn": "只剩 nginx 默认页，站点已下线",
    "www.cgmodel.com": "只剩 nginx 默认页，站点已下线",
    "aitool.ai": "显示 Website update, coming soon（长期占位）",
    "screensiz.es": "CloudFront 504，源站已不可达",
}


def host_of(url):
    return urllib.parse.urlsplit(url).netloc.split(":")[0].lower()


def root_of(url):
    sp = urllib.parse.urlsplit(url)
    return f"{sp.scheme}://{sp.netloc}/"


def load_all():
    """合并多轮浏览器验证结果，同一 id 优先取「成功读到页面」的那次。"""
    merged = {}
    for p in (
        sorted(glob.glob(os.path.join(ROOT, "_tmp_browser*_out.json")))
        + sorted(glob.glob(os.path.join(ROOT, "_tmp_recheck*_out.json")))
        + sorted(glob.glob(os.path.join(ROOT, "_tmp_timeout*_out.json")))
    ):
        try:
            with open(p, encoding="utf-8") as f:
                for x in json.load(f):
                    cur = merged.get(x["id"])
                    better = cur is None or (cur.get("err") and not x.get("err")) or (
                        (cur.get("htmlLen") or 0) < (x.get("htmlLen") or 0)
                    )
                    if better:
                        merged[x["id"]] = x
        except (json.JSONDecodeError, OSError):
            continue
    return merged


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    items = load_all()
    print(f"浏览器验证记录 {len(items)} 条")

    drop, fix = [], []
    for iid, x in items.items():
        url = x.get("url") or ""
        name = x.get("name") or ""
        title = x.get("title") or ""
        status = x.get("status") or 0
        html_len = x.get("htmlLen") or 0
        text_len = x.get("textLen") or 0

        if CHAL.search(title):
            continue  # WAF 挑战，真人能过

        host = host_of(url)
        if host in REPLACED:
            drop.append({**x, "why": REPLACED[host]})
            continue
        if host in HOLLOW:
            drop.append({**x, "why": HOLLOW[host]})
            continue

        if 500 <= status < 600:
            drop.append({**x, "why": f"服务器 {status} 不可用"})
            continue

        if status >= 400 and NOTFOUND.search(title):
            # 已经是域名根了就没得改，直接删（否则会"改成自己"，等于没处理）
            if url.rstrip("/") == root_of(url).rstrip("/"):
                drop.append({**x, "why": "打开是 404 错误页（首页本身 404）"})
                continue
            st, _ = probe(root_of(url), 12)
            if st in ("ok", "warn"):
                fix.append({**x, "new_url": root_of(url)})
            else:
                drop.append({**x, "why": "打开是 404 错误页"})
            continue

        if status in (403, 404) and html_len < 3000 and (not title or "forbidden" in title.lower()):
            drop.append({**x, "why": f"{status} 真拒绝（页面仅 {html_len}B）"})
            continue

        if x.get("err") and "Timeout" not in x["err"] and "ERR_NAME_NOT_RESOLVED" not in x["err"]:
            drop.append({**x, "why": "浏览器连接失败：" + x["err"][:36]})

    print(f"\n删除 {len(drop)} / 改根 {len(fix)}")
    print("\n--- 删除")
    for r in sorted(drop, key=lambda a: a["name"]):
        print(f"  {str(r.get('status')):>4} {r['name'][:22]:24} {r['url'][:52]:54} {r['why']}")
    print("\n--- 改为域名根")
    for r in fix:
        print(f"  {r['name'][:22]:24} {r['url'][:52]:54} → {r['new_url']}")

    if not args.apply:
        print("\n[report] 加 --apply 写回")
        return

    stamp = time.strftime("%Y%m%d_%H%M%S")
    drop_ids = {r["id"] for r in drop}
    fix_map = {r["id"]: r["new_url"] for r in fix}

    removed = []
    if os.path.isfile(REMOVED):
        with open(REMOVED, encoding="utf-8") as f:
            removed = [x for x in json.load(f) if isinstance(x, dict)]
    seen = {x.get("id") for x in removed}

    for p in DATA_FILES:
        shutil.copy2(p, p + f".bak-{stamp}")
        with open(p, encoding="utf-8") as f:
            doc = json.load(f)
        kept = []
        for l in doc["data"]["link"]:
            lid = l.get("id")
            if lid in drop_ids:
                if lid not in seen:
                    rec = next((r for r in drop if r["id"] == lid), {})
                    removed.append({"id": lid, "name": l.get("name"), "url": l.get("url"),
                                    "pageGroup": l.get("pageGroup"), "reason": rec.get("why", "")})
                    seen.add(lid)
                continue
            if lid in fix_map:
                l["url"] = fix_map[lid]
            kept.append(l)
        doc["data"]["link"] = kept
        alive = {str(l.get("id")) for l in kept}
        listed = [str(x) for x in (doc["data"].get("removed_ids") or [])]
        listed += [str(x.get("id")) for x in removed if x.get("id")]
        doc["data"]["removed_ids"] = sorted({i for i in listed if i and i not in alive})
        with open(p, "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))

    with open(REMOVED, "w", encoding="utf-8") as f:
        json.dump(removed, f, ensure_ascii=False, indent=2)
    for p in DATA_FILES:
        with gzip.open(p + ".gz", "wb", compresslevel=9) as f:
            f.write(open(p, "rb").read())

    print(f"\n[apply] 写回完成：删除 {len(drop)} / 改根 {len(fix)}")


if __name__ == "__main__":
    main()
