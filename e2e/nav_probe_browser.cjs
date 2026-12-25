// 用真实浏览器验证「点开到底能不能用」——curl 的 403/404 常常是 UA/反爬误判，
// 但反过来 curl 200 也可能是空壳。这里只看浏览器实际渲染出来的东西。
// 用法: node e2e/nav_probe_browser.cjs [输入json] [输出json]
const path = require('path');
const fs = require('fs');
const root = 'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules';
const { chromium } = require(path.join(root, 'playwright'));
const EXE = 'D:/Users/79281/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const IN = process.argv[2] || '_tmp_browser_candidates.json';
const OUT = process.argv[3] || '_tmp_browser_result.json';
const CONC = Number(process.env.CONC || 6);
const TIMEOUT = Number(process.env.NAV_TIMEOUT || 20000);

// 明显是错误页/停放的文本特征
const BAD_TEXT = /404|not found|页面不存在|找不到页面|无法访问|站点已关闭|域名已过期|已停止访问|该网页无法正常运作/i;

(async () => {
  const targets = JSON.parse(fs.readFileSync(IN, 'utf8'));
  console.log('候选', targets.length, '并发', CONC);

  const b = await chromium.launch({
    executablePath: EXE,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });

  const results = [];
  let idx = 0;
  const t0 = Date.now();

  async function worker() {
    const ctx = await b.newContext({ userAgent: UA, viewport: { width: 1280, height: 800 } });
    // 拦掉重资源，只关心 HTML 是否可用
    await ctx.route('**/*', (route) => {
      const t = route.request().resourceType();
      if (t === 'image' || t === 'media' || t === 'font') return route.abort();
      return route.continue();
    });
    const page = await ctx.newPage();
    while (idx < targets.length) {
      const item = targets[idx++];
      const rec = { id: item.id, name: item.name, url: item.url };
      try {
        const resp = await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
        await page.waitForTimeout(1200);
        const info = await page.evaluate(() => ({
          title: document.title || '',
          url: location.href,
          text: (document.body ? document.body.innerText : '').slice(0, 1200),
          htmlLen: document.documentElement.innerHTML.length,
        }));
        rec.status = resp ? resp.status() : 0;
        rec.finalUrl = info.url;
        rec.title = info.title.slice(0, 80);
        rec.textLen = info.text.replace(/\s/g, '').length;
        rec.htmlLen = info.htmlLen;
        rec.badText = BAD_TEXT.test(info.title + ' ' + info.text.slice(0, 400));
        rec.err = null;
      } catch (e) {
        rec.status = 0;
        rec.err = String(e.message || e).slice(0, 90);
      }
      results.push(rec);
      if (results.length % 20 === 0) {
        console.log(`  ${results.length}/${targets.length} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
      }
    }
    await ctx.close();
  }

  await Promise.all(Array.from({ length: Math.min(CONC, targets.length) }, worker));
  await b.close();

  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  const dead = results.filter(
    (r) => r.err || (r.status >= 400 && r.status < 500) || (r.status >= 500) || r.textLen < 20,
  );
  console.log(`\n完成 ${results.length}，可疑 ${dead.length} → ${OUT}`);
  for (const r of dead.slice(0, 40)) {
    console.log(`  ${String(r.status).padEnd(4)} ${(r.textLen ?? 0).toString().padEnd(5)} ${r.name.slice(0, 20).padEnd(22)} ${r.url.slice(0, 52)} ${r.err || ''}`);
  }
})();
