#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""清理 all.json 中没有书签（整个子树无 icon）的空 pageGroup，并把因此孤立的非空子分组提升为顶层。"""
import json, sys, shutil, time

def cleanup(path, dry=False):
    data = json.load(open(path, encoding="utf-8"))
    link = data["data"]["link"]
    pgs = [x for x in link if x.get("type") == "pageGroup"]
    icons = [x for x in link if x.get("type") == "icon"]
    direct = {}
    for i in icons:
        direct[i.get("pageGroup")] = direct.get(i.get("pageGroup"), 0) + 1
    children = {}
    for p in pgs:
        children.setdefault(p.get("pid"), []).append(p["id"])
    memo = {}
    def subtree(pid, seen=None):
        seen = seen or set()
        if pid in memo:
            return memo[pid]
        if pid in seen:
            return 0
        seen.add(pid)
        n = direct.get(pid, 0)
        for c in children.get(pid, []):
            n += subtree(c, seen)
        memo[pid] = n
        return n
    keep_ids = {p["id"] for p in pgs if subtree(p["id"]) > 0}
    removed = [p["name"] for p in pgs if p["id"] not in keep_ids]
    new_link = []
    for x in link:
        if x.get("type") == "pageGroup":
            if x["id"] not in keep_ids:
                continue
            # 孤立提升
            if x.get("pid") and x.get("pid") != "" and x.get("pid") not in keep_ids:
                x = dict(x); x["pid"] = ""
            new_link.append(x)
        else:
            new_link.append(x)
    data["data"]["link"] = new_link
    if dry:
        print(f"[dry] 将移除 {len(removed)} 个空分组；保留后 link={len(new_link)}")
        for n in removed[:20]:
            print("   -", n)
        return
    backup = path + ".bak-" + time.strftime("%Y%m%d-%H%M%S")
    shutil.copy2(path, backup)
    json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"已移除 {len(removed)} 个空分组，保留后 link={len(new_link)}，备份={backup}")

if __name__ == "__main__":
    p = sys.argv[1] if len(sys.argv) > 1 else r"F:\work\web\blogyinqin\public\navcathi\index\all.json"
    dry = "--dry" in sys.argv
    cleanup(p, dry)
