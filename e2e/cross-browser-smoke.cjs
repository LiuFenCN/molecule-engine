/* 多浏览器线上冒烟：Edge(Chromium) + Firefox；桌面 + 移动视口；JS 开/关。 */
const fs = require('fs');
const path = require('path');
const PW = 'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules/.playwright-core-CrcMpe2i';
const { chromium, firefox } = require(PW);

const OUT = path.resolve(__dirname, '..', 'test-results', 'cross-browser');
fs.mkdirSync(OUT, { recursive: true });

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const FIREFOX = 'D:/Program Files/Mozilla Firefox/firefox.exe';
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0';
const UA_MOBILE = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36';
// 说明：Playwright 默认无头 UA 带 HeadlessChrome，会被站点爬虫治理按设计拦截；
// 这里显式设置普通浏览器 UA，测试对象才是正常用户访问路径。

const PAGES = [
  { name: 'blog-home', url: 'https://blog.cathi.cn/', mobile: true },
  { name: 'blog-article', url: 'https://blog.cathi.cn/blog/article/markdown-test', mobile: true },
  { name: 'blog-404', url: 'https://blog.cathi.cn/blog/article/not-exist-xyz', mobile: false, expectTitle: '文章不存在' },
  { name: 'nav-home', url: 'https://link.cathi.cn/', mobile: true },
  { name: 'forum-home', url: 'https://bbs2.cathi.cn/', mobile: true },
  { name: 'forum-topic', url: 'https://bbs2.cathi.cn/d/237', mobile: true },
];

async function runBrowser(label, launcher, executablePath, args = []) {
  const results = [];
  let browser;
  try {
    browser = await launcher.launch({ executablePath, headless: true, args });
  } catch (e) {
    return [{ browser: label, launchError: String(e.message || e).slice(0, 500) }];
  }
  for (const spec of PAGES) {
    for (const viewport of spec.mobile ? ['desktop', 'mobile'] : ['desktop']) {
      const vp = viewport === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 };
      const ctx = await browser.newContext({ viewport: vp, locale: 'zh-CN', userAgent: viewport === 'mobile' ? UA_MOBILE : UA_DESKTOP });
      const page = await ctx.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      const failed = [];
      page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
      page.on('pageerror', e => pageErrors.push(String(e.message || e).slice(0, 300)));
      page.on('requestfailed', r => failed.push(`${r.method()} ${r.url()} :: ${r.failure()?.errorText}`));
      const item = { browser: label, page: spec.name, viewport, url: spec.url };
      try {
        const resp = await page.goto(spec.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(2500);
        item.http = resp ? resp.status() : 0;
        item.title = await page.title();
        if (spec.expectTitle && !item.title.includes(spec.expectTitle)) item.error = `title expected ${spec.expectTitle}`;
        const info = await page.evaluate(() => {
          const root = document.getElementById('root') || document.body;
          const visible = el => {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
          };
          const h1 = document.querySelector('h1');
          const links = document.querySelectorAll('a[href]');
          return {
            rootChildren: root.children.length,
            rootTextLen: (root.innerText || '').trim().length,
            ssrLeft: !!document.querySelector('.seo-ssr') && visible(document.querySelector('.seo-ssr')),
            h1: h1 ? h1.innerText.trim().slice(0, 80) : '',
            links: links.length,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
            bodyBg: getComputedStyle(document.body).backgroundColor,
            contentText: (document.body.innerText || '').trim().slice(0, 160),
          };
        });
        Object.assign(item, info);
        if (item.overflow) item.error = (item.error ? item.error + '; ' : '') + `horizontal overflow ${info.scrollWidth}>${info.innerWidth}`;
        if (item.rootTextLen < 20) item.error = (item.error ? item.error + '; ' : '') + 'blank page';
        const shot = path.join(OUT, `${label}-${spec.name}-${viewport}.png`);
        await page.screenshot({ path: shot, fullPage: false });
        item.screenshot = shot;
        item.consoleErrors = consoleErrors;
        item.pageErrors = pageErrors;
        item.failedRequests = failed;
      } catch (e) {
        item.error = String(e.message || e).slice(0, 500);
      }
      results.push(item);
      await ctx.close();
    }
    // 禁用 JS，模拟不会执行 JS 的爬虫/旧引擎，检查服务端首屏 SSR 是否可读
    const nojs = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false, userAgent: UA_DESKTOP });
    const np = await nojs.newPage();
    try {
      const resp = await np.goto(spec.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      const info = await np.evaluate(() => ({
        title: document.title,
        text: (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 180),
        len: (document.body.innerText || '').trim().length,
        canonical: document.querySelector('link[rel="canonical"]')?.href || '',
        rss: document.querySelector('link[type="application/rss+xml"]')?.href || '',
      }));
      results.push({ browser: label, page: spec.name, viewport: 'nojs', http: resp ? resp.status() : 0, ...info });
    } catch (e) {
      results.push({ browser: label, page: spec.name, viewport: 'nojs', error: String(e.message || e).slice(0, 300) });
    }
    await nojs.close();
  }
  await browser.close();
  return results;
}

(async () => {
  const all = [];
  all.push(...await runBrowser('edge', chromium, EDGE, ['--no-sandbox']));
  // Playwright 的 firefox 驱动需要其自带 patched Firefox；本机为标准版 Firefox，
  // 由 e2e/firefox-cli-smoke.ps1 通过 `firefox --headless --screenshot` 单独做渲染实测。
  if (process.env.TRY_PW_FIREFOX === '1') {
    all.push(...await runBrowser('firefox', firefox, FIREFOX));
  }
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(all, null, 2));
  for (const r of all) {
    if (r.launchError) { console.log(`[${r.browser}] LAUNCH ERROR: ${r.launchError}`); continue; }
    if (r.viewport === 'nojs') {
      console.log(`[${r.browser}] ${r.page} nojs http=${r.http} len=${r.len} title=${r.title} canonical=${r.canonical ? 'Y' : 'N'} rss=${r.rss ? 'Y' : 'N'} text=${(r.text || '').slice(0, 80)} ${r.error ? 'ERR=' + r.error : ''}`);
    } else {
      console.log(`[${r.browser}] ${r.page}/${r.viewport} http=${r.http} title=${r.title} rootText=${r.rootTextLen} ssrLeft=${r.ssrLeft} overflow=${r.overflow} consoleErr=${(r.consoleErrors || []).length} pageErr=${(r.pageErrors || []).length} failedReq=${(r.failedRequests || []).length} ${r.error ? 'ERR=' + r.error : ''}`);
      if ((r.consoleErrors || []).length) console.log('   console:', r.consoleErrors.slice(0, 3).join(' | '));
      if ((r.pageErrors || []).length) console.log('   pageerror:', r.pageErrors.slice(0, 2).join(' | '));
      if ((r.failedRequests || []).length) console.log('   failed:', r.failedRequests.slice(0, 2).join(' | '));
    }
  }
})();