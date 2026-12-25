#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""干净重置：以 all.with-icons.json 为基线，把 WordPress/Firefox/Edge 全部挂到「首页」下
作为子文件夹+图标，不新建任何顶层页面。一次成型，避免多次导入造成 pid 链错乱。
"""
import argparse
import html
import json
import re
import shutil
import time
import uuid

BASE = r"F:\work\web\blogyinqin\public\navcathi\index\all.with-icons.json"
DEFAULT_ALL = r"F:\work\web\blogyinqin\public\navcathi\index\all.json"
WP_XML = r"F:\work\web\blogyinqin\scripts\_imp\wp.xml"
HTMLS = [
    (r"F:\work\web\blogyinqin\scripts\_imp\firefox.html", "Firefox"),
    (r"F:\work\web\blogyinqin\scripts\_imp\edge.html", "Edge"),
]


def norm_url(u):
    u = u.strip()
    if u.startswith("http://"):
        u = "https://" + u[len("http://"):]
    u = u.rstrip("/")
    mm = re.match(r"(https://)([^/]+)(.*)", u)
    if mm:
        u = mm.group(1) + mm.group(2).lower() + mm.group(3)
    return u


def parse_netscape(path):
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
            if url.startswith("http://") or url.startswith("https://"):
                stack[-1]["children"].append({"type": "bookmark", "name": name or url, "url": url})
        elif m.group(0).startswith("</DL"):
            if len(stack) > 1:
                stack.pop()
    return root


def parse_wordpress(path):
    s = open(path, encoding="utf-8", errors="ignore").read()
    items = re.findall(r"<item>(.*?)</item>", s, re.S)
    out = []
    for it in items:
        pt = re.search(r"<wp:post_type><!\[CDATA\[([^\]]*)\]\]>", it)
        if not pt or pt.group(1) != "sites":
            continue
        t = re.search(r"<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</title>", it, re.S)
        name = html.unescape(t.group(1).strip()) if t else ""
        lm = re.search(
            r"<wp:meta_key><!\[CDATA\[_sites_link\]\]></wp:meta_key>\s*"
            r"<wp:meta_value><!\[CDATA\[(.*?)\]\]></wp:meta_value>", it, re.S)
        url = lm.group(1).strip() if lm else ""
        if url.startswith("http"):
            out.append({"name": name or url, "url": url})
    return out


def find_home_id(data):
    link = data['data']['link']
    pg_ids = {x['id'] for x in link if x.get('type') == 'pageGroup'}
    for x in link:
        if x.get('type') == 'pageGroup' and x.get('name') == '首页' \
           and (x.get('pid') in ('', None) or x.get('pid') not in pg_ids):
            return x['id']
    for x in link:
        if x.get('type') == 'pageGroup' and (x.get('pid') in ('', None) or x.get('pid') not in pg_ids):
            return x['id']
    raise SystemExit("找不到默认首页")


def build(data):
    existing = data['data']['link']
    existing_urls = {norm_url(it['url']) for it in existing if it.get('type') == 'icon' and it.get('url')}
    out = []
    added = set()
    folders = bookmarks = 0

    def add_icon(bm, parent_id):
        nonlocal bookmarks
        u = norm_url(bm['url'])
        if u in existing_urls or u in added:
            return
        added.add(u)
        out.append({"id": str(uuid.uuid4()).upper(), "name": bm['name'], "type": "icon",
                    "url": bm['url'], "src": "", "sort": 0, "pageGroup": parent_id, "desc": ""})
        bookmarks += 1

    def walk_folder(node, parent_id):
        nonlocal folders
        for ch in node['children']:
            if ch['type'] == 'folder':
                fid = str(uuid.uuid4()).upper()
                out.append({"id": fid, "name": ch['name'], "type": "pageGroup",
                            "src": "", "sort": 0, "pid": parent_id})
                folders += 1
                walk_folder(ch, fid)
            else:
                add_icon(ch, parent_id)

    home_id = find_home_id(data)

    # 1) WordPress -> 「未分类」子文件夹
    wp = parse_wordpress(WP_XML)
    if wp:
        wid = str(uuid.uuid4()).upper()
        out.append({"id": wid, "name": "未分类", "type": "pageGroup",
                    "src": "", "sort": 0, "pid": home_id})
        folders += 1
        for s in wp:
            add_icon(s, wid)

    # 2) Firefox / Edge -> 浏览器自身文件夹作为「首页」的子文件夹
    for fpath, label in HTMLS:
        root = parse_netscape(fpath)
        for top in root['children']:
            if top['type'] == 'folder':
                fid = str(uuid.uuid4()).upper()
                out.append({"id": fid, "name": top['name'], "type": "pageGroup",
                            "src": "", "sort": 0, "pid": home_id})
                folders += 1
                walk_folder(top, fid)
            else:
                add_icon(top, home_id)

    data['data']['link'] = existing + out
    return folders, bookmarks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--alljson", default=DEFAULT_ALL)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--apply", dest="apply", action="store_true")
    args = ap.parse_args()

    data = json.load(open(BASE, encoding="utf-8"))
    folders, bookmarks = build(data)

    if args.dry_run or not args.apply:
        link = data['data']['link']
        pg_ids = {x['id'] for x in link if x.get('type') == 'pageGroup'}
        tops = [x['name'] for x in link if x.get('type') == 'pageGroup'
                and (x.get('pid') in ('', None) or x.get('pid') not in pg_ids)]
        print(f"[dry-run] 将导入: {folders} 文件夹 / {bookmarks} 书签")
        print(f"[dry-run] 顶层页面(应只有 首页/AI/工具/学习): {tops}")
        print(f"[dry-run] 首页 直接子文件夹: ",
              [x['name'] for x in link if x.get('type') == 'pageGroup' and x.get('pid') == find_home_id(data)])
        return

    backup = args.alljson + ".bak-" + time.strftime("%Y%m%d-%H%M%S")
    shutil.copy2(args.alljson, backup)
    json.dump(data, open(args.alljson, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"已干净重置并导入：{folders} 文件夹 / {bookmarks} 书签。备份(重置前): {backup}")


if __name__ == "__main__":
    main()
