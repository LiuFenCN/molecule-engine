#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""从 nav_global_check.py 的结果出发，生成本地浏览器复核清单。

逻辑：
  · 全球 unreachable / server-dead 的域名 → 交给浏览器复核
    （防误删：有些站只限制海外 IP，本机能开就保留）
  · 同时把「全球 alive」的域名单独列出，作为背景信息
输出：
  _tmp_browser_cand.json   待浏览器复核的条目（nav_probe_browser2.cjs 的输入）
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "public", "navcathi", "index", "all.json")
GC = os.path.join(ROOT, "_tmp_global_check.json")
OUT = os.path.join(ROOT, "_tmp_browser_cand.json")


def main():
    with open(DATA, encoding="utf-8") as f:
        doc = json.load(f)
    with open(GC, encoding="utf-8") as f:
        g = json.load(f)["results"]

    import urllib.parse

    cand, alive = [], 0
    for l in doc["data"]["link"]:
        if l.get("type") != "icon":
            continue
        u = str(l.get("url") or "")
        if not u.startswith("http"):
            continue
        sp = urllib.parse.urlsplit(u)
        origin = f"{sp.scheme}://{sp.netloc}"
        rec = g.get(origin)
        if not rec:
            continue
        if rec["verdict"] in ("unreachable", "server-dead"):
            cand.append({"id": l.get("id"), "name": l.get("name"), "url": u,
                         "verdict": rec["verdict"], "codes": rec.get("codes", [])})
        else:
            alive += 1

    with open(OUT, "w", encoding="utf-8") as f:
        json.dump([{k: c[k] for k in ("id", "name", "url")} for c in cand], f, ensure_ascii=False, indent=1)
    print(f"全球可达 {alive} 条 / 待本机复核 {len(cand)} 条 → {OUT}")
    for c in cand[:40]:
        print(f"  {c['verdict']:12s} {c['name'][:20]:22s} {c['url'][:52]}")


if __name__ == "__main__":
    main()
