#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""导航站「点进去真的打不开」的收尾清理。

与 nav_health_clean.py 的分工：
  nav_health_clean 判「域名是否活着」（宽），本脚本判「你点这一下能不能打开」（严）。

处理三类（都基于 _tmp_nav_audit.json 的实测结果）：
  1. detail=ssl     证书错误 —— 浏览器拦截，翻墙也打不开 → 删
                    （自家域名白名单除外：证书链可能只是中间证书缺失，站是好的）
  2. detail=refused 端口无服务 → 删
  3. detail=http-404/410
       - 域名根 200 → 保留站点，URL 修正为域名根（链接路径已失效，站还活着）
       - 域名根也不行 → 删

用法：
  python scripts/nav_fix_dead.py            # 只报告
  python scripts/nav_fix_dead.py --apply    # 写回数据
"""
import argparse
import json
import os
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

from nav_health_clean import DATA_FILES, probe  # noqa: E402

AUDIT = os.path.join(ROOT, "_tmp_nav_audit.json")
REMOVED = os.path.join(ROOT, "data", "nav_removed_20261108.json")

# 自家域名：证书异常也不许删（用户自己的站）
WHITELIST_HOSTS = {"cathi.cn", "www.cathi.cn", "blog.cathi.cn", "link.cathi.cn", "bbs.cathi.cn"}


def host_of(url: str) -> str:
    return urllib.parse.urlsplit(url).netloc.split(":")[0].lower()


def root_of(url: str) -> str:
    sp = urllib.parse.urlsplit(url)
    return f"{sp.scheme}://{sp.netloc}/"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    with open(AUDIT, encoding="utf-8") as f:
        audit = json.load(f)
    rows = audit["rows"]

    cand = [
        r for r in rows
        if r["detail"] in ("ssl", "refused", "http-404", "http-410")
        and not any(h in host_of(r["url"]) for h in WHITELIST_HOSTS)
    ]
    print(f"候选 {len(cand)} 条（ssl / refused / 404）")

    drop, fix, keep = [], [], []
    todo_404 = [r for r in cand if r["detail"].startswith("http-40")]
    todo_ssl = [r for r in cand if r["detail"] == "ssl"]

    def check_root(r):
        return r, probe(root_of(r["url"]), 15)

    # 证书错误先试 http 降级：大量站只是缺中间证书，浏览器能开，改成 http 仍可访问
    def http_fallback(r):
        sp = urllib.parse.urlsplit(r["url"])
        if sp.scheme != "https":
            return r, None
        return r, probe(f"http://{sp.netloc}{sp.path or '/'}" + (f"?{sp.query}" if sp.query else ""), 15)

    roots = {}
    with ThreadPoolExecutor(max_workers=20) as ex:
        for r, res in ex.map(check_root, todo_404):
            roots[r["id"]] = res

    fb = {}
    with ThreadPoolExecutor(max_workers=20) as ex:
        for r, res in ex.map(http_fallback, todo_ssl):
            fb[r["id"]] = res

    for r in cand:
        detail = r["detail"]
        if detail == "refused":
            drop.append({**r, "why": "端口无服务"})
            continue
        if detail == "ssl":
            fst, fdet = fb.get(r["id"]) or ("dead", "no-probe")
            if fdet and (fst in ("ok", "warn") or str(fdet).startswith("http-2")):
                sp = urllib.parse.urlsplit(r["url"])
                plain = f"http://{sp.netloc}{sp.path or '/'}" + (f"?{sp.query}" if sp.query else "")
                fix.append({**r, "new_url": plain, "root_detail": fdet})
            else:
                drop.append({**r, "why": "证书错误且 http 也不通——浏览器直接拦截"})
            continue
        st, d = roots.get(r["id"], ("dead", "no-probe"))
        code = d[5:] if d.startswith("http-") else ""
        # 403 是反爬/UA 拦截，站活着 —— 同样改根保留
        if st in ("ok", "warn") and code in ("", "200", "301", "302", "403"):
            fix.append({**r, "new_url": root_of(r["url"]), "root_detail": d})
        else:
            drop.append({**r, "why": f"404 且域名根也不可用（{d}）"})

    print(f"\n改根：{len(fix)}   删除：{len(drop)}   保留：{len(keep)}")
    print("\n--- 改成域名根（站还活着，只是路径失效）")
    for r in fix:
        print(f"  {r['name'][:24]:26s} {r['url'][:52]:54s} → {r['new_url']}")
    print("\n--- 删除")
    for r in drop:
        print(f"  {r['name'][:24]:26s} {r['url'][:52]:54s} {r['why']}")

    if not args.apply:
        print("\n[report] 加 --apply 写回")
        return

    stamp = time.strftime("%Y%m%d_%H%M%S")
    fix_map = {r["id"]: r["new_url"] for r in fix}
    drop_ids = {r["id"] for r in drop}

    import shutil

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

    import gzip

    for p in DATA_FILES:
        with gzip.open(p + ".gz", "wb", compresslevel=9) as f:
            f.write(open(p, "rb").read())

    print(f"\n[apply] 改根 {len(fix)} / 删除 {len(drop)}；removed_ids 累计见数据")


if __name__ == "__main__":
    main()
