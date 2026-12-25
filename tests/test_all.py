from playwright.sync_api import sync_playwright
import os
out = "f:\\work\\web\\blogyinqin\\tests\\screenshots"
os.makedirs(out, exist_ok=True)
with sync_playwright() as p:
    for name, url in [
        ("home", "http://127.0.0.1:3000/"),
        ("articles", "http://127.0.0.1:3000/articles/"),
        ("login", "http://127.0.0.1:3000/login/"),
        ("admin", "http://127.0.0.1:3000/admin"),
        ("rss", "http://127.0.0.1:3000/rss.xml"),
        ("welcome", "http://127.0.0.1:3000/article/welcome/"),
    ]:
        b = p.chromium.launch(headless=True)
        pg = b.new_page(viewport={"width": 1920, "height": 1080})
        pg.goto(url, wait_until="networkidle")
        pg.wait_for_timeout(500)
        if name == "rss":
            html = pg.content()
            with open(f"{out}/{name}.txt", "w") as f: f.write(html[:500])
            print(f"{name}: {url} => {len(html)} chars")
        else:
            pg.screenshot(path=f"{out}/{name}.png", full_page=True)
            print(f"{name}: {url} => screenshot saved")
        b.close()
print("Done")
