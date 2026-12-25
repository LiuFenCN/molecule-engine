#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""本机浏览器结果分类 + 只把「打不开」的交给全球节点确认。

第一步（本机）：nav_probe_browser2.cjs 的输出
  · finalUrl 以 chrome-error:// 开头  → 本机打不开（可能是被墙，也可能真死）
  · status>=500                       → 本机打不开
  · status>=400 且正文 < 25 字        → 空白错误页
  · 其余（2xx/3xx/挑战页）→ 保留

第二步（全球）：对「本机打不开」的域名调 check-host.net
  · 任一节点能拿到 HTTP 状态码 → 站存在（只是国内被墙）→ 保留
  · 全部节点失败 / 全是 5xx     → 真死 → 删除

用法：
  python scripts/nav_local_triage.py                      # 分类并打印
  python scripts/nav_local_triage.py --global             # 顺带跑全球确认
"""
import argparse
import json
import re
import os
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOCAL = os.path.join(ROOT, "_tmp_local_out.json")
CAND = os.path.join(ROOT, "_tmp_cand.json")
GVERDICT = os.path.join(ROOT, "_tmp_cand_verdict.json")
API = "https://check-host.net"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
SERVER_DEAD = {500, 502, 503, 521, 522, 523, 524, 525, 526, 527, 530}


def http_json(url, timeout=12):
    try:
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": UA})
        with OPENER.open(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "ignore"))
    except Exception:
        return None


NOTFOUND = re.compile(r"404|not found|页面不存在|找不到文件|页面走丢|does not exist|网页不存在", re.I)


def classify_local(r):
    """-> 'keep' | 'cand' | 'keep-challenge'"""
    final = str(r.get("finalUrl") or "")
    status = r.get("status") or 0
    text_len = r.get("textLen") or 0
    title = str(r.get("title") or "")
    if r.get("challenge"):
        return "keep-challenge"
    # 401/403/429/451 = 反爬 / 人机验证 / 地域限制，真人浏览器能过，一律保留
    if status in (401, 403, 429, 451):
        return "keep"
    if final.startswith("chrome-error://"):
        return "cand"
    if r.get("err") and not final:
        return "cand"
    if status >= 500:
        return "cand"
    # 200 但页面就是一张 404 错误页（SPA 常见）
    if NOTFOUND.search(title) and text_len < 400:
        return "cand"
    if status == 0 and not final:
        return "cand"
    return "keep"


def global_check(origins, nodes=3):
    """-> {origin: verdict}  verdict in alive/unreachable/server-dead/unknown"""
    pending, done = {}, {}
    for i, o in enumerate(origins, 1):
        d = http_json(f"{API}/check-http?host={urllib.parse.quote(o, safe='')}&max_nodes={nodes}")
        rid = d.get("request_id") if isinstance(d, dict) else None
        if rid:
            pending[o] = rid
        else:
            done[o] = "unknown"
        if i % 10 == 0:
            print(f"  提交 {i}/{len(origins)}", flush=True)
            time.sleep(2)
        else:
            time.sleep(0.9)

    for rd in range(6):
        left = {}
        for o, rid in pending.items():
            res = http_json(f"{API}/check-result/{rid}")
            if not isinstance(res, dict) or any(v is None for v in res.values()):
                left[o] = rid
                continue
            codes, ok = [], 0
            for val in res.values():
                if isinstance(val, list) and val and isinstance(val[0], list):
                    e = val[0]
                    if e[0] == 1:
                        ok += 1
                        if len(e) > 3 and str(e[3]).isdigit():
                            codes.append(int(e[3]))
            if ok == 0:
                done[o] = "unreachable"
            elif any(c < 500 or c in (401, 403, 429, 451) for c in codes):
                done[o] = "alive"
            elif codes and all(c in SERVER_DEAD for c in codes):
                done[o] = "server-dead"
            else:
                done[o] = "alive"
        pending = left
        print(f"  轮 {rd+1}: 完成 {len(done)} / 待回 {len(pending)}", flush=True)
        if not pending:
            break
        time.sleep(10)
    for o in pending:
        done.setdefault(o, "unknown")
    return done


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--global", dest="run_global", action="store_true")
    args = ap.parse_args()

    with open(LOCAL, encoding="utf-8") as f:
        rows = json.load(f)

    keep, chal, cand = [], [], []
    for r in rows:
        v = classify_local(r)
        (keep if v == "keep" else chal if v == "keep-challenge" else cand).append(r)

    origins = {}
    for r in cand:
        sp = urllib.parse.urlsplit(r["url"])
        origins.setdefault(f"{sp.scheme}://{sp.netloc}", []).append(r)

    print(f"本机：可访问 {len(keep)} / 挑战页 {len(chal)} / 打不开 {len(cand)}（{len(origins)} 个域名）")

    with open(CAND, "w", encoding="utf-8") as f:
        json.dump(cand, f, ensure_ascii=False, indent=1)

    if not args.run_global:
        print("\n打不开清单：")
        for r in cand:
            print(f"  {r['status']:>4} len={r['textLen']:>4} {r['name'][:20]:22s} {r['url'][:56]:58s} | {r['title'][:28]}")
        return

    print("\n全球确认中…", flush=True)
    verdicts = global_check(list(origins))
    with open(GVERDICT, "w", encoding="utf-8") as f:
        json.dump(verdicts, f, ensure_ascii=False, indent=1)

    dead = [r for r in cand if verdicts.get(f"{urllib.parse.urlsplit(r['url']).scheme}://{urllib.parse.urlsplit(r['url']).netloc}") in ("unreachable", "server-dead")]
    blocked = [r for r in cand if verdicts.get(f"{urllib.parse.urlsplit(r['url']).scheme}://{urllib.parse.urlsplit(r['url']).netloc}") == "alive"]

    print(f"\n=== 真死（全球不可达）{len(dead)} ===")
    for r in dead:
        o = f"{urllib.parse.urlsplit(r['url']).scheme}://{urllib.parse.urlsplit(r['url']).netloc}"
        print(f"  {verdicts.get(o):12s} {r['name'][:20]:22s} {r['url'][:54]}")
    print(f"\n=== 被墙（全球可达，国内打不开）{len(blocked)} ===")
    for r in blocked:
        print(f"  {r['name'][:20]:22s} {r['url'][:54]}")


if __name__ == "__main__":
    main()
