#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""按显式 ID 清单下线导航站条目（带 removed_ids 与删除日志，regenerates gz）。

用法：python scripts/nav_drop_ids.py <ids.json>
ids.json 格式：[{"id":"...", "reason":"..."}]
"""
import gzip
import json
import os
import shutil
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
from nav_health_clean import DATA_FILES  # noqa: E402

REMOVED = os.path.join(ROOT, "data", "nav_removed_20261108.json")


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/nav_drop_ids.py <ids.json>")
        return
    with open(sys.argv[1], encoding="utf-8") as f:
        spec = json.load(f)
    reasons = {x["id"]: x.get("reason", "") for x in spec}
    ids = set(reasons)

    removed = []
    if os.path.isfile(REMOVED):
        with open(REMOVED, encoding="utf-8") as f:
            removed = [x for x in json.load(f) if isinstance(x, dict)]
    seen = {x.get("id") for x in removed}
    stamp = time.strftime("%Y%m%d_%H%M%S")

    for p in DATA_FILES:
        shutil.copy2(p, p + f".bak-{stamp}")
        with open(p, encoding="utf-8") as f:
            doc = json.load(f)
        kept = []
        for l in doc["data"]["link"]:
            lid = l.get("id")
            if lid in ids:
                if lid not in seen:
                    removed.append({"id": lid, "name": l.get("name"), "url": l.get("url"),
                                    "pageGroup": l.get("pageGroup"), "reason": reasons[lid]})
                    seen.add(lid)
                continue
            kept.append(l)
        doc["data"]["link"] = kept
        alive = {str(l.get("id")) for l in kept}
        listed = [str(x) for x in (doc["data"].get("removed_ids") or [])]
        listed += [str(x.get("id")) for x in removed if x.get("id")]
        doc["data"]["removed_ids"] = sorted({i for i in listed if i and i not in alive})
        with open(p, "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
        print(f"{os.path.basename(p)}: link {len(doc['data']['link'])} | removed_ids {len(doc['data']['removed_ids'])}")

    with open(REMOVED, "w", encoding="utf-8") as f:
        json.dump(removed, f, ensure_ascii=False, indent=2)
    for p in DATA_FILES:
        with gzip.open(p + ".gz", "wb", compresslevel=9) as f:
            f.write(open(p, "rb").read())
    print(f"[apply] 下线 {len(ids)} 条，删除日志共 {len(removed)} 条")


if __name__ == "__main__":
    main()
