const path = require('path');
const root = 'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules';
const { chromium } = require(path.join(root, 'playwright'));
const EXE = 'D:/Users/79281/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

(async () => {
  const b = await chromium.launch({
    executablePath: EXE,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  const p = await b.newPage({ viewport: { width: 1600, height: 900 }, userAgent: UA });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', e => errs.push('PAGEERR ' + e.message));

  await p.goto(process.env.NAV_URL || 'http://127.0.0.1:3017/nav', { waitUntil: 'domcontentloaded', timeout: 40000 });
  await p.waitForTimeout(9000);

  const info = await p.evaluate(() => {
    const imgs = [...document.querySelectorAll('img')];
    const bad = imgs.filter(i => i.src && /free\.(xn--fiqs8s|中国)/i.test(i.src));
    const broken = imgs.filter(i => i.complete && i.naturalWidth === 0);
    const bodyText = document.body.innerText || '';
    return {
      title: document.title,
      imgCount: imgs.length,
      freeImgs: bad.length,
      brokenImgs: broken.length,
      brokenSample: broken.slice(0, 5).map(i => i.src.slice(0, 90)),
      htmlHasFree: /free\.(xn--fiqs8s|中国)/i.test(document.documentElement.innerHTML),
      navItems: document.querySelectorAll('[data-nav-icon], .nav-icon').length,
      textLen: bodyText.length,
      spinner: /加载中|loading/i.test(bodyText.slice(0, 200)),
    };
  });

  await p.screenshot({ path: 'e2e/shots/nav_after_cleanup.png' });
  console.log(JSON.stringify(info, null, 2));
  console.log('console errors:', errs.slice(0, 8).join(' | ') || 'none');
  await b.close();
})();
