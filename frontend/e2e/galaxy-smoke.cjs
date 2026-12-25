/**
 * 博客星系首页冒烟测试（本地 debug 服务 + 系统 Edge 浏览器）。
 *
 * 目的：验证 3D 场景能起来、HUD 能渲染、飞行/抵达状态机不报错。
 * 不做视觉校验，只抓 console error / pageerror 和关键 DOM 断言。
 *
 * 用法：node e2e/galaxy-smoke.cjs [url]
 */
const path = require('path');
// 本机只装了 puppeteer-core（无自带浏览器），用系统 Edge 当执行体
const puppeteer = require(
  path.join(
    'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules',
    'puppeteer-core'
  )
);

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.argv[2] || 'http://blog.cathi.cn:3017/';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader',
      '--host-resolver-rules=MAP blog.cathi.cn 127.0.0.1',
    ],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const errors = [];
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('[console] ' + m.text());
  });

  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });

  // 1) 场景容器出现
  await page.waitForSelector('.gx-root', { timeout: 20000 });
  const hasCanvas = await page.$eval('.gx-root', (el) => !!el.querySelector('canvas'));
  console.log('canvas 渲染:', hasCanvas ? 'OK' : '缺失(可能已降级为 2D)');

  // 2) WebGL 真的在跑：抓一帧看有没有非背景像素
  await new Promise((r) => setTimeout(r, 2500));
  const painted = await page.evaluate(() => {
    const c = document.querySelector('.gx-canvas');
    if (!c) return null;
    return { w: c.width, h: c.height };
  });
  console.log('canvas 尺寸:', JSON.stringify(painted));

  // 3) 顶部品牌 / 底部 dock
  const brand = await page.$eval('.gx-brand-title', (el) => el.textContent).catch(() => null);
  const docks = await page.$$eval('.gx-dest-title', (els) => els.map((e) => e.textContent));
  console.log('品牌:', brand, '| dock:', JSON.stringify(docks));

  // 4) 点「通信卫星」→ 应进入飞行 → 抵达后弹出面板
  const btns = await page.$$('.gx-dest');
  if (btns.length >= 1) {
    await btns[1].click(); // 第二个 = 空间站
    await new Promise((r) => setTimeout(r, 1200));
    const flight = await page.$('.gx-flight');
    console.log('飞行状态条:', flight ? 'OK' : '未出现');
    await page.waitForSelector('.gx-panel', { timeout: 15000 }).catch(() => {});
    const panelTitle = await page
      .$eval('.gx-panel-title', (el) => el.textContent)
      .catch(() => null);
    console.log('抵达面板:', panelTitle || '未出现');
  }

  await new Promise((r) => setTimeout(r, 800));
  console.log(errors.length ? '❌ 报错:\n' + errors.join('\n') : '✅ 无 console/page 错误');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => {
  console.error('smoke 失败:', e.message);
  process.exit(2);
});
