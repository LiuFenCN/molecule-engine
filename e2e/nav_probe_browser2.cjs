// 浏览器验证 v2：容忍重定向打断 / 上下文销毁
// v1 用 waitUntil:'domcontentloaded' 时，凡是有 JS 跳转的站都会抛
// "Navigation is interrupted" 或 "Execution context was destroyed"，
// 看起来像失败，其实站是好的（sketchfab / notion / figma 都这样）。
// v2 改成 commit + 手动等待 + evaluate 重试，最后按 page.url() 与 title 判活。
const path = require('path');
const fs = require('fs');
const root = 'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules';
const { chromium } = require(path.join(root, 'playwright'));
const EXE = 'D:/Users/79281/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const IN = process.argv[2];
const OUT = process.argv[3];
const CONC = Number(process.env.CONC || 8);
const TIMEOUT = Number(process.env.NAV_TIMEOUT || 25000);

// WAF / 人机验证挑战页 —— 真人打开能过，不算死站
const CHALLENGE =
  /just a moment|attention required|请稍候|安全验证|安全检查|滑动验证|verify you are human|checking your browser|ddos|cloudflare|访问验证|人机验证/i;

(async () => {
  const targets = JSON.parse(fs.readFileSync(IN, 'utf8'));
  console.log('重验', targets.length, '并发', CONC);

  const b = await chromium.launch({
    executablePath: EXE,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });

  const results = [];
  let idx = 0;
  const t0 = Date.now();

  async function worker() {
    const ctx = await b.newContext({ userAgent: UA, viewport: { width: 1280, height: 800 } });
    await ctx.route('**/*', (route) => {
      const t = route.request().resourceType();
      if (t === 'image' || t === 'media' || t === 'font') return route.abort();
      return route.continue();
    });
    const page = await ctx.newPage();

    while (idx < targets.length) {
      const item = targets[idx++];
      const rec = { id: item.id, name: item.name, url: item.url, status: 0, finalUrl: '', title: '', textLen: 0, htmlLen: 0, challenge: false, err: null };

      try {
        const resp = await page.goto(item.url, { waitUntil: 'commit', timeout: TIMEOUT });
        rec.status = resp ? resp.status() : 0;
      } catch (e) {
        rec.err = String(e.message || e).slice(0, 60);
      }

      // 给 JS 跳转/渲染留时间，然后最多重试 3 次读页面（上下文可能被跳转销毁）
      await page.waitForTimeout(2500);
      let info = null;
      for (let i = 0; i < 3 && !info; i++) {
        try {
          info = await page.evaluate(() => ({
            url: location.href,
            title: document.title || '',
            text: (document.body ? document.body.innerText : '').slice(0, 800),
            htmlLen: document.documentElement ? document.documentElement.innerHTML.length : 0,
          }));
        } catch {
          await page.waitForTimeout(1200);
        }
      }

      if (info) {
        rec.finalUrl = info.url;
        rec.title = info.title.slice(0, 80);
        rec.textLen = info.text.replace(/\s/g, '').length;
        rec.htmlLen = info.htmlLen;
        rec.challenge = CHALLENGE.test(info.title + ' ' + info.text.slice(0, 300));
        rec.err = null; // 拿到页面就不算错
      }

      results.push(rec);
      if (results.length % 20 === 0) console.log(`  ${results.length}/${targets.length} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    await ctx.close();
  }

  await Promise.all(Array.from({ length: Math.min(CONC, targets.length) }, worker));
  await b.close();
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));

  console.log(`\n完成 ${results.length}`);
  const bad = results.filter((r) => !r.err && !r.challenge && (r.status >= 400 || r.textLen < 25));
  const err = results.filter((r) => r.err);
  console.log(`仍报错 ${err.length} / 明确可疑 ${bad.length}`);
  for (const r of bad) console.log(`  ${r.status} len=${r.textLen} ${r.name.slice(0, 18)} ${r.url.slice(0, 48)} | ${r.title.slice(0, 30)}`);
})();
