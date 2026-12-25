#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
navcathi 浏览器收藏夹导入（命令行版）
====================================
navcathi 内置的 bookmarkImport 插件已支持 Firefox / Edge 的 Netscape 书签格式
（文件夹层级 → pageGroup 的 pid 嵌套；导入时去重并二次确认）。本脚本以命令行方式
复刻同样的行为，便于无界面批量导入，并支持 --dry-run 预览。

解析规则（与内置一致）：
  * 每个浏览器文件 → 一个根 pageGroup（如「Firefox收藏夹」）。
  * 每个文件夹（<H3>）→ 子 pageGroup，pid 指向上级文件夹。
  * 每个书签（<A HREF>）→ icon，pageGroup 指向所属文件夹。
  * 去重：按归一化网址（去末尾斜杠、host 转小写）与现有 all.json 及本次导入比对。

用法：
  python navcathi_bookmark_import.py --file firefox.html --name "Firefox收藏夹" --dry-run
  python navcathi_bookmark_import.py --file edge_2026_9_3.html --name "Edge收藏夹" --apply
"""
import argparse
import html
import json
import re
import shutil
import uuid

DEFAULT_ALL = r"F:\work\web\blogyinqin\public\navcathi\index\all.json"


def parse_netscape(path):
    """返回根节点 {'children':[...]}，子节点为 folder 或 bookmark。"""
    s = open(path, encoding="utf-8", errors="ignore").read()
    tok = re.compile(
        r'<DT><H3[^>]*>(?P<folder>.*?)</H3>'
        r'|<DT><A\s+HREF="(?P<url>[^"]*)"[^>]*>(?P<bm>.*?)</A>'
        r'|<DL>(?:\s*<p>)?'
        r'|</DL>(?:\s*<p>)?',
        re.S | re.I,
    )
    root = {"children": []}
    stack = [root]
    for m in tok.finditer(s):
        if m.group("folder") is not None:
            node = {"type": "folder", "name": html.unescape(m.group("folder").strip()), "children": []}
            stack[-1]["children"].append(node)
            stack.append(node)
        elif m.group("url") is not None:
            name = html.unescape(re.sub(r"<[^>]+>", "", m.group("bm"))).strip()
            url = m.group("url").strip()
            # 仅保留 http/https
            if url.startswith("http://") or url.startswith("https://"):
                stack[-1]["children"].append({"type": "bookmark", "name": name or url, "url": url})
        elif m.group(0).startswith("</DL"):
            if len(stack) > 1:
                stack.pop()
        # <DL> 开启：忽略（内容随后到来）
    return root


def norm_url(u):
    u = u.strip()
    if u.startswith("http://"):
        u = "https://" + u[len("http://"):]
    # 去末尾斜杠
    u = u.rstrip("/")
    # host 转小写
    mm = re.match(r"(https://)([^/]+)(.*)", u)
    if mm:
        u = mm.group(1) + mm.group(2).lower() + mm.group(3)
    return u


def add_icon(bm, parent_id, existing_urls, added_urls, out):
    u = norm_url(bm["url"])
    if u in existing_urls or u in added_urls:
        return 0
    added_urls.add(u)
    out.append({"id": str(uuid.uuid4()).upper(), "name": bm["name"], "type": "icon",
                "url": bm["url"], "src": "", "sort": 0, "pageGroup": parent_id, "desc": ""})
    return 1


def build_entries(root, existing_urls, added_urls, out):
    """遍历解析树（不包浏览器根分组，浏览器自身文件夹即顶层），生成条目；返回 (folders, bookmarks)。"""
    folders = 0
    bookmarks = 0
    loose = []

    def walk_folder(node, parent_id):
        nonlocal folders, bookmarks
        for ch in node["children"]:
            if ch["type"] == "folder":
                fid = str(uuid.uuid4()).upper()
                out.append({"id": fid, "name": ch["name"], "type": "pageGroup",
                            "src": "", "sort": 0, "pid": parent_id})
                folders += 1
                walk_folder(ch, fid)
            else:
                bookmarks += add_icon(ch, parent_id, existing_urls, added_urls, out)

    for top in root["children"]:
        if top["type"] == "folder":
            fid = str(uuid.uuid4()).upper()
            out.append({"id": fid, "name": top["name"], "type": "pageGroup",
                        "src": "", "sort": 0, "pid": ""})
            folders += 1
            walk_folder(top, fid)
        else:
            loose.append(top)
    if loose:
        gid = str(uuid.uuid4()).upper()
        out.append({"id": gid, "name": "其他", "type": "pageGroup",
                    "src": "", "sort": 0, "pid": ""})
        folders += 1
        for bm in loose:
            bookmarks += add_icon(bm, gid, existing_urls, added_urls, out)
    return folders, bookmarks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True)
    ap.add_argument("--alljson", default=DEFAULT_ALL)
    ap.add_argument("--dry-run", action="store_true", help="仅预览，不写入")
    ap.add_argument("--apply", dest="apply", action="store_true")
    args = ap.parse_args()

    root = parse_netscape(args.file)
    data = json.load(open(args.alljson, encoding="utf-8"))
    existing = data["data"]["link"]
    existing_urls = {norm_url(it["url"]) for it in existing if it.get("type") == "icon" and it.get("url")}

    out = []
    added_urls = set()
    folders, bookmarks = build_entries(root, existing_urls, added_urls, out)

    top = [c["name"] for c in root["children"] if c["type"] == "folder"]
    print(f"文件：{args.file}")
    print(f"  解析到顶级文件夹 {len(top)} 个，文件夹共计 {folders} 个，新书签 {bookmarks} 条（已去重）")
    print(f"  顶级文件夹示例：{top[:10]}")
    if args.dry_run or not args.apply:
        print("  [dry-run] 未写入。加 --apply 执行导入。")
        return

    # 写入：备份 + 合并
    backup = args.alljson + ".bak-" + __import__("time").strftime("%Y%m%d-%H%M%S")
    shutil.copy2(args.alljson, backup)
    data["data"]["link"] = existing + out
    json.dump(data, open(args.alljson, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"  已导入：{bookmarks} 条书签 / {folders} 个文件夹。备份：{backup}")


if __name__ == "__main__":
    main()
