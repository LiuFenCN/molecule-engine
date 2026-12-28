#!/usr/bin/env python3
"""用系统标准 Firefox 无头截图做真实渲染测试。

Firefox 自带 `--screenshot` 在 load 事件后立刻截图，而 SPA 的接口数据是异步加载的，
会截到 loading 屏。这里启动一个仅监听 127.0.0.1 的本地测试代理：转发目标站点请求，
并在 HTML 末尾注入一张延迟 4 秒返回的 1px 图片，让 load 事件等到 SPA 渲染完成后再截图。
"""
import base64
import http.server
import os
import shutil
import socketserver
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

FF = r"D:/Program Files/Mozilla Firefox/firefox.exe"
OUT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "test-results", "cross-browser"))
os.makedirs(OUT, exist_ok=True)
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:163.0) Gecko/20100101 Firefox/163.0"
PNG_1X1 = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")

PAGES = [
    ("blog-home", "blog.cathi.cn", "/", True),
    ("blog-article", "blog.cathi.cn", "/blog/article/markdown-test", True),
    ("blog-404", "blog.cathi.cn", "/blog/article/not-exist-xyz", False),
    ("nav-home", "link.cathi.cn", "/", True),
    ("forum-home", "bbs2.cathi.cn", "/", True),
    ("forum-topic", "bbs2.cathi.cn", "/d/237", True),
]


class ProxyHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        if self.path.startswith("/__delay"):
            time.sleep(8.0)
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(PNG_1X1)))
            self.end_headers()
            self.wfile.write(PNG_1X1)
            return
        host = self.server.target_host
        url = "https://" + host + self.path
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity", "Accept": "*/*"})
        try:
            ctx = ssl._create_unverified_context()
            resp = urllib.request.urlopen(req, timeout=25, context=ctx)
            status = resp.status
            headers = resp.headers
            data = resp.read()
        except urllib.error.HTTPError as e:
            status = e.code
            headers = e.headers
            data = e.read()
        except Exception as e:
            self.send_response(502)
            self.end_headers()
            self.wfile.write(str(e).encode())
            return
        ctype = headers.get("Content-Type", "application/octet-stream")
        if "text/html" in ctype:
            text = data.decode("utf-8", errors="replace")
            inject = '<img src="/__delay" alt="" width="1" height="1" style="position:absolute;left:-9999px">'
            if "</body>" in text:
                text = text.replace("</body>", inject + "</body>", 1)
            else:
                text += inject
            data = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


def start_proxy(host):
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), ProxyHandler)
    srv.daemon_threads = True
    srv.target_host = host
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def run_screenshot(shot, size, target):
    for attempt in range(3):
        profile = tempfile.mkdtemp(prefix="ff-cli-")
        with open(os.path.join(profile, "user.js"), "w", encoding="utf-8") as f:
            f.write('user_pref("browser.shell.checkDefaultBrowser", false);\n')
            f.write('user_pref("datareporting.policy.dataSubmissionEnabled", false);\n')
            f.write('user_pref("toolkit.telemetry.enabled", false);\n')
            f.write('user_pref("browser.startup.homepage_override.mstone", "ignore");\n')
        if os.path.exists(shot):
            os.remove(shot)
        try:
            subprocess.run(
                [FF, "--headless", "--no-remote", "--profile", profile, "--window-size", size, "--screenshot", shot, target],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=75,
            )
        except subprocess.TimeoutExpired:
            pass
        deadline = time.time() + 8
        while time.time() < deadline and not os.path.exists(shot):
            time.sleep(0.25)
        ok = os.path.exists(shot) and os.path.getsize(shot) > 0
        shutil.rmtree(profile, ignore_errors=True)
        if ok:
            return os.path.getsize(shot)
        time.sleep(1.5)
    return os.path.getsize(shot) if os.path.exists(shot) else 0


def main():
    proxies = {}
    try:
        for name, host, path, mobile in PAGES:
            if host not in proxies:
                proxies[host] = start_proxy(host)
            srv, port = proxies[host]
            for vp, size in [("desktop", "1440,900"), ("mobile", "390,844")]:
                if vp == "mobile" and not mobile:
                    continue
                target = f"http://127.0.0.1:{port}{path}"
                shot = os.path.join(OUT, f"firefox-{name}-{vp}.png")
                size_bytes = run_screenshot(shot, size, target)
                print(f"[firefox] {name}/{vp} screenshot={shot} bytes={size_bytes}")
    finally:
        for srv, _ in proxies.values():
            srv.shutdown()


if __name__ == "__main__":
    main()