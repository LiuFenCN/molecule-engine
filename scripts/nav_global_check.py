#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""用 check-host.net 的全球节点做「站点是否真实存在」的判定。

为什么需要它（比 curl / 本机浏览器更可靠）：
  · 本机直连测不出「被墙」的站（ChatGPT、pixiv 会全超时，但站是好的）
  · 本机也可能因为 DNS 污染 / 线路问题误判
  · 全球节点同时测：被墙的站「国外能通」→ 保留；真死的站「全球都不通」→ 删除

判据：
  · 任一节点拿到 2xx/3xx/401/403/429/451 → 站活着（403 是反爬，不删）
  · 全部节点超时 / 连接重置 / DNS 失败 → 全球不可达 → 删除候选
  · 全部节点都是 5xx（500/502/503/521/522/523/524）→ 源站挂了 → 删除候选

用法：
    python scripts/nav_global_check.py                # 全量（断点续跑）
    python scripts/nav_global_check.py --limit 50     # 只测前 50 个域名
"""
import argparse
import json
import os
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "public", "navcathi", "index", "all.json")
OUT = os.path.join(ROOT, "_tmp_global_check.json")
API = "https://check-host.net"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

SERVER_DEAD = {500, 502, 503, 521, 522, 523, 524, 525, 526, 527, 530}


def http_json(url, timeout=25, retries=2):
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": UA})
            with OPENER.open(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8", "ignore"))
        except Exception:
            if i == retries:
                return None
            time.sleep(2 + i * 2)


def submit(host, nodes=4):
    d = http_json(f"{API}/check-http?host={urllib.parse.quote(host, safe='')}&max_nodes={nodes}")
    if isinstance(d, dict):
        return d.get("request_id")
    return None


def fetch(rid):
    return http_json(f"{API}/check-result/{rid}")


def classify(result):
    """-> (verdict, codes, failed_nodes)"""
    if not isinstance(result, dict) or not result:
        return "unknown", [], 0
    codes, ok_nodes, bad_nodes = [], 0, 0
    for node, val in result.items():
        if not isinstance(val, list) or not val:
            continue
        e = val[0] if isinstance(val[0], list) else None
        if not e:
            bad_nodes += 1
            continue
        if e[0] == 1:
            ok_nodes += 1
            if len(e) > 3 and str(e[3]).isdigit():
                codes.append(int(e[3]))
        else:
            bad_nodes += 1
    if ok_nodes == 0:
        return "unreachable", codes, bad_nodes
    good = [c for c in codes if c < 500 or c in (401, 403, 429, 451)]
    if good:
        return "alive", codes, bad_nodes
    if codes and all(c in SERVER_DEAD for c in codes):
        return "server-dead", codes, bad_nodes
    return "alive", codes, bad_nodes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--nodes", type=int, default=4)
    args = ap.parse_args()

    with open(DATA, encoding="utf-8") as f:
        doc = json.load(f)
    links = [l for l in doc["data"]["link"] if l.get("type") == "icon"]

    origins = {}
    for l in links:
        u = str(l.get("url") or "")
        if not u.startswith("http"):
            continue
        sp = urllib.parse.urlsplit(u)
        origins.setdefault(f"{sp.scheme}://{sp.netloc}", []).append(l)

    state = {}
    if os.path.isfile(OUT):
        with open(OUT, encoding="utf-8") as f:
            state = json.load(f)
    done = state.get("results", {})
    pending = state.get("pending", {})

    todo = [o for o in origins if o not in done]
    if args.limit:
        todo = todo[: args.limit]
    print(f"域名 {len(origins)} / 已完成 {len(done)} / 本轮 {len(todo)}", flush=True)

    # 提交（限速，避免被 check-host 封）
    t0 = time.time()
    for i, origin in enumerate(todo, 1):
        rid = submit(origin, args.nodes)
        if rid:
            pending[origin] = rid
        else:
            done[origin] = {"verdict": "unknown", "codes": [], "bad_nodes": 0, "note": "submit-failed"}
        if i % 10 == 0:
            print(f"  提交 {i}/{len(todo)} {time.time()-t0:.0f}s", flush=True)
            time.sleep(3)
        else:
            time.sleep(1.1)

    print(f"提交完成，开始收结果（pending {len(pending)}）", flush=True)

    # 收结果
    for round_i in range(6):
        left = {}
        for origin, rid in list(pending.items()):
            res = fetch(rid)
            if res is None:
                left[origin] = rid
                continue
            if any(v is None for v in res.values()):
                # 部分节点还没回，等下一轮
                left[origin] = rid
                verdict, codes, bad = classify({k: v for k, v in res.items() if v is not None})
                if verdict != "unknown":
                    done[origin] = {"verdict": verdict, "codes": codes, "bad_nodes": bad, "partial": True}
                continue
            verdict, codes, bad = classify(res)
            done[origin] = {"verdict": verdict, "codes": codes, "bad_nodes": bad}
        pending = left
        with open(OUT, "w", encoding="utf-8") as f:
            json.dump({"results": done, "pending": pending,
                       "updated": time.strftime("%Y-%m-%d %H:%M:%S")}, f, ensure_ascii=False)
        print(f"  轮 {round_i+1}: 完成 {len(done)} / 待回 {len(pending)}", flush=True)
        if not pending:
            break
        time.sleep(12)

    from collections import Counter

    c = Counter(v["verdict"] for v in done.values())
    print("\n判定分布:", c.most_common(), flush=True)
    dead = [(o, v) for o, v in done.items() if v["verdict"] in ("unreachable", "server-dead")]
    print(f"\n疑似死亡域名 {len(dead)}：", flush=True)
    for o, v in sorted(dead)[:60]:
        names = "/".join(l.get("name", "") for l in origins[o][:2])
        print(f"  {v['verdict']:12s} {o[:46]:48s} {names[:24]}", flush=True)
    print(f"\n报告 → {OUT}")


if __name__ == "__main__":
    main()
