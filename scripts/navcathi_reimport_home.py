#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一次性：重置浏览器导入 + 重新挂到默认首页（首页）。
浏览器书签只作为「首页」下的子文件夹与图标存在，不新建任何顶层页面。
"""
import argparse
import copy
import html
import json
import re
import shutil
import time
import uuid

DEFAULT_ALL = r"F:\work\web\blogyinqin\public\navcathi\index\all.json"
HTMLS = [
    (r"F:\work\web\blogyinqin\scripts\_imp\firefox.html", "Firefox"),
    (r"F:\work\web\blogyinqin\scripts\_imp\edge.html", "Edge"),
]
# 仅匹配「顶层」浏览器根（Firefox/Edge 导入产生的顶层分组）
BROWSER_ROOT_NAMES = {"Firefox Nightly 资源", "📚 浏览器书签",
                      "Mozilla Firefox", "书签工具栏", "收藏夹栏"}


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


def norm_url(u):
    u = u.strip()
    if u.startswith("http://"):
        u = "https://" + u[len("http://"):]
    u = u.rstrip("/")
    mm = re.match(r"(https://)([^/]+)(.*)", u)
    if mm:
        u = mm.group(1) + mm.group(2).lower() + mm.group(3)
    return u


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


def strip_browser(data):
    link = data['data']['link']
    pg_ids = {x['id'] for x in link if x.get('type') == 'pageGroup'}
    roots = [x['id'] for x in link if x.get('type') == 'pageGroup'
             and (x.get('pid') in ('', None) or x.get('pid') not in pg_ids)
             and x.get('name') in BROWSER_ROOT_NAMES]
    children = {}
    for p in link:
        if p.get('type') == 'pageGroup':
            children.setdefault(p.get('pid'), []).append(p['id'])
    remove = set(roots)
    stack = list(roots)
    while stack:
        pid = stack.pop()
        for cid in children.get(pid, []):
            if cid not in remove:
                remove.add(cid)
                stack.append(cid)
    before = len(link)
    data['data']['link'] = [x for x in link if x.get('id') not in remove]
    return before - len(data['data']['link']), roots


def reimport(data, home_id):
    existing = data['data']['link']
    existing_urls = {norm_url(it['url']) for it in existing if it.get('type') == 'icon' and it.get('url')}
    out = []
    added = set()
    folders = bookmarks = 0

    def walk_folder(node, parent_id):
        nonlocal folders, bookmarks
        for ch in node['children']:
            if ch['type'] == 'folder':
                fid = str(uuid.uuid4()).upper()
                out.append({"id": fid, "name": ch['name'], "type": "pageGroup",
                            "src": "", "sort": 0, "pid": parent_id})
                folders += 1
                walk_folder(ch, fid)
            else:
                u = norm_url(ch['url'])
                if u in existing_urls or u in added:
                    continue
                added.add(u)
                out.append({"id": str(uuid.uuid4()).upper(), "name": ch['name'], "type": "icon",
                            "url": ch['url'], "src": "", "sort": 0, "pageGroup": parent_id, "desc": ""})
                bookmarks += 1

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
                u = norm_url(top['url'])
                if u in existing_urls or u in added:
                    continue
                added.add(u)
                out.append({"id": str(uuid.uuid4()).upper(), "name": top['name'], "type": "icon",
                            "url": top['url'], "src": "", "sort": 0, "pageGroup": home_id, "desc": ""})
                bookmarks += 1

    data['data']['link'] = existing + out
    return folders, bookmarks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--alljson", default=DEFAULT_ALL)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--apply", dest="apply", action="store_true")
    args = ap.parse_args()

    data = json.load(open(args.alljson, encoding="utf-8"))
    home_id = find_home_id(data)

    if args.dry_run or not args.apply:
        d2 = copy.deepcopy(data)
        removed, roots = strip_browser(d2)
        folders, bookmarks = reimport(d2, home_id)
        print(f"[dry-run] home_id={home_id[:8]}  将移除浏览器顶层根: {roots}")
        print(f"[dry-run] 移除条目: {removed} 条; 重新导入: {folders} 文件夹 / {bookmarks} 书签")
        link = d2['data']['link']
        pg_ids = {x['id'] for x in link if x.get('type') == 'pageGroup'}
        tops = [x['name'] for x in link if x.get('type') == 'pageGroup'
                and (x.get('pid') in ('', None) or x.get('pid') not in pg_ids)]
        print(f"[dry-run] 导入后顶层页面(应只剩原有 首页/AI/工具/学习/未分类): {tops}")
        return

    backup = args.alljson + ".bak-" + time.strftime("%Y%m%d-%H%M%S")
    shutil.copy2(args.alljson, backup)
    removed, roots = strip_browser(data)
    folders, bookmarks = reimport(data, home_id)
    json.dump(data, open(args.alljson, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"已重置浏览器导入并挂到首页：移除 {removed} 条, 导入 {folders} 文件夹 / {bookmarks} 书签。备份: {backup}")


if __name__ == "__main__":
    main()
