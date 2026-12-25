#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
navcathi 站点连通性测试 / 清理工具
==================================
navcathi 是预编译的 SPA，其设置界面源码不在本工作区，无法直接在 React 设置页内嵌
"连通性测试"。本工具作为独立本地服务，直接读写 navcathi 的数据文件
(public/navcathi/index/all.json)，提供等价的"导入站点连通性测试 + 一键/单个清除"能力：

  * 列出所有带网址的书签，逐站 HEAD/GET 探测可达性（并发、超时、重试）。
  * 标出不可达站点，支持「单个清除」与「一键清除不可达」。
  * 清除前自动备份 all.json；仅删除图标条目，空分组自动清理。

用法：
  python navcathi_connectivity.py                 # 默认 http://127.0.0.1:8787
  python navcathi_connectivity.py --port 9000
  python navcathi_connectivity.py --alljson "路径/all.json"

浏览器打开对应地址即可使用界面；也可纯命令行：
  python navcathi_connectivity.py --cli-check     # 仅测试并打印报告
  python navcathi_connectivity.py --cli-check --clear   # 测试后清除不可达
"""
import argparse
import json
import os
import shutil
import threading
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DEFAULT_ALL = r"F:\work\web\blogyinqin\public\navcathi\index\all.json"
TIMEOUT = 8.0
WORKERS = 24
RETRIES = 1

# ----------------------------- 数据访问 -----------------------------
_lock = threading.Lock()
_state = {
    "testing": False,
    "done": 0,
    "total": 0,
    "results": {},   # id -> "ok" | "fail"
}

def load_all(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)

def save_all(path, data):
    backup = path + ".bak-" + __import__("time").strftime("%Y%m%d-%H%M%S")
    shutil.copy2(path, backup)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    return backup

def collect_sites(all_data):
    """返回 [{id,name,url,group}] 与 group 名称映射。"""
    link = all_data["data"]["link"]
    gname = {g["id"]: g.get("name", "") for g in link if g.get("type") == "pageGroup"}
    sites = []
    for it in link:
        if it.get("type") != "icon":
            continue
        url = it.get("url", "")
        if not url or not (url.startswith("http://") or url.startswith("https://")):
            continue
        sites.append({
            "id": it.get("id"),
            "name": it.get("name", ""),
            "url": url,
            "group": gname.get(it.get("pageGroup"), ""),
            "desc": it.get("desc", ""),
        })
    return sites

def test_one(url):
    last_err = "error"
    for _ in range(RETRIES + 1):
        try:
            req = urllib.request.Request(
                url, method="HEAD",
                headers={"User-Agent": "Mozilla/5.0 (navcathi-connectivity-check)"},
            )
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                # HEAD 不支持时退回 GET（仅读头）
                if r.status < 400:
                    return "ok"
                # 405 Method Not Allowed -> 用 GET 重试一次
                if r.status == 405:
                    req.method = "GET"
                    with urllib.request.urlopen(req, timeout=TIMEOUT) as r2:
                        return "ok" if r2.status < 400 else "fail"
                return "fail"
        except urllib.error.HTTPError as e:
            if e.code == 405:
                try:
                    req2 = urllib.request.Request(
                        url, method="GET",
                        headers={"User-Agent": "Mozilla/5.0 (navcathi-connectivity-check)"},
                    )
                    with urllib.request.urlopen(req2, timeout=TIMEOUT) as r2:
                        return "ok" if r2.status < 400 else "fail"
                except Exception:
                    return "fail"
            last_err = "http%d" % e.code
            # 客户端错误（4xx）通常不可达
            return "fail"
        except urllib.error.URLError as e:
            last_err = "unreachable"  # DNS/连接/超时
        except Exception as e:
            last_err = type(e).__name__
    return "fail"

def run_test(all_path, site_ids):
    sites = collect_sites(load_all(all_path))
    id_to_url = {s["id"]: s["url"] for s in sites}
    targets = [i for i in site_ids if i in id_to_url]
    with _lock:
        _state["testing"] = True
        _state["done"] = 0
        _state["total"] = len(targets)
        _state["results"] = {}
    def worker(sid):
        res = test_one(id_to_url[sid])
        with _lock:
            _state["results"][sid] = res
            _state["done"] += 1
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        list(ex.map(worker, targets))
    with _lock:
        _state["testing"] = False

def clear_sites(all_path, ids):
    """删除指定图标条目；清理因此变空的 pageGroup。返回 (保留数, 删除数, 备份路径)。"""
    data = load_all(all_path)
    link = data["data"]["link"]
    idset = set(ids)
    before = len(link)
    kept = [it for it in link if not (it.get("type") == "icon" and it.get("id") in idset)]
    removed_icon_ids = {it.get("id") for it in link if it.get("type") == "icon" and it.get("id") in idset}
    # 计算剩余每个 pageGroup 的子项数
    remaining_children = {}
    for it in kept:
        if it.get("type") == "icon" and it.get("pageGroup"):
            remaining_children[it["pageGroup"]] = remaining_children.get(it["pageGroup"], 0) + 1
    # 删除没有子项且不在「保留名单」的 pageGroup（避免误删仍含图标的分组）
    base_groups = {it.get("id") for it in link if it.get("type") == "pageGroup"}
    kept2 = []
    for it in kept:
        if it.get("type") == "pageGroup":
            pid = it.get("id")
            # 若原属 base 分组（导入前就存在）且无子项，也清理
            if remaining_children.get(pid, 0) == 0:
                continue  # 变空，移除
        kept2.append(it)
    data["data"]["link"] = kept2
    backup = save_all(all_path, data)
    return len(kept2), before - len(kept2), backup

# ----------------------------- HTTP 服务 -----------------------------
HTML = r'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>navcathi 站点连通性测试</title>
<style>
  :root{ --bg:#0f1320; --panel:#171c2e; --line:#2a3150; --txt:#e6e9f2; --muted:#9aa3c0;
         --ok:#3ecf8e; --fail:#ff6b6b; --acc:#5b8cff; --warn:#ffb454; }
  *{box-sizing:border-box}
  body{margin:0;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--txt);padding:24px}
  h1{font-size:20px;margin:0 0 4px}
  .sub{color:var(--muted);font-size:13px;margin-bottom:18px}
  .bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
  button{background:var(--acc);color:#fff;border:0;border-radius:8px;padding:9px 16px;font-size:14px;cursor:pointer}
  button.ghost{background:transparent;border:1px solid var(--line);color:var(--txt)}
  button.danger{background:var(--fail)}
  button:disabled{opacity:.5;cursor:not-allowed}
  .stat{display:flex;gap:18px;margin-left:auto;font-size:13px;color:var(--muted)}
  .stat b{color:var(--txt);font-size:15px}
  .ok{color:var(--ok)} .fail{color:var(--fail)} .pend{color:var(--warn)}
  table{width:100%;border-collapse:collapse;background:var(--panel);border-radius:10px;overflow:hidden}
  th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);font-size:13px;vertical-align:middle}
  th{color:var(--muted);font-weight:600;background:#131829}
  tr.failrow td{background:rgba(255,107,107,.08)}
  td.name{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  td.url{max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
  a{color:var(--acc);text-decoration:none}
  .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}
  .pill.ok{background:rgba(62,207,142,.15);color:var(--ok)}
  .pill.fail{background:rgba(255,107,107,.15);color:var(--fail)}
  .pill.pend{background:rgba(255,180,84,.15);color:var(--warn)}
  .mini{padding:4px 10px;font-size:12px}
  .empty{text-align:center;color:var(--muted);padding:40px}
  .filter{display:flex;gap:8px;align-items:center;font-size:13px;color:var(--muted)}
  input[type=text]{background:#0c1020;border:1px solid var(--line);color:var(--txt);border-radius:6px;padding:6px 10px;font-size:13px}
  #overlay{position:fixed;inset:0;background:rgba(0,0,0,.45);display:none;align-items:center;justify-content:center;z-index:9}
  #overlay .box{background:var(--panel);padding:22px 26px;border-radius:12px;border:1px solid var(--line)}
</style>
</head>
<body>
  <h1>navcathi 站点连通性测试</h1>
  <div class="sub">检测导入站点的可达性，列出不可达项并支持一键 / 单个清除。数据直接读写 <code>all.json</code>。</div>
  <div class="bar">
    <button id="testBtn" onclick="startTest()">测试连通性</button>
    <button id="clearAllBtn" class="danger" onclick="clearAll()" disabled>一键清除不可达</button>
    <div class="filter">筛选 <input type="text" id="q" oninput="render()" placeholder="名称 / 网址 / 分组"></div>
    <div class="stat">
      总计 <b id="cTotal">0</b> ·
      可达 <b class="ok" id="cOk">0</b> ·
      不可达 <b class="fail" id="cFail">0</b> ·
      <span id="cState"></span>
    </div>
  </div>
  <table>
    <thead><tr><th style="width:36px"></th><th>名称</th><th>分组</th><th>网址</th><th style="width:90px">状态</th><th style="width:80px">操作</th></tr></thead>
    <tbody id="rows"><tr><td colspan="6" class="empty">加载中…</td></tr></tbody>
  </table>

  <div id="overlay"><div class="box" id="ovtext">处理中…</div></div>

<script>
let SITES = [], STATUS = {}, testing = false, timer = null;

async function api(path, opt){ const r = await fetch(path, opt); return await r.json(); }

async function load(){
  const data = await api('/api/sites');
  SITES = data.sites;
  STATUS = data.results || {};
  render();
}

async function startTest(){
  document.getElementById('testBtn').disabled = true;
  document.getElementById('clearAllBtn').disabled = true;
  await api('/api/test', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'});
  poll();
}

function poll(){
  timer = setInterval(async ()=>{
    const s = await api('/api/status');
    STATUS = s.results || {};
    testing = s.testing;
    render();
    if(!s.testing){ clearInterval(timer); document.getElementById('testBtn').disabled=false; updateClearBtn(); }
  }, 800);
}

function statusOf(id){ if(STATUS[id]==='ok') return 'ok'; if(STATUS[id]==='fail') return 'fail'; return testing?'pend':''; }

function render(){
  const q = (document.getElementById('q').value||'').toLowerCase();
  let rows='', ok=0, fail=0, pend=0;
  const fails=[];
  for(const s of SITES){
    const st = statusOf(s.id);
    if(st==='ok') ok++; else if(st==='fail'){ fail++; fails.push(s.id); } else if(st==='pend') pend++;
    if(q && !(s.name.toLowerCase().includes(q)||s.url.toLowerCase().includes(q)||(s.group||'').toLowerCase().includes(q))) continue;
    const pill = st==='ok'?'<span class="pill ok">可达</span>':st==='fail'?'<span class="pill fail">不可达</span>':st==='pend'?'<span class="pill pend">测试中</span>':'<span class="pill">未测</span>';
    const op = st==='fail'?`<button class="mini ghost" onclick="clearOne('${s.id}')">清除</button>`:'';
    rows += `<tr class="${st==='fail'?'failrow':''}"><td></td><td class="name" title="${esc(s.name)}">${esc(s.name)}</td><td>${esc(s.group||'—')}</td><td class="url"><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a></td><td>${pill}</td><td>${op}</td></tr>`;
  }
  document.getElementById('rows').innerHTML = rows || '<tr><td colspan="6" class="empty">无匹配站点</td></tr>';
  document.getElementById('cTotal').textContent = SITES.length;
  document.getElementById('cOk').textContent = ok;
  document.getElementById('cFail').textContent = fail;
  document.getElementById('cState').innerHTML = testing?`<span class="pend">测试中 ${ok+fail}/${SITES.length}</span>`:'';
  window.__fails = fails;
}

function updateClearBtn(){ document.getElementById('clearAllBtn').disabled = !(window.__fails&&window.__fails.length); }

async function clearAll(){
  if(!window.__fails||!window.__fails.length) return;
  if(!confirm(`确认清除 ${window.__fails.length} 个不可达站点？操作前会自动备份 all.json。`)) return;
  overlay('清除中…');
  const r = await api('/api/clear', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ids:window.__fails})});
  overlay(`已清除 ${r.removed} 项，备份：${r.backup.split('\\').pop()}`, true);
  await load();
}

async function clearOne(id){
  overlay('清除中…');
  const r = await api('/api/clear', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ids:[id]})});
  overlay(`已清除 ${r.removed} 项，备份：${r.backup.split('\\').pop()}`, true);
  await load();
}

function overlay(txt, autohide){ const o=document.getElementById('overlay'); document.getElementById('ovtext').textContent=txt; o.style.display='flex'; if(autohide) setTimeout(()=>o.style.display='none', 1600); }
function esc(s){ return (s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

load();
</script>
</body>
</html>'''

class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/" or self.path == "/index.html":
            self._send(200, HTML, "text/html; charset=utf-8")
        elif self.path == "/api/sites":
            data = load_all(ALL_PATH)
            sites = collect_sites(data)
            with _lock:
                results = dict(_state["results"])
            self._send(200, json.dumps({"sites": sites, "results": results}, ensure_ascii=False))
        elif self.path == "/api/status":
            with _lock:
                st = dict(_state)
            self._send(200, json.dumps(st, ensure_ascii=False))
        else:
            self._send(404, '{"error":"not found"}')

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            payload = json.loads(raw or b"{}")
        except Exception:
            payload = {}
        if self.path == "/api/test":
            sites = collect_sites(load_all(ALL_PATH))
            ids = payload.get("ids") or [s["id"] for s in sites]
            threading.Thread(target=run_test, args=(ALL_PATH, ids), daemon=True).start()
            self._send(200, '{"started":true}')
        elif self.path == "/api/clear":
            ids = payload.get("ids", [])
            kept, removed, backup = clear_sites(ALL_PATH, ids)
            self._send(200, json.dumps({"kept": kept, "removed": removed, "backup": backup}, ensure_ascii=False))
        else:
            self._send(404, '{"error":"not found"}')

    def log_message(self, *a):
        pass

ALL_PATH = DEFAULT_ALL

def cli_check(all_path, do_clear):
    sites = collect_sites(load_all(all_path))
    print(f"共 {len(sites)} 个带网址的书签，开始探测…")
    results = {}
    def w(s):
        results[s["id"]] = test_one(s["url"])
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        list(ex.map(w, sites))
    ok = sum(1 for v in results.values() if v == "ok")
    fail = len(results) - ok
    print(f"可达 {ok} / 不可达 {fail}")
    if fail:
        print("— 不可达站点 —")
        for s in sites:
            if results.get(s["id"]) != "ok":
                print(f"  [x] {s['name']}  <{s['url']}>  ({s['group']})")
    if do_clear and fail:
        ids = [s["id"] for s in sites if results.get(s["id"]) != "ok"]
        kept, removed, backup = clear_sites(all_path, ids)
        print(f"已清除 {removed} 项，备份：{backup}")

def main():
    global ALL_PATH
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--alljson", default=DEFAULT_ALL)
    ap.add_argument("--cli-check", action="store_true", help="仅命令行测试")
    ap.add_argument("--clear", action="store_true", help="配合 --cli-check 清除不可达")
    args = ap.parse_args()
    ALL_PATH = args.alljson
    if args.cli_check:
        cli_check(ALL_PATH, args.clear)
        return
    print(f"navcathi 连通性测试已启动： http://127.0.0.1:{args.port}/")
    print(f"数据文件： {ALL_PATH}")
    print("按 Ctrl+C 停止。")
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")

if __name__ == "__main__":
    main()
