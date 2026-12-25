/**
 * 用真实浏览器去站点上把 favicon 捞回来（后端 HTTP 抓不到的那些站）。
 *
 * 为什么需要它：后端 `/api/favicon` 用普通 HTTP 客户端抓，很多大站会
 *   · 用 JS 动态插入 <link rel=icon>（HTML 里没有，只有渲染后才出现）
 *   · 对非浏览器 UA 直接返回 403 / CF 挑战页
 * 于是抓不到真图标，落到 icon.horse 的灰底字母占位图。
 * 这里用 Chromium 真渲染一遍，从 DOM 里读真实 icon URL，再用页面上下文下载。
 *
 * 用法：node e2e/_grab_favicons.cjs <输入清单.json> <输出目录>
 */
const path = require('path');
const fs = require('fs');
const root = 'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules';
const { chromium } = require(path.join(root, 'playwright'));
const EXE = 'D:/Users/79281/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe';

const IN = process.argv[2];
const OUT = process.argv[3];
const CONC = Number(process.env.CONC || 3);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const list = JSON.parse(fs.readFileSync(IN, 'utf8'));
  const results = [];

  const browser = await chromium.launch({
    executablePath: EXE,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server'],
  });

  async function one(item) {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
      ignoreHTTPSErrors: true,
    });
    const page = await ctx.newPage();
    const rec = { id: item.id, name: item.name, url: item.url, ok: false, why: '', file: '', bytes: 0 };
    try {
      await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(2500);
      // 从 DOM 里挑最好的 icon：apple-touch-icon（通常 180×180）优先，其次尺寸大的
      const candidates = await page.evaluate(() => {
        const out = [];
        document.querySelectorAll('link[rel]').forEach((l) => {
          const rel = (l.getAttribute('rel') || '').toLowerCase();
          if (!/icon|apple-touch/.test(rel)) return;
          const href = l.getAttribute('href');
          if (!href) return;
          let abs;
          try {
            abs = new URL(href, location.href).href;
          } catch {
            return;
          }
          out.push({ href: abs, rel, sizes: l.getAttribute('sizes') || '', type: l.getAttribute('type') || '' });
        });
        const score = (c) => {
          let s = 0;
          const m = /(\d+)x(\d+)/.exec(c.sizes || '');
          if (m) s += Number(m[1]);
          if (/apple-touch/.test(c.rel)) s += 200;
          if (/svg/.test(c.type) || /\.svg/.test(c.href)) s += 60;
          return s;
        };
        return out.sort((a, b) => score(b) - score(a)).slice(0, 5);
      });
      // 补上最常见的两个约定路径
      const origin = new URL(item.url).origin;
      candidates.push({ href: origin + '/apple-touch-icon.png', rel: 'auto', sizes: '', type: '' });
      candidates.push({ href: origin + '/favicon.ico', rel: 'auto', sizes: '', type: '' });

      for (const c of candidates) {
        const got = await page
          .evaluate(async (href) => {
            try {
              const r = await fetch(href, { credentials: 'omit' });
              if (!r.ok) return null;
              const b = await r.blob();
              if (b.size < 120 || b.size > 400 * 1024) return null;
              const buf = await b.arrayBuffer();
              let bin = '';
              const u8 = new Uint8Array(buf);
              for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
              return { b64: btoa(bin), type: r.headers.get('content-type') || '' };
            } catch {
              return null;
            }
          }, c.href)
          .catch(() => null);
        if (got) {
          rec.ok = true;
          rec.why = c.href;
          rec.b64 = got.b64;
          rec.bytes = Math.floor((got.b64.length * 3) / 4);
          break;
        }
      }
      if (!rec.ok) rec.why = 'no-icon-found';
    } catch (e) {
      rec.why = 'goto-fail:' + String(e).slice(0, 40);
    }
    await ctx.close();
    if (rec.ok) {
      const f = path.join(OUT, item.id + '.bin');
      fs.writeFileSync(f, Buffer.from(rec.b64, 'base64'));
      rec.file = item.id + '.bin';
      delete rec.b64;
    }
    console.log(`${rec.ok ? 'OK  ' : 'FAIL'} ${item.name} | ${rec.ok ? rec.why.slice(0, 60) : rec.why}`);
    return rec;
  }

  // 简单并发池
  let idx = 0;
  async function worker() {
    while (idx < list.length) {
      const i = idx++;
      results[i] = await one(list[i]);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(results, null, 1));
  console.log(`\ndone: ok=${results.filter((r) => r.ok).length} / ${results.length}`);
})();
